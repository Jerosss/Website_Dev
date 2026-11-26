import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase, setAccount, verifyAccount } from './database.mjs';
import { manageAdmin, renderAdmin } from './admin-dashboard.mjs';

function fixture(t) {
    const db = openDatabase(':memory:');
    t.after(() => db.close());
    const section = Number(db.prepare('INSERT INTO sections(name) VALUES (?)').run('Garden').lastInsertRowid);
    const offering = Number(db.prepare('INSERT INTO offerings(name) VALUES (?)').run('Drawing <II>').lastInsertRowid);
    const other = Number(db.prepare('INSERT INTO offerings(name) VALUES (?)').run('Composition').lastInsertRowid);
    db.prepare('INSERT INTO section_offerings VALUES (?, ?)').run(section, offering);
    const meeting = db.prepare("INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES (?, 2, '09:00', '10:00', 'Arts', '12')");
    meeting.run(offering);
    meeting.run(other);
    const student = setAccount(db, {login:'Ana', password:'initial pass', role:'student'}).id;
    const teacher = setAccount(db, {login:'Tina', password:'initial pass', role:'teacher'}).id;
    const admin = setAccount(db, {login:'Owner', password:'admin pass', role:'admin', tailscaleLogin:'owner@example.com'}).id;
    return {db, section, offering, other, student, teacher, admin};
}

const csrf = 'current-session';
const change = (db, action, values) => manageAdmin(db, new URLSearchParams({action, ...values}), csrf);
const confirm = html => /name="preview" value="([a-f0-9]+)"/.exec(html)[1];

test('the local dashboard links to semester settings and the meeting editor', t => {
    const {db} = fixture(t);
    const page = renderAdmin(db,new URLSearchParams(),csrf);
    const navigation = /<nav class="tabs">([\s\S]*?)<\/nav>/.exec(page)[1];
    assert.ok(navigation.includes('<a href="/admin/semester-settings">Semester timetables</a>'));
    assert.ok(navigation.includes('<a href="/editor">Meeting editor</a>'));
    assert.ok(navigation.includes('<a href="/admin?view=students" aria-current="page">Students</a>'));
});

test('a second recurring edit cannot overwrite a room saved after the form opened', t => {
    const {db, offering} = fixture(t);
    const {id} = db.prepare('SELECT id FROM meetings WHERE offering_id=?').get(offering);
    const page = () => renderAdmin(db,new URLSearchParams({view:'offerings',id:offering}),csrf);
    const version = html => /name="recurring_version" value="(\d+)"/.exec(html)?.[1] ?? '';
    const fields = {id,offering,weekday:2,start_time:'09:00',end_time:'10:00',building:'Arts',recurring_version:version(page())};
    change(db,'meeting',{...fields,room:'21'});
    assert.throws(() => change(db,'meeting',{...fields,room:'22'}), {status:409});
    assert.equal(db.prepare('SELECT room FROM meetings WHERE id=?').get(id).room,'21');
    change(db,'meeting',{...fields,recurring_version:version(page()),room:'22'});
    assert.equal(db.prepare('SELECT room FROM meetings WHERE id=?').get(id).room,'22');
});

test('administrators can distinguish offerings with the same subject name', t => {
    const {db,student,teacher,offering} = fixture(t);
    const second = Number(db.prepare('INSERT INTO offerings(name) VALUES (?)').run('Drawing <II>').lastInsertRowid);
    for (const [view,key] of [['students',student],['teachers',teacher]]) {
        const page = renderAdmin(db,new URLSearchParams({view,id:key}),csrf);
        for (const item of [offering,second]) assert.ok(page.includes(`Drawing &lt;II&gt; · #${item}`));
    }
});

test('an active dated change stays editable when an admin revises the recurring weekday', t => {
    const {db,admin,offering} = fixture(t);
    const meeting = db.prepare('SELECT id FROM meetings WHERE offering_id=?').get(offering);
    db.prepare("INSERT INTO meeting_changes(meeting_id,original_date,status,updated_by) VALUES (?,'2026-11-24','cancelled',?)")
        .run(meeting.id,admin);
    const next = {id:meeting.id,recurring_version:1,offering,weekday:'3',start_time:'09:00',end_time:'10:00',building:'Arts',room:'12'};
    assert.throws(() => change(db,'meeting',next), e => e.status === 409 && e.message.includes('2026-11-24'));
    assert.equal(db.prepare('SELECT weekday FROM meetings WHERE id=?').get(meeting.id).weekday,2);
    db.prepare("UPDATE meeting_changes SET status='normal' WHERE meeting_id=?").run(meeting.id);
    change(db,'meeting',next);
    assert.equal(db.prepare('SELECT weekday FROM meetings WHERE id=?').get(meeting.id).weekday,3);
});

test('moving a student previews inherited and individual classes, then saves both together', t => {
    const {db, student, section, offering, other} = fixture(t);
    db.prepare("INSERT INTO enrollment_adjustments VALUES (?, ?, 'include')").run(student, other);
    const before = renderAdmin(db, new URLSearchParams({view:'students',id:student}), csrf);
    assert.match(before, new RegExp(`name="mode_${other}"[\\s\\S]*?value="include" selected`));
    const values = {student, section, [`mode_${other}`]:'include'};
    const {html} = change(db, 'preview-enrollment', values);
    assert.match(html, /Drawing &lt;II&gt;/);
    assert.match(html, /Composition/);
    assert.match(html, /overlap/i);
    assert.equal(db.prepare('SELECT section_id FROM accounts WHERE id=?').get(student).section_id, null);
    change(db, 'save-enrollment', {...values, preview:confirm(html)});
    const ids = db.prepare('SELECT offering_id FROM student_offerings WHERE student_id=? ORDER BY offering_id').all(student);
    assert.deepEqual(ids.map(r => r.offering_id), [offering, other]);
    const revised = {student, section, [`mode_${offering}`]:'exclude'};
    const empty = change(db, 'preview-enrollment', revised).html;
    assert.match(empty, /No recurring meetings/);
    change(db, 'save-enrollment', {...revised, preview:confirm(empty)});
    assert.equal(db.prepare('SELECT count(*) n FROM student_offerings WHERE student_id=?').get(student).n, 0);
});

test('stale or changed proposals cannot overwrite an enrollment', t => {
    const {db, student, section, other} = fixture(t);
    const values = {student, section};
    const preview = confirm(change(db, 'preview-enrollment', values).html);
    assert.throws(() => change(db,'save-enrollment',{...values,preview,[`mode_${other}`]:'include'}), {status:409});
    db.prepare("INSERT INTO enrollment_adjustments VALUES (?, ?, 'include')").run(student, other);
    assert.throws(() => change(db,'save-enrollment',{...values,preview}), {status:409});
    assert.equal(db.prepare('SELECT section_id FROM accounts WHERE id=?').get(student).section_id,null);
});

test('failed adjustment insert rolls the home section and previous adjustments back', t => {
    const {db,student,section,offering,other} = fixture(t);
    db.prepare("INSERT INTO enrollment_adjustments VALUES (?, ?, 'include')").run(student, other);
    const values = {student,section,[`mode_${offering}`]:'exclude'};
    const preview = confirm(change(db,'preview-enrollment',values).html);
    db.exec("CREATE TRIGGER fail_save BEFORE INSERT ON enrollment_adjustments BEGIN SELECT RAISE(ABORT,'blocked'); END");
    assert.throws(() => change(db,'save-enrollment',{...values,preview}));
    assert.equal(db.prepare('SELECT section_id FROM accounts WHERE id=?').get(student).section_id,null);
    assert.equal(db.prepare('SELECT offering_id FROM enrollment_adjustments WHERE student_id=?').get(student).offering_id,other);
});

test('web account management preserves role boundaries and can reset a password', t => {
    const {db,admin,teacher} = fixture(t);
    const owner = db.prepare('SELECT password_hash FROM accounts WHERE id=?').get(admin).password_hash;
    for (const values of [{id:admin,role:'teacher',login:'Changed',password:'new'}, {role:'admin',login:'Other',password:'new'}, {role:'student',login:'Owner',password:'new'}]) {
        assert.throws(() => change(db,'account',values), e => [400,404,409].includes(e.status));
    }
    assert.equal(db.prepare('SELECT password_hash FROM accounts WHERE id=?').get(admin).password_hash,owner);
    change(db,'account',{id:teacher,role:'teacher',login:'Tina',password:'updated pass'});
    assert.equal(verifyAccount(db,'Tina','updated pass').id,teacher);
    change(db,'account',{role:'student',login:'New student',password:'new pass'});
    assert.equal(verifyAccount(db,'New student','new pass').role,'student');
});

test('catalog and assignment forms maintain recurring meetings, defaults and conflict visibility', t => {
    const {db,student,teacher,section,offering,other} = fixture(t);
    change(db,'assignment',{teacher,offering,operation:'add'});
    assert.throws(()=>change(db,'assignment',{teacher,offering:other,operation:'add'}),{status:409});
    // Keep the conflict report and removal path usable for preexisting double bookings.
    db.prepare('INSERT INTO teaching_assignments VALUES(?,?)').run(teacher,other);
    assert.throws(() => change(db,'assignment',{teacher:student,offering,operation:'add'}), {status:404});
    change(db,'section-offerings',{section,offering:other,operation:'add'});
    db.prepare('UPDATE accounts SET section_id=? WHERE id=?').run(section,student);
    const conflicts = renderAdmin(db,new URLSearchParams({view:'conflicts'}),csrf);
    for (const label of ['Drawing &lt;II&gt;', 'Composition', 'Ana', 'Tina', 'Arts']) assert.ok(conflicts.includes(label));
    change(db,'assignment',{teacher,offering:other,operation:'remove'});
    change(db,'section-offerings',{section,offering:other,operation:'remove'});
    change(db,'section',{id:section,name:'Studio'});
    change(db,'offering',{id:offering,name:'Line drawing'});
    const id = db.prepare('SELECT id FROM meetings WHERE offering_id=?').get(offering).id;
    const meeting = {id,recurring_version:1,offering,weekday:'5',start_time:'12:00',end_time:'13:00',building:'West Hall',room:'24'};
    assert.throws(() => change(db,'meeting',{...meeting,end_time:'11:59'}), {status:400});
    change(db,'meeting',meeting);
    const page = renderAdmin(db,new URLSearchParams({view:'offerings',id:offering}),csrf);
    for (const label of ['Line drawing','West Hall','12:00','24']) assert.ok(page.includes(label));
    assert.doesNotMatch(renderAdmin(db,new URLSearchParams({view:'conflicts'}),csrf), /Line drawing/);
});

test('archive and restore students, teachers and empty sections', t => {
    const {db,student,teacher,section} = fixture(t);
    db.prepare('UPDATE accounts SET section_id=? WHERE id=?').run(section,student);
    assert.throws(() => change(db,'archive',{kind:'section',id:section,confirm:'yes'}),{status:409});
    db.prepare('UPDATE accounts SET section_id=NULL WHERE id=?').run(student);
    for (const [kind,id,name] of [['student',student,'Ana'],['teacher',teacher,'Tina'],['section',section,'Garden']]) {
        const fields = {kind,id,confirm:'yes'};
        change(db,'archive',fields);
        if (kind !== 'section') assert.equal(verifyAccount(db,name,'initial pass'),null);
        const archived = renderAdmin(db,new URLSearchParams({view:kind+'s',status:'archived'}),csrf);
        assert.ok(archived.includes(name));
        change(db,'restore',fields);
        if (kind !== 'section') assert.equal(verifyAccount(db,name,'initial pass').id,id);
    }
});
