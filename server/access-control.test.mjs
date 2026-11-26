import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { openDatabase, setAccount } from "./database.mjs";
import { createSite, createAdminSite } from "./campus-server.mjs";

test("student, teacher and admin sessions use their own permissions", async (t) => {
    const db = openDatabase(":memory:");
    t.after(() => db.close());
    const password = randomBytes(16).toString("hex");
    const staff = setAccount(db, { login: "faculty", role: "teacher", password });
    setAccount(db, { login: "learner", role: "student", sectionId: 1, password });
    const identity = "operator@example.test";
    setAccount(db, { login: "operator", role: "admin", tailscaleLogin: identity, password });
    db.prepare("INSERT INTO teaching_assignments(teacher_id,offering_id) VALUES (?,1)").run(staff.id);
    async function start(server) {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        t.after(() => new Promise(resolve => server.close(resolve)));
        return (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { redirect: "manual", ...options });
    }
    const site = await start(createSite({ db }));
    const admin = await start(createAdminSite({ db, adminOrigin: "https://admin.example.ts.net" }));
    const vpn = { "Tailscale-User-Login": identity };
    const login = (request, loginId, headers = {}) => request("/login", {
        method: "POST", headers, body: new URLSearchParams({ studentId: loginId, password }),
    });
    const cookie = result => result.headers.get("set-cookie").split(";")[0];
    assert.equal((await site("/admin")).status, 404);
    assert.equal((await site("/data/scl.db")).status, 404);
    for (let i = 0; i < 10; i++) {
        const denied = await site("/login", { method: "POST", body: new URLSearchParams({ studentId: "other", password: "incorrect" }) });
        assert.equal(denied.status, 401);
    }
    assert.equal((await login(site, "OTHER")).status, 429);
    assert.equal((await login(site, "learner")).status, 303);
    assert.equal((await admin("/login.html")).status, 403);
    assert.equal((await login(site, "operator")).status, 401);
    assert.equal((await login(admin, "faculty", vpn)).status, 401);
    const teacher = await login(site, "faculty");
    assert.equal(teacher.headers.get("location"), "/login.html");
    const teacherCookie = { Cookie: cookie(teacher) };
    const editor = await (await site("/login.html", { headers: teacherCookie })).text();
    assert.match(editor, /My classes/i);
    assert.match(editor, /Biology/);
    assert.doesNotMatch(editor, /Mathematics|operator@example.test/);
    const csrf = editor.match(/name="csrf" value="([^"]+)"/)[1];
    const datedChange = { csrf, meeting_id: "1", original_date: "2026-11-23", recurring_version: "1", version: "0",
        status: "online", link: "https://example.org/biology" };
    const change = fields => site("/changes", { method: "POST", headers: teacherCookie, body: new URLSearchParams(fields) });
    assert.equal((await change({ ...datedChange, csrf: "" })).status, 403);
    assert.equal((await change(datedChange)).status, 303);
    const stale = await change(datedChange);
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /name="version" value="1"/);
    db.prepare("DELETE FROM teaching_assignments WHERE teacher_id=?").run(staff.id);
    assert.doesNotMatch(await (await site("/login.html", { headers: teacherCookie })).text(), /Biology/);
    assert.equal((await change({ ...datedChange, version: "1" })).status, 404);
    const student = await login(site, "learner");
    assert.equal(student.headers.get("location"), "/schedule.html");
    const studentHeaders = { Cookie: cookie(student) };
    assert.match(await (await site("/schedule.html", { headers: studentHeaders })).text(), /Mathematics/);
    const week = () => site("/schedule.html?week=2026-11-23", { headers: studentHeaders }).then(res => res.text());
    assert.match(await week(), /https:\/\/example.org\/biology/);
    assert.equal((await site("/changes", { method: "POST", headers: studentHeaders, body: new URLSearchParams() })).status, 403);
    const operator = await login(admin, "operator", vpn);
    assert.equal(operator.headers.get("location"), "/admin");
    const adminHeaders = { ...vpn, Cookie: cookie(operator) };
    assert.equal((await admin("/admin", { headers: adminHeaders })).status, 200);
    const adminEditor = await (await admin("/editor?meeting_id=1&original_date=2026-11-23", { headers: adminHeaders })).text();
    const adminCsrf = adminEditor.match(/name="csrf" value="([^"]+)"/)[1];
    const restored = await admin("/changes", { method: "POST", headers: adminHeaders,
        body: new URLSearchParams({ ...datedChange, csrf: adminCsrf, version: "1", status: "normal" }) });
    assert.equal(restored.status, 303);
    assert.doesNotMatch(await week(), /https:\/\/example.org\/biology/);
    assert.equal((await admin("/admin", { headers: { Cookie: cookie(operator) } })).status, 403);
    assert.equal((await admin("/admin", { headers: { Cookie: cookie(operator), "Tailscale-User-Login": "wrong@example.test" } })).status, 403);
    const dashboard = await (await admin("/admin", { headers: adminHeaders })).text();
    const logoutToken = dashboard.match(/<form action="\/logout" method="post"><input type="hidden" name="csrf" value="([^"]+)"/)[1];
    const logout = fields => admin("/logout", { method:"POST", headers:adminHeaders, body:new URLSearchParams(fields) });
    assert.equal((await logout({csrf})).status,403);
    assert.equal((await admin("/admin", {headers:adminHeaders})).status,200);
    assert.equal((await logout({csrf:logoutToken})).status,303);
    assert.equal((await admin("/admin", {headers:adminHeaders})).headers.get("location"),"/login.html");
});
