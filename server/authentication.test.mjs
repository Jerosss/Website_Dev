import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createSite } from "./campus-server.mjs";

test("Schedule requires a current student session", async (t) => {
    const password = randomBytes(18).toString("hex");
    const server = createSite({ studentId: "student", password, sessionSeconds: 1 });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, options) => fetch(base + path, { redirect: "manual", ...options });
    const login = (value) => request("/login", {
        method: "POST", body: new URLSearchParams({ studentId: "student", password: value }),
    });
    function checkLoginPrompt(response) {
        assert.equal(response.status, 303);
        assert.equal(response.headers.get("location"), "/login.html");
    }

    for (const path of ["/", "/schedule", "/schedule.html"]) {
        const response = await request(path);
        checkLoginPrompt(response);
        assert.equal(await response.text(), "");
    }
    const legacyIndex = await request("/index.html");
    assert.equal(legacyIndex.status, 303);
    assert.equal(legacyIndex.headers.get("location"), "/home.html");
    assert.equal((await request("/server/views/schedule.html")).status, 404);
    assert.equal((await request("/home.html")).status, 200);
    assert.match(await (await request("/login.html")).text(), /method="post" action="\/login"/);
    const denied = await login("incorrect");
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("set-cookie"), null);
    assert.match(await denied.text(), /account ID or password is incorrect/);

    const accepted = await login(password);
    assert.equal(accepted.status, 303);
    assert.equal(accepted.headers.get("location"), "/schedule.html");
    const setCookie = accepted.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/);
    const headers = { Cookie: setCookie.split(";")[0] };
    const schedule = await request("/schedule.html", { headers });
    assert.equal(schedule.status, 200);
    const schedulePage = await schedule.text();
    assert.match(schedulePage, /id="meetings"/);
    const logoutToken = schedulePage.match(/<form[^>]*action="\/logout"[^>]*>\s*<input type="hidden" name="csrf" value="([^"]+)"/)[1];
    assert.equal(schedule.headers.get("cache-control"), "no-store");

    const logout = fields => request("/logout", { method: "POST", headers, body: new URLSearchParams(fields) });
    for (const fields of [{},{csrf:"expired-form-token"}]) {
        const rejected = await logout(fields);
        assert.equal(rejected.status,403);
        assert.equal(rejected.headers.get("set-cookie"),null);
    }
    assert.equal((await request("/schedule.html", { headers })).status,200);
    const signedOut = await logout({csrf:logoutToken});
    checkLoginPrompt(signedOut);
    assert.match(signedOut.headers.get("set-cookie"),/Max-Age=0/);
    checkLoginPrompt(await request("/schedule.html", { headers }));

    const secondCookie = (await login(password)).headers.get("set-cookie").split(";")[0];
    await new Promise(resolve => setTimeout(resolve, 1050));
    checkLoginPrompt(await request("/schedule.html", { headers: { Cookie: secondCookie } }));
});
