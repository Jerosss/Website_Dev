import test from "node:test";
import assert from "node:assert/strict";
import { createTestD1 } from "./testing/d1-test-database.mjs";
import { accountsPage, accountsAction } from "./admin-accounts.mjs";
import { verifyAccount } from "../server/database.mjs";

function fixture(t) {
    const {db,sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec("INSERT INTO admin_identities(email,role,state) VALUES('staff@example.edu','admin','active')");
    const actor = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities").get();
    actor.csrf = "test-session";
    const act = (action, values = {}) => accountsAction(db,actor,new URLSearchParams({action,...values}));
    return {db,sqlite,actor,act};
}

test("staff create campus accounts, assign teachers and change section defaults",async t => {
    const {db,sqlite,actor,act} = fixture(t);
    for (const role of ["student","teacher"]) {
        await act("account",{login:role,password:"Campus password",role});
        assert.equal(verifyAccount(sqlite,role,"Campus password").role,role);
    }
    await assert.rejects(act("account",{login:"forged",password:"password",role:"admin"}),{status:400});
    await assert.rejects(act("account",{id:actor.accountId,login:"hijack",role:"teacher"}),{status:404});
    const teacher = verifyAccount(sqlite,"teacher","Campus password").id;
    await act("assignment",{teacher,offering:2,operation:"add"});
    assert.match(await accountsPage(db,actor,new URLSearchParams({view:"teachers",id:teacher})),/Mathematics · Section A · Existing timetable \(#2\)<input/);
    await act("assignment",{teacher,offering:2,operation:"remove"});
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM teaching_assignments").get().n,0);
    await act("section",{name:"North"});
    const section = sqlite.prepare("SELECT id FROM sections WHERE name='North'").get().id;
    await act("section-offerings",{section,offering:1,operation:"add"});
    assert.equal(sqlite.prepare("SELECT offering_id FROM section_offerings WHERE section_id=?").get(section).offering_id,1);
    sqlite.exec("UPDATE admin_identities SET state='revoked'");
    await assert.rejects(act("section-offerings",{section,offering:1,operation:"remove"}),{status:403});
    assert.equal(sqlite.prepare("SELECT offering_id FROM section_offerings WHERE section_id=?").get(section).offering_id,1);
});

test("adding a teacher through accounts rejects a conflict with an existing makeup",async t=>{
    const {sqlite,act}=fixture(t);
    sqlite.exec(`INSERT INTO accounts(id,login,password_hash,role) VALUES(20,'Teacher','x','teacher');
        INSERT INTO teaching_assignments VALUES(20,2);
        INSERT INTO makeup_meetings(offering_id,date,start_time,end_time,building,room)
        VALUES(1,'2030-01-08','10:00','11:00','West','1');`);
    await assert.rejects(act("assignment",{teacher:20,offering:1,operation:"add"}),{status:409});
    assert.equal(sqlite.prepare("SELECT count(*) n FROM teaching_assignments WHERE teacher_id=20").get().n,1);
});

test("account assignments, adjustments and previews distinguish same-named offerings",async t => {
    const {db,sqlite,actor,act} = fixture(t);
    sqlite.exec(`INSERT INTO semesters(id,name,start_date,end_date) VALUES(1,'Spring','2027-01-01','2027-05-31');
        INSERT INTO sections(id,name) VALUES(2,'Section B');
        INSERT INTO offerings(id,name,semester_id) VALUES(6,'Biology',1);
        INSERT INTO section_offerings VALUES(2,6);
        INSERT INTO accounts(id,login,role,password_hash) VALUES(10,'student','student','x'),(11,'teacher','teacher','x');
        INSERT INTO teaching_assignments VALUES(11,6)`);
    const labels = ["Biology · Section A · Existing timetable (#1)", "Biology · Section B · Spring (#6)"];
    for (const [view,id] of [["students",10],["teachers",11],["sections",1]]) {
        const html = await accountsPage(db,actor,new URLSearchParams({view,id}));
        for (const label of labels) assert.ok(html.includes(label),view);
    }
    const preview = await act("preview-enrollment",{student:10,section:1,mode_6:"include"});
    for (const label of labels) assert.ok(preview.includes(label),"enrollment preview");
});

test("single-use previews bind home section and enrollment overrides to the staff identity",async t => {
    const {db,sqlite,actor,act} = fixture(t);
    await act("account",{login:"Student A",password:"password",role:"student"});
    const student = sqlite.prepare("SELECT id FROM accounts WHERE role='student'").get().id;
    sqlite.exec("INSERT INTO offerings(id,name) VALUES(6,'Drawing <II>')");
    const proposal = {student,section:1,mode_1:"exclude",mode_6:"include"};
    const preview = async () => {
        const html = await act("preview-enrollment",proposal);
        assert.match(html,/Drawing &lt;II&gt;/);
        assert.match(html,/Mathematics/);
        assert.doesNotMatch(html,/Biology/);
        return html.match(/name="preview" value="([a-f0-9]+)"/)[1];
    };
    const token = await preview();
    sqlite.exec("INSERT INTO admin_identities(email,role,state) VALUES('second@example.edu','admin','active')");
    const other = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities WHERE email='second@example.edu'").get();
    await assert.rejects(accountsAction(db,other,new URLSearchParams({action:"save-enrollment",preview:token})),{status:409});
    sqlite.exec("UPDATE meetings SET room='New room' WHERE id=2");
    await assert.rejects(act("save-enrollment",{preview:token}),{status:409});
    assert.equal(sqlite.prepare("SELECT section_id FROM accounts WHERE id=?").get(student).section_id,null);
    const next = await preview();
    sqlite.exec("CREATE TRIGGER fail_membership BEFORE INSERT ON enrollment_adjustments BEGIN SELECT RAISE(ABORT,'test rollback'); END");
    await assert.rejects(act("save-enrollment",{preview:next}),/test rollback/);
    assert.equal(sqlite.prepare("SELECT section_id FROM accounts WHERE id=?").get(student).section_id,null);
    sqlite.exec("DROP TRIGGER fail_membership");
    await act("save-enrollment",{preview:next});
    await assert.rejects(act("save-enrollment",{preview:next}),{status:409});
    assert.deepEqual(sqlite.prepare("SELECT offering_id FROM student_offerings WHERE student_id=? ORDER BY offering_id").all(student).map(r=>r.offering_id),[2,3,4,5,6]);
    const page = await accountsPage(db,actor,new URLSearchParams({view:"students",id:student}));
    assert.match(page,/name="mode_6"[\s\S]*?value="include" selected/);
    const stale = await preview();
    sqlite.prepare("DELETE FROM enrollment_adjustments WHERE student_id=? AND offering_id=6").run(student);
    await assert.rejects(act("save-enrollment",{preview:stale}),{status:409});
});

test("archive hides records, revokes campus sessions and retains teaching assignments on restore",async t => {
    const {db,sqlite,actor,act} = fixture(t);
    await act("account",{role:"teacher",login:"ArchivedTeacher",password:"test password"});
    const {id} = sqlite.prepare("SELECT id FROM accounts WHERE role='teacher'").get();
    await act("assignment",{teacher:id,offering:2,operation:"add"});
    sqlite.prepare("INSERT INTO campus_sessions VALUES('session',?,'credential','csrf',1)").run(id);
    const fields = {kind:"teacher",id,confirm:"yes"};
    await act("archive",fields);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM campus_sessions").get().n,0);
    const list = status => accountsPage(db,actor,new URLSearchParams({view:"teachers",status}));
    assert.doesNotMatch(await list("active"),/ArchivedTeacher/);
    assert.match(await list("archived"),/ArchivedTeacher/);
    await assert.rejects(act("assignment",{teacher:id,offering:2,operation:"remove"}),{status:404});
    await act("restore",fields);
    assert.match(await list("active"),/ArchivedTeacher/);
    assert.equal(sqlite.prepare("SELECT offering_id FROM teaching_assignments WHERE teacher_id=?").get(id).offering_id,2);
});
