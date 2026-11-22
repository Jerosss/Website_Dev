import { createHmac, randomBytes } from 'node:crypto';
import { hashPassword } from './database.mjs';

const weekdays = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const views = {students:'Students', teachers:'Teachers', sections:'Sections', offerings:'Class offerings', conflicts:'Time conflicts'};
const previewSecret = randomBytes(32);

function fail(status, message) {
    throw Object.assign(new Error(message), {status});
}

function id(value) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) fail(400, 'Choose a valid record.');
    return Number(value);
}

function field(value, label, max = 160) {
    const text = (value || '').trim();
    if (!text || text.length > max || /[\u0000-\u001f\u007f]/u.test(text)) fail(400, `Enter a valid ${label} (up to ${max} characters).`);
    return text;
}

function record(db, table, value, role) {
    // Table and role names are selected by the handlers, never supplied by the browser.
    const columns = table === 'accounts' ? 'id,login,role,section_id' : '*';
    const query = `SELECT ${columns} FROM ${table} WHERE id=?` + (['accounts','sections'].includes(table) ? ' AND archived=0' : '') + (role ? ' AND role=?' : '');
    const row = db.prepare(query).get(id(value), ...(role ? [role] : []));
    if (!row) fail(404, 'The selected record is unavailable.');
    return row;
}

function escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
}

function hidden(name, value) {
    return `<input type="hidden" name="${name}" value="${escape(value)}">`;
}

function input(label, name, value = '', type = 'text', required = true) {
    return `<label>${label}<input type="${type}" name="${name}" value="${escape(value)}"${required ? ' required' : ''}${type === 'password' ? ' autocomplete="new-password"' : ''}></label>`;
}

function select(label, name, choices, value, required = true) {
    const options = choices.map(([key, text]) => `<option value="${escape(key)}"${String(value ?? '') === String(key) ? ' selected' : ''}>${escape(text)}</option>`).join('');
    return `<label>${escape(label)}<select name="${name}"${required ? ' required' : ''}>${options}</select></label>`;
}

function form(action, csrf, content, button) {
    return `<form method="post" action="/manage">${hidden('csrf',csrf)}${hidden('action',action)}${content}<button class="button">${escape(button)}</button></form>`;
}

function url(view, key = '') {
    return `/admin?${new URLSearchParams(key ? {view,id:key} : {view})}`;
}

function page(view, csrf, title, content) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} | Schedule Class Location - AE</title><link rel="icon" href="/Images/Logo-Icon.ico"><link rel="stylesheet" href="/CSS-File/site.css"><link rel="stylesheet" href="/CSS-File/admin.css"></head>
<body class="admin"><a href="#main" class="skip-link">Skip to content</a><header><div class="wrap header-row">
<a class="brand" href="/admin"><img src="/Images/Logo.png" width="48" height="48" alt="">Schedule Class Location - AE</a>
<nav aria-label="Admin services"><a href="/editor">Dated meeting editor</a><form action="/logout" method="post">${hidden('csrf',csrf)}<button>Log out</button></form></nav></div></header>
<main id="main" class="wrap"><p class="context">Administration</p><h1>${escape(title)}</h1>
<nav class="tabs" aria-label="Administration">${Object.entries(views).map(([key,label]) => `<a href="${escape(url(key))}"${view === key ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
${content}</main></body></html>`;
}

function catalog(db, table) {
    const rows = db.prepare(`SELECT id,name FROM ${table}${table === 'sections' ? ' WHERE archived=0' : ''} ORDER BY name COLLATE NOCASE,id`).all();
    if (table === 'offerings') {
        for (const row of rows) row.name = `${row.name} · #${row.id}`;
    }
    return rows;
}

function listing(view, rows, selected) {
    return `<section class="panel"><h2>${views[view]}</h2>${rows.length ? `<ul>${rows.map(row =>
        `<li><a href="${escape(url(view,row.id))}"${row.id === selected ? ' aria-current="true"' : ''}>${escape(row.name)}</a></li>`).join('')}</ul>` : '<p>No records yet.</p>'}
<a class="text-link" href="${escape(url(view))}">Create ${view === 'offerings' ? 'an offering' : 'a ' + view.slice(0,-1)}</a></section>`;
}

function enrollmentFields(db, student, csrf) {
    const modes = new Map(db.prepare('SELECT offering_id,mode FROM enrollment_adjustments WHERE student_id=?').all(student.id).map(r => [r.offering_id,r.mode]));
    const sectionChoices = [['','No home section'], ...catalog(db,'sections').map(r => [r.id,r.name])];
    const modesList = [['inherit','Follow home section'],['include','Include individually'],['exclude','Exclude individually']];
    return `<section class="panel"><h2>Enrollment</h2>${form('preview-enrollment', csrf, hidden('student',student.id) +
        select('Home section','section',sectionChoices,student.section_id,false) +
        '<fieldset><legend>Individual adjustments</legend>' + catalog(db,'offerings').map(r => select(r.name,`mode_${r.id}`,modesList,modes.get(r.id) ?? 'inherit')).join('') +
        '</fieldset>', 'Preview timetable')}</section>`;
}

function linksEditor(db, key, kind, csrf) {
    const isTeacher = kind === 'teacher';
    const table = isTeacher ? 'teaching_assignments' : 'section_offerings';
    const column = isTeacher ? 'teacher_id' : 'section_id';
    const action = isTeacher ? 'assignment' : 'section-offerings';
    const assigned = new Set(db.prepare(`SELECT offering_id FROM ${table} WHERE ${column}=?`).all(key).map(r => r.offering_id));
    const offerings = catalog(db,'offerings');
    const active = offerings.filter(r => assigned.has(r.id));
    const available = offerings.filter(r => !assigned.has(r.id));
    const fields = hidden(kind,key);
    return `<section class="panel"><h2>${isTeacher ? 'Teaching assignments' : 'Default classes'}</h2>` +
        (active.length ? `<ul class="assignments">${active.map(r => `<li>${escape(r.name)}${form(action,csrf, fields + hidden('offering',r.id) + hidden('operation','remove'),'Remove')}</li>`).join('')}</ul>` : '<p>No classes assigned.</p>') +
        (available.length ? form(action,csrf, fields + hidden('operation','add') + select('Offering to add','offering',available.map(r => [r.id,r.name])),'Add offering') : '') + '</section>';
}

function accountsPage(db, view, key, csrf) {
    const role = view === 'students' ? 'student' : 'teacher';
    const rows = db.prepare('SELECT id,login AS name FROM accounts WHERE role=? AND archived=0 ORDER BY login COLLATE NOCASE').all(role);
    const account = key ? record(db,'accounts',key,role) : null;
    const heading = account ? `Edit ${role}` : `Create ${role}`;
    const edit = form('account',csrf,hidden('role',role) + (account ? hidden('id',account.id) : '') +
        input('Login ID','login',account?.login) + input(account ? 'New password (leave blank to keep current password)' : 'Password','password','','password',!account), account ? 'Save account' : 'Create account');
    return `<div class="admin-grid">${listing(view,rows,account?.id)}<div class="panels"><section class="panel"><h2>${heading}</h2>${edit}</section>` +
        (account ? role === 'student' ? enrollmentFields(db,account,csrf) : linksEditor(db,account.id,'teacher',csrf) : '') + '</div></div>';
}

function meetingsEditor(db, offering, csrf) {
    const rows = db.prepare('SELECT * FROM meetings WHERE offering_id=? ORDER BY weekday,start_time,id').all(offering);
    function editor(meeting) {
        return form('meeting',csrf,hidden('offering',offering) + (meeting ? hidden('id',meeting.id) + hidden('recurring_version',meeting.version) : '') +
            select('Weekday','weekday',weekdays.slice(1).map((d,i) => [i+1,d]),meeting?.weekday ?? 1) +
            input('Start time','start_time',meeting?.start_time,'time') + input('End time','end_time',meeting?.end_time,'time') +
            input('Building','building',meeting?.building) + input('Room','room',meeting?.room), meeting ? 'Save recurring meeting' : 'Add meeting');
    }
    return `<section class="panel"><h2>Recurring meetings</h2>${rows.map(r => `<details><summary>${weekdays[r.weekday]} ${escape(r.start_time)}–${escape(r.end_time)} · ${escape(r.building)}, ${escape(r.room)}</summary>${editor(r)}</details>`).join('')}
<details${rows.length ? '' : ' open'}><summary>Add recurring meeting</summary>${editor(null)}</details></section>`;
}

function catalogPage(db, view, key, csrf) {
    const section = view === 'sections';
    const singular = section ? 'section' : 'offering';
    const row = key ? record(db,view,key) : null;
    const edit = form(singular,csrf,(row ? hidden('id',row.id) : '') + input('Name','name',row?.name), row ? 'Save name' : `Create ${singular}`);
    return `<div class="admin-grid">${listing(view,catalog(db,view),row?.id)}<div class="panels"><section class="panel"><h2>${row ? 'Edit' : 'Create'} ${singular}</h2>${edit}</section>` +
        (row ? section ? linksEditor(db,row.id,'section',csrf) : meetingsEditor(db,row.id,csrf) : '') + '</div></div>';
}

function conflictsPage(db) {
    const rows = db.prepare(`
        SELECT a.weekday, a.start_time AS start_a, a.end_time AS end_a, b.start_time AS start_b, b.end_time AS end_b,
            oa.id AS oid_a, oa.name AS name_a, ob.id AS oid_b, ob.name AS name_b,
            CASE WHEN trim(a.building)=trim(b.building) COLLATE NOCASE AND trim(a.room)=trim(b.room) COLLATE NOCASE
                THEN a.building || ', ' || a.room END AS shared_room,
            (SELECT group_concat(t.login, ', ') FROM teaching_assignments ta JOIN teaching_assignments tb USING (teacher_id)
             JOIN accounts t ON t.id=ta.teacher_id WHERE t.archived=0 AND ta.offering_id=a.offering_id AND tb.offering_id=b.offering_id) AS teachers,
            (SELECT group_concat(s.login, ', ') FROM student_offerings sa JOIN student_offerings sb USING (student_id)
             JOIN accounts s ON s.id=sa.student_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS students,
            (SELECT group_concat(s.name, ', ') FROM section_offerings sa JOIN section_offerings sb USING (section_id)
             JOIN sections s ON s.id=sa.section_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS sections
        FROM meetings a JOIN meetings b ON b.id>a.id AND a.weekday=b.weekday AND a.start_time<b.end_time AND b.start_time<a.end_time
        JOIN offerings oa ON oa.id=a.offering_id JOIN offerings ob ON ob.id=b.offering_id
        WHERE shared_room IS NOT NULL OR teachers IS NOT NULL OR students IS NOT NULL OR sections IS NOT NULL OR oa.id=ob.id
        ORDER BY a.weekday,a.start_time,b.start_time,a.id,b.id
    `).all();
    if (!rows.length) return '<p>No recurring meeting conflicts.</p>';
    function meeting(row,suffix) {
        return `<a href="${escape(url('offerings',row['oid_'+suffix]))}">${escape(row['name_'+suffix])}</a> ${escape(row['start_'+suffix])}–${escape(row['end_'+suffix])}`;
    }
    return `<div class="panels">${rows.map(r => `<section class="panel"><h2>${weekdays[r.weekday]}</h2><p>${meeting(r,'a')} overlaps ${meeting(r,'b')}.</p>
${[['Room',r.shared_room],['Teachers',r.teachers],['Sections',r.sections],['Students',r.students]].filter(([,value]) => value).map(([label,value]) => `<p><strong>${label}</strong> · ${escape(value)}</p>`).join('')}</section>`).join('')}</div>`;
}

function renderAdmin(db, query, csrf) {
    const view = query.get('view') || 'students';
    if (!Object.hasOwn(views,view)) fail(404,'Admin page unavailable.');
    const key = query.get('id');
    const manageable = ['students','teachers','sections'].includes(view);
    const kind = view.slice(0,-1);
    const archiveForm = (action,recordId,label) => form(action,csrf,hidden('kind',kind) + hidden('id',recordId) +
        (action === 'archive' ? '<label><input type="checkbox" name="confirm" value="yes" required> Confirm archive</label>' : ''),label);
    if (manageable && query.get('status') === 'archived') {
        const rows = kind === 'section' ? db.prepare('SELECT id,name FROM sections WHERE archived=1 ORDER BY name').all() :
            db.prepare('SELECT id,login AS name FROM accounts WHERE archived=1 AND role=? ORDER BY login').all(kind);
        return page(view,csrf,'Archived '+view,`<a href="${url(view)}">View active ${view}</a><ul>${rows.map(row =>
            '<li>'+escape(row.name)+archiveForm('restore',row.id,'Restore '+kind)+'</li>').join('') || '<li>No archived records.</li>'}</ul>`);
    }
    const content = view === 'conflicts' ? conflictsPage(db) : view === 'students' || view === 'teachers' ? accountsPage(db,view,key,csrf) : catalogPage(db,view,key,csrf);
    return page(view,csrf,views[view],(manageable ? `<a href="${url(view)}&amp;status=archived">View archived ${view}</a>` : '') +
        content + (manageable && key ? archiveForm('archive',key,'Archive '+kind) : ''));
}

function saveAccount(db, fields) {
    const role = fields.get('role');
    if (!['student','teacher'].includes(role)) fail(400,'Choose student or teacher.');
    const view = role === 'teacher' ? 'teachers' : 'students';
    const login = field(fields.get('login'),'login ID',100);
    const current = fields.get('id') ? record(db,'accounts',fields.get('id'),role) : null;
    const password = fields.get('password') || '';
    if ((!current && !password) || Buffer.byteLength(password) > 1024) fail(400,'Enter a password of up to 1024 bytes.');
    if (db.prepare('SELECT 1 FROM accounts WHERE login=? AND id<>?').get(login,current?.id ?? 0)) fail(409,'That login ID is already in use.');
    if (!current) {
        const result = db.prepare('INSERT INTO accounts(login,password_hash,role) VALUES (?,?,?)').run(login,hashPassword(password),role);
        return {location:url(view,result.lastInsertRowid)};
    }
    const hash = password ? hashPassword(password) : null;
    db.prepare('UPDATE accounts SET login=?, password_hash=coalesce(?,password_hash) WHERE id=? AND role=?').run(login,hash,current.id,role);
    return {location:url(view,current.id)};
}

function saveLink(db, fields, isTeacher) {
    const owner = isTeacher ? record(db,'accounts',fields.get('teacher'),'teacher') : record(db,'sections',fields.get('section'));
    const offering = record(db,'offerings',fields.get('offering'));
    const table = isTeacher ? 'teaching_assignments' : 'section_offerings';
    const column = isTeacher ? 'teacher_id' : 'section_id';
    switch (fields.get('operation')) {
        case 'add':
            db.prepare(`INSERT INTO ${table}(${column},offering_id) VALUES (?,?) ON CONFLICT DO NOTHING`).run(owner.id,offering.id);
            break;
        case 'remove':
            db.prepare(`DELETE FROM ${table} WHERE ${column}=? AND offering_id=?`).run(owner.id,offering.id);
            break;
        default: fail(400,'Choose an assignment operation.');
    }
    return {location:url(isTeacher ? 'teachers' : 'sections',owner.id)};
}

function saveName(db, fields, table) {
    const name = field(fields.get('name'),'name');
    let key = fields.get('id');
    if (key) {
        record(db,table,key);
        db.prepare(`UPDATE ${table} SET name=? WHERE id=?`).run(name,id(key));
    } else {
        key = db.prepare(`INSERT INTO ${table}(name) VALUES (?)`).run(name).lastInsertRowid;
    }
    return {location:url(table,key)};
}

function saveMeeting(db, fields) {
    const offering = record(db,'offerings',fields.get('offering'));
    const weekday = id(fields.get('weekday'));
    const start = fields.get('start_time');
    const end = fields.get('end_time');
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (weekday > 7 || !clock.test(start) || !clock.test(end) || start >= end) fail(400,'Choose a weekday and an end time after the start time.');
    const values = [weekday,start,end,field(fields.get('building'),'building'),field(fields.get('room'),'room')];
    if (fields.get('id')) {
        const meeting = record(db,'meetings',fields.get('id'));
        if (meeting.offering_id !== offering.id) fail(404,'This offering does not have that meeting.');
        if (fields.get('recurring_version') !== String(meeting.version)) {
            fail(409,'This recurring meeting changed. Reopen the offering before saving.');
        }
        if (weekday !== meeting.weekday) {
            const change = db.prepare("SELECT original_date FROM meeting_changes WHERE meeting_id=? AND status<>'normal' ORDER BY original_date LIMIT 1").get(meeting.id);
            if (change) fail(409,`Restore the dated change for ${change.original_date} in the meeting editor before changing the recurring weekday.`);
        }
        db.prepare('UPDATE meetings SET weekday=?,start_time=?,end_time=?,building=?,room=?,version=version+1 WHERE id=?').run(...values,meeting.id);
    } else {
        db.prepare('INSERT INTO meetings(weekday,start_time,end_time,building,room,offering_id) VALUES (?,?,?,?,?,?)').run(...values,offering.id);
    }
    return {location:url('offerings',offering.id)};
}

function proposedEnrollment(db, fields) {
    const student = record(db,'accounts',fields.get('student'),'student');
    const section = fields.get('section') ? record(db,'sections',fields.get('section')) : null;
    const adjustments = [];
    const offerings = new Map(catalog(db,'offerings').map(o => [o.id,o]));
    for (const [key,mode] of fields) {
        if (!key.startsWith('mode_')) continue;
        const offering = id(key.slice(5));
        if (!offerings.has(offering) || !['inherit','include','exclude'].includes(mode)) fail(400,'Choose a valid enrollment adjustment.');
        if (mode !== 'inherit') adjustments.push({offering,mode});
    }
    adjustments.sort((a,b) => a.offering - b.offering);
    const included = new Set(db.prepare('SELECT offering_id FROM section_offerings WHERE section_id=?').all(section?.id ?? null).map(r => r.offering_id));
    for (const {offering,mode} of adjustments) {
        if (mode === 'include') included.add(offering);
        else included.delete(offering);
    }
    const classes = Array.from(included, key => offerings.get(key)).sort((a,b) => a.id - b.id);
    const meetings = db.prepare(`SELECT m.*,o.name FROM meetings m JOIN offerings o ON o.id=m.offering_id
        WHERE m.offering_id IN (SELECT value FROM json_each(?)) ORDER BY weekday,start_time,end_time,m.id`).all(JSON.stringify([...included]));
    const previous = db.prepare('SELECT offering_id,mode FROM enrollment_adjustments WHERE student_id=? ORDER BY offering_id').all(student.id);
    return {student,section,adjustments,classes,meetings,previous};
}

function previewPage(plan, token, csrf) {
    const {student,section,adjustments,classes,meetings} = plan;
    const overlapping = new Set();
    for (let i=0; i<meetings.length; i++) {
        const a = meetings[i];
        for (const b of meetings.slice(i+1)) {
            if (b.weekday !== a.weekday || b.start_time >= a.end_time) break;
            overlapping.add(a.id);
            overlapping.add(b.id);
        }
    }
    const meetingList = meetings.map(r => `<li><strong>${escape(r.name)}</strong> · ${weekdays[r.weekday]} ${escape(r.start_time)}–${escape(r.end_time)} · ${escape(r.building)}, ${escape(r.room)}${overlapping.has(r.id) ? ' <strong>(Time overlap)</strong>' : ''}</li>`).join('');
    const noMeeting = classes.filter(c => !meetings.some(r => r.offering_id === c.id));
    const saveFields = hidden('student',student.id) + hidden('section',section?.id) + hidden('preview',token) +
        adjustments.map(a => hidden(`mode_${a.offering}`,a.mode)).join('');
    return page('students',csrf,'Timetable preview',`<section class="panel"><h2>${escape(student.login)}</h2>
<p>Home section · ${escape(section?.name ?? 'No home section')}</p>${meetings.length ? `<ul>${meetingList}</ul>` : '<p>No recurring meetings.</p>'}
${noMeeting.length ? `<p>Awaiting meeting times · ${noMeeting.map(o => escape(o.name)).join(', ')}</p>` : ''}
${form('save-enrollment',csrf,saveFields,'Save enrollment')}<p><a href="${escape(url('students',student.id))}">Return to student</a></p></section>`);
}

function enrollmentAction(db, fields, csrf, save) {
    const plan = proposedEnrollment(db,fields);
    const token = createHmac('sha256',previewSecret).update(JSON.stringify([csrf,plan])).digest('hex');
    if (!save) return {html:previewPage(plan,token,csrf)};
    if (fields.get('preview') !== token) fail(409,'The preview changed. Open the student and preview the timetable again.');
    db.prepare("UPDATE accounts SET section_id=? WHERE id=? AND role='student'").run(plan.section?.id ?? null,plan.student.id);
    db.prepare('DELETE FROM enrollment_adjustments WHERE student_id=?').run(plan.student.id);
    const insert = db.prepare('INSERT INTO enrollment_adjustments(student_id,offering_id,mode) VALUES (?,?,?)');
    for (const {offering,mode} of plan.adjustments) insert.run(plan.student.id,offering,mode);
    return {location:url('students',plan.student.id)};
}

function manageAdmin(db, fields, csrf) {
    const names = new Set();
    for (const key of fields.keys()) {
        if (names.has(key)) fail(400,'The form contains a repeated field.');
        names.add(key);
    }
    const action = fields.get('action');
    db.exec(action === 'preview-enrollment' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
        let result;
        switch (action) {
            case 'archive':
            case 'restore': {
                const archive = action === 'archive';
                const kind = fields.get('kind');
                const key = id(fields.get('id'));
                if (!['student','teacher','section'].includes(kind)) fail(400,'Choose a valid record type.');
                if (archive && fields.get('confirm') !== 'yes') fail(400,'Confirm the archive first.');
                if (archive && kind === 'section' && db.prepare('SELECT 1 FROM accounts WHERE section_id=?').get(key))
                    fail(409,'Move enrolled students before archiving this section. Restore archived students first if needed.');
                const update = kind === 'section'
                    ? db.prepare('UPDATE sections SET archived=? WHERE id=? AND archived=?').run(+archive,key,+!archive)
                    : db.prepare('UPDATE accounts SET archived=?,session_version=session_version+1 WHERE id=? AND archived=? AND role=?').run(+archive,key,+!archive,kind);
                if (!update.changes) fail(409,'This record is unavailable or has changed.');
                result = {location:url(kind+'s')+(archive ? '&status=archived' : '')};
                break;
            }
            case 'account': result = saveAccount(db,fields); break;
            case 'section': result = saveName(db,fields,'sections'); break;
            case 'offering': result = saveName(db,fields,'offerings'); break;
            case 'meeting': result = saveMeeting(db,fields); break;
            case 'assignment': result = saveLink(db,fields,true); break;
            case 'section-offerings': result = saveLink(db,fields,false); break;
            case 'preview-enrollment':
            case 'save-enrollment': result = enrollmentAction(db,fields,csrf,action === 'save-enrollment'); break;
            default: fail(400,'Unknown management action.');
        }
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        if ((error.errcode & 255) === 19) fail(409,'This change conflicts with an existing record.');
        throw error;
    }
}

export { renderAdmin, manageAdmin };
