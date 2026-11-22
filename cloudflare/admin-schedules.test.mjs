import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createTestD1 } from "./testing/d1.mjs";
import { bootstrapSql } from "./bootstrap-owner.mjs";
import { schedulesAction, schedulesPage } from "./admin-schedules.mjs";

registerHooks({ load(url, context, next) {
    if (!url.endsWith(".html")) return next(url, context);
    return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
} });
const campus = (await import("./campus.mjs")).default;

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
