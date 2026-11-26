import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createTestD1 } from "./testing/d1-test-database.mjs";
import { bootstrapSql } from "./provision-admin-owner.mjs";
import { schedulesAction, schedulesPage } from "./admin-schedules.mjs";
import { createAdminWorker } from "./admin-router.mjs";

registerHooks({ load(url, context, next) {
    if (!url.endsWith(".html")) return next(url, context);
    return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
} });
const campus = (await import("./campus-worker.mjs")).default;

function scheduleFixture(t) {
    const {db, sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    const actor = sqlite.prepare("SELECT email, role, account_id AS accountId FROM admin_identities").get();
    actor.csrf = "fixture";
    const worker = createAdminWorker(async () => actor, {"/schedules":[schedulesPage, schedulesAction]});
    const origin = "https://admin.example.edu";
    const visit = (path, fields) => worker.fetch(new Request(new URL(path, origin), fields && {
        method:"POST", headers:{Origin:origin}, body:fields
    }), {DB:db});
    return {sqlite, visit};
}

function scheduleForm(page, action, keys = {}) {
    for (const [html] of page.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)) {
        const fields = new URLSearchParams();
        for (const [,name,value] of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) fields.set(name,value);
        if (fields.get("action") === action && Object.entries(keys).every(([key,value]) => fields.get(key) === value)) return fields;
    }
    assert.fail("Missing schedule form: " + action);
}

test("schedule controls identify same-named offerings before editing or removal", async t => {
    const {sqlite,visit} = scheduleFixture(t);
    sqlite.exec(`INSERT INTO semesters(id,name,start_date,end_date) VALUES(1,'Spring & Summer','2027-01-01','2027-05-31');
        INSERT INTO sections(id,name) VALUES(2,'Section B');
        INSERT INTO offerings(id,name,semester_id) VALUES(6,'Biology',1);
        INSERT INTO section_offerings VALUES(2,6);
        INSERT INTO meetings(id,offering_id,weekday,start_time,end_time,building,room) VALUES(6,6,1,'08:00','09:30','Science Hall','204');
        INSERT INTO meeting_changes(meeting_id,original_date,status,updated_by)
            SELECT 6,'2027-01-04','cancelled',account_id FROM admin_identities`);
    const page = await (await visit("/schedules")).text();
    const section = await (await visit("/schedules?section_id=2")).text();
    const spring = "Biology · Section B · Spring &amp; Summer (#6)";
    const existing = "Biology · Section A · Existing timetable (#1)";
    for (const [id,label] of [[1,existing],[6,spring]]) {
        assert.ok(page.includes(`<h3>${label}</h3>`), "dated meeting list");
        assert.equal(page.split(`<summary>${label}</summary>`).length-1,2, "recurring and offering controls");
        assert.ok(section.includes(`<option value="${id}">${label}</option>`), "section assignment choices");
        const removal = [...page.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map(match => match[0]).find(form =>
            form.includes('name="action" value="remove-offering"') && form.includes(`name="offering_id" value="${id}"`));
        assert.ok(removal.includes(label), "removal confirmation names its target");
    }
    assert.ok(page.includes(`${spring} · 2027-01-04`), "published changes");
    const editor = await (await visit("/schedules?meeting_id=6&original_date=2027-01-04")).text();
    assert.ok(editor.includes(`<h2>${spring}</h2>`));
    const fields = scheduleForm(editor,"change");
    fields.set("status","normal");
    fields.set("preview","1");
    const preview = await (await visit("/schedules",fields)).text();
    assert.ok(preview.includes(spring), "publish preview identifies the offering");
    const remove = scheduleForm(page,"remove-offering",{offering_id:"6"});
    remove.set("confirm","yes");
    assert.equal((await visit("/schedules",remove)).status,303);
    assert.deepEqual(sqlite.prepare("SELECT id FROM offerings WHERE name='Biology'").all().map(o=>o.id),[1]);
});

test("only the selected section loads assignment forms and keeps the editor open after a change", async t => {
    const {sqlite,visit} = scheduleFixture(t);
    sqlite.exec(`INSERT INTO sections(id,name) VALUES (2,'Section B'),(3,'Retired');
        UPDATE sections SET archived=1 WHERE id=3;
        INSERT INTO section_offerings VALUES (2,1)`);
    const page = await (await visit("/schedules")).text();
    assert.doesNotMatch(page,/name="action" value="section-offering"/);
    assert.ok(page.includes('<a href="/schedules?section_id=2">Section B</a>'));
    assert.ok(!page.includes('/schedules?section_id=3'));
    const section = await (await visit("/schedules?section_id=2")).text();
    assert.ok(section.includes("<h2>Section B</h2>"));
    assert.ok(!section.includes('name="section_id" value="1"'));
    assert.ok(!section.includes('name="action" value="remove-offering"'));
    const add = scheduleForm(section,"section-offering",{section_id:"2",operation:"add"});
    add.set("offering_id","2");
    const response = await visit("/schedules",add);
    assert.equal(response.status,303);
    assert.equal(response.headers.get("Location"),"/schedules?section_id=2");
    const updated = await (await visit(response.headers.get("Location"))).text();
    const remove = scheduleForm(updated,"section-offering",{section_id:"2",operation:"remove"});
    remove.set("offering_id","2");
    assert.equal((await visit("/schedules",remove)).status,303);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM section_offerings WHERE section_id=2").get().n,1);
    for (const id of [3,99]) assert.equal((await visit("/schedules?section_id="+id)).status,404);
});

test("admin opens a date, publishes a move and sees it in the editor and schedule list", async t => {
    const {visit} = scheduleFixture(t);
    const original = "2026-11-23";
    const editor = await (await visit("/schedules?meeting_id=1&original_date="+original)).text();
    assert.ok(editor.includes("Choose a change"));
    const fields = scheduleForm(editor,"change");
    fields.set("status","moved");
    fields.set("new_date","2026-11-24");
    fields.set("room","Room 301");
    const response = await visit("/schedules",fields);
    assert.equal(response.status,303);
    const location = response.headers.get("Location");
    assert.match(location,/meeting_id=1&original_date=2026-11-23/);
    const saved = await (await visit(location)).text();
    assert.ok(saved.includes('value="Room 301"'));
    assert.ok(saved.includes("Rescheduled"));
    const list = await (await visit("/schedules")).text();
    assert.ok(list.includes("2026-11-24"));
    const restore = scheduleForm(saved,"change");
    restore.set("status","normal");
    assert.equal((await visit("/schedules",restore)).status,303);
    assert.ok(!(await (await visit("/schedules")).text()).includes("2026-11-24"));
});

test("confirmed removals delete individual meetings, sections and subjects through the admin page", async t => {
    const {sqlite,visit} = scheduleFixture(t);
    sqlite.exec(`INSERT INTO sections(name) VALUES ('Section B');
        INSERT INTO accounts(login,role,password_hash,section_id) VALUES ('learner','student','fixture',1);
        INSERT INTO meeting_changes(meeting_id,original_date,status,updated_by) SELECT 1,'2026-11-23','cancelled',account_id FROM admin_identities`);
    const page = await (await visit("/schedules")).text();
    async function remove(action,keys,source = page) {
        const fields = scheduleForm(source,action,keys);
        assert.equal((await visit("/schedules",fields)).status,400);
        fields.set("confirm","yes");
        assert.equal((await visit("/schedules",fields)).status,303);
        assert.equal((await visit("/schedules",fields)).status,409);
    }
    await remove("remove-meeting",{meeting_id:"1"});
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM meeting_changes").get().n,0);
    assert.ok(sqlite.prepare("SELECT id FROM offerings WHERE id=1").get());
    const sectionA = await (await visit("/schedules?section_id=1")).text();
    const sectionB = await (await visit("/schedules?section_id=2")).text();
    const occupied = scheduleForm(sectionA,"remove-section",{section_id:"1"});
    occupied.set("confirm","yes");
    assert.equal((await visit("/schedules",occupied)).status,409);
    assert.equal(sqlite.prepare("SELECT section_id FROM accounts WHERE login='learner'").get().section_id,1);
    sqlite.exec("UPDATE accounts SET section_id=NULL WHERE login='learner'");
    await remove("remove-section",{section_id:"1"},sectionA);
    assert.equal(sqlite.prepare("SELECT archived FROM sections WHERE id=1").get().archived,1);
    assert.equal(sqlite.prepare("SELECT section_id FROM accounts WHERE login='learner'").get().section_id,null);
    await remove("remove-section",{section_id:"2"},sectionB);
    await remove("remove-offering",{offering_id:"2"});
    assert.equal(sqlite.prepare("SELECT id FROM meetings WHERE offering_id=2").get(),undefined);
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM meetings").get().n,3);
});

test("staff publish and restore dated changes in the student campus timetable", async t => {
    const { db, sqlite } = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    sqlite.exec("INSERT INTO admin_identities(email,role,state) VALUES ('staff@school.edu','admin','active')");
    const actor = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities WHERE role='admin'").get();
    actor.csrf = "test";
    const student = sqlite.prepare("INSERT INTO accounts(login,role,password_hash,section_id) VALUES ('student','student','fixture',1)").run().lastInsertRowid;
    const digest = value => createHash("sha256").update(value).digest("hex");
    const token = "fe".repeat(32);
    sqlite.prepare("INSERT INTO campus_sessions VALUES (?,?,?,?,?)").run(digest(token),student,digest("fixture"),"csrf",Date.now()+60000);
    const timetable = async week => {
        const request = new Request("https://campus.test/schedule.html?week="+week,{headers:{Cookie:"__Host-scl_session="+token}});
        const response = await campus.fetch(request,{ DB: db });
        assert.equal(response.status,200);
        return response.text();
    };
    const publish = (version, status, more = {}) => schedulesAction(db, actor, new URLSearchParams({
        action:"change", meeting_id:"1", recurring_version:"1", original_date:"2026-11-23", version, status, ...more
    }));
    const editor = await schedulesPage(db,actor,new URLSearchParams({meeting_id:"1",original_date:"2026-11-23"}));
    assert.match(editor,/name="recurring_version" value="1"/);
    await publish("0","cancelled");
    assert.match(await timetable("2026-11-23"),/Cancelled/);
    await assert.rejects(publish("0","normal"),{status:409});
    await publish("1","online",{link:"https://example.edu/class"});
    assert.match(await timetable("2026-11-23"),/href="https:\/\/example.edu\/class"/);
    await publish("2","moved",{new_date:"2026-12-02",room:"Room 909"});
    assert.match(await timetable("2026-11-23"),/Moved to 2026-12-02/);
    assert.match(await timetable("2026-11-30"),/Room 909/);
    await publish("3","normal");
    assert.doesNotMatch(await timetable("2026-11-30"),/Room 909/);
    assert.doesNotMatch(await timetable("2026-11-23"),/Rescheduled|Cancelled|Join online/);
});

test("recurring edits reject stale dated and recurring forms", async t => {
    const {db,sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    const actor = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities").get();
    const edit = version => schedulesAction(db,actor,new URLSearchParams({action:"meeting",meeting_id:"1",offering_id:"1",version,weekday:"1",start_time:"10:00",end_time:"11:00",building:"A",room:"B"}));
    await edit("1");
    await assert.rejects(edit("1"),{status:409});
    await assert.rejects(schedulesAction(db,actor,new URLSearchParams({action:"change",meeting_id:"1",original_date:"2026-11-23",version:"0",recurring_version:"1",status:"cancelled"})),{status:409});
});

test("admins create sections, offerings and recurring meetings, and revocation blocks a pending form", async t => {
    const {db,sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    sqlite.exec("INSERT INTO admin_identities(email,role,state) VALUES ('staff@school.edu','admin','active')");
    const actor = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities WHERE role='admin'").get();
    const save = (action, fields) => schedulesAction(db,actor,new URLSearchParams({action,...fields}));
    await save("section",{name:"Evening & Weekend"});
    await save("offering",{name:"Art & Design"});
    const section = String(sqlite.prepare("SELECT id FROM sections WHERE name='Evening & Weekend'").get().id);
    const offering = String(sqlite.prepare("SELECT id FROM offerings WHERE name='Art & Design'").get().id);
    await save("section-offering",{section_id:section,offering_id:offering,operation:"add"});
    await save("meeting",{offering_id:offering,weekday:"6",start_time:"18:00",end_time:"19:00",building:"Art Hall",room:"204"});
    const page = await schedulesPage(db,actor);
    assert.match(page,/Art &amp; Design/);
    assert.match(page,/Evening &amp; Weekend/);
    assert.match(page,/Saturday 18:00/);
    sqlite.prepare("UPDATE admin_identities SET state='revoked' WHERE email=?").run(actor.email);
    await assert.rejects(save("section-offering",{section_id:section,offering_id:offering,operation:"remove"}),{status:403});
    assert.ok(sqlite.prepare("SELECT 1 FROM section_offerings WHERE section_id=? AND offering_id=?").get(section,offering));
});

test("admins rename an offering from the schedules page", async t => {
    const {db,sqlite,visit} = scheduleFixture(t);
    const page = await (await visit("/schedules")).text();
    // Get the rename form for Biology offering (id=1) - it's the second "offering" form
    const fields = scheduleForm(page,"offering",{id:"1"});
    fields.set("name","Life Sciences");
    assert.equal((await visit("/schedules",fields)).status,303);
    assert.equal(sqlite.prepare("SELECT name FROM offerings WHERE id=1").get().name,"Life Sciences");
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM offerings").get().n,5);
    assert.ok((await (await visit("/schedules")).text()).includes("Life Sciences"));
});

test("teacher dated forms detect recurring edits made by an administrator", async t => {
    const {db,sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    const actor = sqlite.prepare("SELECT email,role,account_id AS accountId FROM admin_identities").get();
    const teacher = sqlite.prepare("INSERT INTO accounts(login,role,password_hash) VALUES ('teacher','teacher','fixture')").run().lastInsertRowid;
    sqlite.prepare("INSERT INTO teaching_assignments VALUES(?,1)").run(teacher);
    const token = "ef".repeat(32);
    const digest = value => createHash("sha256").update(value).digest("hex");
    sqlite.prepare("INSERT INTO campus_sessions VALUES (?,?,?,?,?)").run(digest(token),teacher,digest("fixture"),"csrf",Date.now()+60000);
    const headers = {Cookie:"__Host-scl_session="+token,Origin:"https://campus.test"};
    const page = await campus.fetch(new Request("https://campus.test/login.html?meeting_id=1&original_date=2026-11-23",{headers}),{DB:db});
    assert.match(await page.text(),/name="recurring_version" value="1"/);
    const publish = recurring_version => campus.fetch(new Request("https://campus.test/changes",{method:"POST", headers,
        body:new URLSearchParams({csrf:"csrf",meeting_id:"1",original_date:"2026-11-23",version:"0",status:"cancelled",recurring_version})}),{DB:db});
    await schedulesAction(db,actor,new URLSearchParams({action:"meeting",offering_id:"1",meeting_id:"1",version:"1",weekday:"1",start_time:"08:00",end_time:"09:00",building:"North",room:"101"}));
    assert.equal((await publish("1")).status,409);
    assert.equal((await publish("2")).status,303);
    await assert.rejects(schedulesAction(db,actor,new URLSearchParams({action:"meeting",offering_id:"1",meeting_id:"1",version:"2",weekday:"2",start_time:"08:00",end_time:"09:00",building:"North",room:"101"})),{status:409});
});
