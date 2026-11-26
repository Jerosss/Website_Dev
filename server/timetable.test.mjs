import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase, setAccount } from "./database.mjs";
import { renderEditor, renderSchedule, publishChange } from "./timetable.mjs";
import { manageAdmin } from "./admin-dashboard.mjs";
import { localDb } from "./local-db.mjs";
import { portalPage } from "./scheduling-portal.mjs";

const params = values => new URLSearchParams(values);
const monday = "2026-11-23";
const week = params({ week: monday });
const selection = params({ meeting_id: "1", original_date: monday });
const change = values => params({ meeting_id: "1", original_date: monday, recurring_version: "1", version: "0", status: "cancelled", ...values });

function setup(t) {
    const db = openDatabase(":memory:");
    t.after(() => db.close());
    const account = (login, role, options = {}) => setAccount(db, { login, role, password: "Test student password!", ...options });
    const ana = account("ana", "student", { sectionId: 1 });
    const ben = account("ben", "student");
    const teacher = account("prof", "teacher");
    const admin = account("operator", "admin", { tailscaleLogin: "operator@example.org" });
    db.prepare("INSERT INTO teaching_assignments(teacher_id,offering_id) VALUES (?,1)").run(teacher.id);
    return { db, ana, ben, teacher, admin };
}

test("campus and admin navigation identifies only the page being viewed", async t => {
    const {db,ana,teacher,admin} = setup(t);
    const check = (html,expected) => {
        const navigation = /<nav>([\s\S]*?)<\/nav>/.exec(html)[1];
        const current = [...navigation.matchAll(/<a href="([^"]+)" aria-current="page">/g)].map(match => match[1]);
        assert.deepEqual(current,[expected]);
    };
    check(renderSchedule(db,ana,week),"/schedule.html");
    check(renderEditor(db,teacher,selection,"token"),"/login.html");
    check(renderEditor(db,admin,selection,"token",{admin:true}),"/editor");
    for (const [user,path] of [[teacher,"/portal/enrollment"],[teacher,"/makeups"],[teacher,"/portal/support"],
        [ana,"/portal/support"],[admin,"/admin/semester-settings"]]) {
        const url = new URL(path+"?page=1","https://campus.test");
        const page = await portalPage("<nav>{{navigation}}</nav>",{db:localDb(db),url,user,csrf:"token",form:null});
        check(page,path);
    }
});

test("a teacher must review a recurring room edit before publishing a dated change", t => {
    const { db, teacher } = setup(t);
    const datedForm = () => {
        const page = renderEditor(db, teacher, selection, "token");
        return change({ recurring_version: /name="recurring_version" value="(\d+)"/.exec(page)?.[1] ?? "" });
    };
    const before = datedForm();
    manageAdmin(db, params({ action:"meeting", id:1, offering:1, recurring_version:1, weekday:1,
        start_time:"08:00", end_time:"09:30", building:"Science Hall", room:"205" }), "token");
    assert.throws(() => publishChange(db, teacher, before), { status:409 });
    publishChange(db, teacher, datedForm());
    assert.equal(db.prepare("SELECT status FROM meeting_changes WHERE meeting_id=1").get().status,"cancelled");
});

test("the selected campus week uses the student's effective offerings and all their meeting slots", t => {
    const { db, ana, ben } = setup(t);
    assert.match(renderSchedule(db, ben, week), /No classes/);
    db.prepare("INSERT INTO enrollment_adjustments(student_id,offering_id,mode) VALUES (?,1,'include'),(?,2,'exclude')")
        .run(ana.id, ana.id);
    db.prepare("INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES (1,6,'08:00','09:30','Science Hall','Studio')").run();
    const html = renderSchedule(db, ana, params({ week: "2026-11-29", student_id: ben.id }));
    assert.equal(html.match(/<h3>Biology<\/h3>/g)?.length, 2);
    assert.doesNotMatch(html, /Mathematics/);
    assert.match(html, /datetime="2026-11-28"/);
    assert.match(html, /data-day="Saturday"/);
    db.prepare("UPDATE meetings SET room='Green 3' WHERE id=1").run();
    assert.match(renderSchedule(db, ana, week), /Green 3/);
});

test("a teacher sees only assigned meetings and loses read and publish access on revocation", t => {
    const { db, teacher, ana } = setup(t);
    const html = renderEditor(db, teacher, selection, "token", { admin: false });
    assert.match(html, /My classes/);
    assert.match(html, /Biology/);
    assert.match(html, /name="csrf" value="token"/);
    assert.doesNotMatch(html, /Mathematics|operator@example|Test student password/);
    assert.throws(() => publishChange(db, ana, change()), { status: 403 });
    db.exec("DELETE FROM teaching_assignments");
    assert.throws(() => renderEditor(db, teacher, selection, "", { admin: false }), { status: 404 });
    assert.throws(() => publishChange(db, teacher, change()), { status: 404 });
    assert.doesNotMatch(renderEditor(db, teacher, params(), "", {}), /Biology/);
});

test("dated changes apply to section and individual students, keeping later occurrences regular", t => {
    const { db, ana, ben, teacher } = setup(t);
    db.prepare("INSERT INTO enrollment_adjustments(student_id,offering_id,mode) VALUES (?,1,'include')").run(ben.id);
    publishChange(db, teacher, change());
    for (const student of [ana, ben]) assert.match(renderSchedule(db, student, week), /Cancelled/);
    publishChange(db, teacher, change({ version: 1, status: "online", note: "<Review> slides", link: "https://example.org/room" }));
    for (const student of [ana, ben]) {
        const html = renderSchedule(db, student, week);
        assert.match(html, /Online/);
        assert.match(html, /&lt;Review&gt; slides/);
        assert.match(html, /href="https:\/\/example.org\/room"/);
        assert.doesNotMatch(html, /Room 204/);
        const next = renderSchedule(db, student, params({ week: "2026-11-30" }));
        assert.match(next, /Room 204/);
        assert.doesNotMatch(next, /Online/);
    }
    db.exec("UPDATE meeting_changes SET link='javascript:alert(1)'");
    assert.doesNotMatch(renderSchedule(db, ben, week), /javascript:/);
});

test("a cross-week move shows one destination with the original reference and one departure marker", t => {
    const { db, ana, teacher } = setup(t);
    publishChange(db, teacher, change({ status: "moved", new_date: "2026-12-03", start_time: "13:00", end_time: "14:00", building: "Annex", room: "Gallery" }));
    const original = renderSchedule(db, ana, week);
    assert.match(original, /Moved to/);
    assert.equal(original.match(/<h3>Biology<\/h3>/g)?.length, 1);
    const destination = renderSchedule(db, ana, params({ week: "2026-11-30" }));
    assert.equal(destination.match(/<h3>Biology<\/h3>/g)?.length, 2);
    assert.equal(destination.match(/Gallery/g)?.length, 1);
    assert.match(destination, /Rescheduled/);
    assert.match(destination, /2026-11-23/);
    publishChange(db, teacher, change({ status: "moved", version: "1", new_date: monday, start_time: "08:00", end_time: "09:30", building: "Annex", room: "Gallery" }));
    const revised = renderSchedule(db, ana, week);
    assert.equal(revised.match(/<h3>Biology<\/h3>/g)?.length, 1);
    assert.match(revised, /Gallery/);
    assert.doesNotMatch(renderSchedule(db, ana, params({ week: "2026-11-30" })), /Gallery/);
});

test("admin restoration records its actor and rejects stale edits including first-version forms", t => {
    const { db, teacher, admin, ana } = setup(t);
    publishChange(db, teacher, change());
    assert.throws(() => publishChange(db, admin, change()), { status: 409 });
    assert.match(renderEditor(db, admin, selection, "", { admin: true }), /value="cancelled" selected/);
    publishChange(db, admin, change({ version: 1, status: "normal", updated_by: teacher.id }));
    const row = db.prepare("SELECT version, updated_by FROM meeting_changes WHERE meeting_id=1").get();
    assert.equal(row.updated_by, admin.id);
    assert.equal(row.version, 2);
    assert.doesNotMatch(renderSchedule(db, ana, week), /Cancelled/);
    for (const version of ["0", "1"]) {
        assert.throws(() => publishChange(db, teacher, change({ version })), error =>
            error.status === 409 && error.query.get("original_date") === monday);
    }
});

test("invalid dates, weekday mismatches, invalid moves and non-HTTPS links cannot publish", t => {
    const { db, teacher, ana } = setup(t);
    for (const invalid of [{ original_date: "2026-02-30" }, { original_date: "2026-11-25" },
        { version: "" }, { status: "online", link: "http://example.org" }, { status: "moved", new_date: monday, start_time: "17:00", end_time: "16:00", building: "Annex", room: "3" }]) {
        assert.throws(() => publishChange(db, teacher, change(invalid)), { status: 400 });
    }
    assert.throws(() => renderSchedule(db, ana, params({ week: "2026-00-00" })), { status: 400 });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM meeting_changes").get().n, 0);
});
