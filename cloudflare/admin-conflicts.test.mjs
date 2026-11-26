import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createTestD1 } from "./testing/d1-test-database.mjs";
import { bootstrapSql } from "./provision-admin-owner.mjs";
import { createAdminWorker } from "./admin-router.mjs";
import { conflictsPage } from "./admin-conflicts.mjs";
import { renderAdmin } from "../server/admin-dashboard.mjs";

registerHooks({ load(url, context, next) {
    if (!url.endsWith(".html")) return next(url, context);
    return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
} });

function conflictsFixture(t) {
    const {db, sqlite} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(bootstrapSql("owner@school.edu"));
    const actor = sqlite.prepare("SELECT email, role, account_id AS accountId FROM admin_identities").get();
    actor.csrf = "fixture";
    const worker = createAdminWorker(async () => actor, {"/conflicts":[conflictsPage, conflictsPage]});
    const origin = "https://admin.example.edu";
    const visit = (path, fields) => worker.fetch(new Request(new URL(path, origin), fields && {
        method:"POST", headers:{Origin:origin}, body:fields
    }), {DB:db});
    return {db, sqlite, visit};
}

test("admin opens the empty conflicts page", async t => {
    const {visit} = conflictsFixture(t);
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/No recurring meeting conflicts/);
    assert.match(page,/Time conflicts/);
    assert.match(page,/aria-current="page"/);
});

test("admin sees a shared-room conflict between two offerings", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    // Biology (offering 1) and Physics (offering 5) overlap on Monday in the same room.
    sqlite.exec("UPDATE meetings SET weekday=1,start_time='08:30',end_time='10:00',room='Room 204' WHERE id=5");
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/Monday/);
    assert.match(page,/Biology/);
    assert.match(page,/Physics/);
    assert.match(page,/overlaps/);
    assert.match(page,/Science Hall, Room 204/);
    assert.doesNotMatch(page,/No recurring meeting conflicts/);
});

test("conflict links identify and open each same-named offering's meeting", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    sqlite.exec(`UPDATE offerings SET name='Biology' WHERE id=5;
        UPDATE meetings SET weekday=1,start_time='08:30',end_time='10:00',room='Room 204' WHERE id=5`);
    const page = await (await visit("/conflicts")).text();
    for (const id of [1,5]) {
        assert.ok(page.includes(`href="/schedules?meeting_id=${id}#meeting-editor">Biology · Section A · Existing timetable (#${id})</a>`));
    }
});

test("admin sees a teacher conflict between two offerings", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    // A teacher assigned to both Mathematics (2) and Computing (3), whose meetings overlap on Tuesday.
    sqlite.exec("UPDATE meetings SET weekday=2,start_time='10:00',end_time='12:00',building='South Hall',room='Lab 7' WHERE id=3");
    const teacher = sqlite.prepare("INSERT INTO accounts(login,role,password_hash) VALUES ('Tina','teacher','fixture')").run().lastInsertRowid;
    sqlite.exec(`INSERT INTO teaching_assignments VALUES (${teacher},2),(${teacher},3)`);
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/Tuesday/);
    assert.match(page,/Mathematics/);
    assert.match(page,/Computing/);
    assert.match(page,/Teachers/);
    assert.match(page,/Tina/);
    // Distinct rooms, so no room conflict line for the pair.
    assert.doesNotMatch(page,/Room 105, Room 105/);
});

test("admin sees a section conflict between two offerings", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    // Section A is linked to Biology (Mon 08:00–09:30) and Mathematics, whose meeting is moved to overlap it.
    sqlite.exec("UPDATE meetings SET weekday=1,start_time='09:00',end_time='11:00' WHERE id=2");
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/Monday/);
    assert.match(page,/Sections/);
    assert.match(page,/Section A/);
    assert.match(page,/Biology/);
    assert.match(page,/Mathematics/);
});

test("archived teachers, students and sections are excluded from conflict detection", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    // Biology and Mathematics overlap on Monday only through the archived section link.
    sqlite.exec(`UPDATE meetings SET weekday=1,start_time='09:00',end_time='11:00' WHERE id=2;
        UPDATE sections SET archived=1 WHERE id=1`);
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/No recurring meeting conflicts/);
});

test("an offering with two overlapping meetings reports a self-conflict", async t => {
    const {sqlite,visit} = conflictsFixture(t);
    // Biology gets a second weekly meeting overlapping its first: that is always a conflict.
    sqlite.exec("INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES (1,1,'09:00','10:00','Science Hall','Room 204')");
    const page = await (await visit("/conflicts")).text();
    assert.match(page,/Monday/);
    assert.match(page,/Biology.*overlaps.*Biology/s);
    // No shared sections/teachers/rooms beyond the same-offering rule is still a conflict.
    assert.match(page,/overlaps/);
});

test("local and Cloudflare recurring conflict lists require an overlapping class date in the same timetable", async t => {
    const {sqlite,visit}=conflictsFixture(t);
    const pages=async()=>[await (await visit("/conflicts")).text(),
        renderAdmin(sqlite,new URLSearchParams({view:"conflicts"}),"csrf")];
    const expectEmpty=async()=>{for(const page of await pages()) assert.match(page,/No recurring meeting conflicts/);};
    sqlite.exec(`INSERT INTO semesters VALUES(1,'Early','2030-01-07','2030-01-13','published'),
        (2,'Later','2030-01-14','2030-01-20','draft');
        UPDATE meetings SET weekday=1,start_time='08:30',end_time='09:30' WHERE id=2;
        UPDATE offerings SET semester_id=1 WHERE id=1;`);
    await expectEmpty(); // Legacy timetable is suspended during a published semester.
    sqlite.exec('UPDATE offerings SET semester_id=2 WHERE id=2');
    await expectEmpty();
    sqlite.exec('UPDATE offerings SET semester_id=1 WHERE id=2');
    for(const page of await pages()) assert.match(page,/Biology.*overlaps.*Mathematics/s);
    sqlite.exec("UPDATE meetings SET effective_from='2030-01-08',weekday=1 WHERE id=2");
    await expectEmpty(); // Its current Monday slot starts after the term's final Monday.
});
