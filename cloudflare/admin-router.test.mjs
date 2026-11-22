import test from "node:test";
import assert from "node:assert/strict";
import {createAdminWorker} from "./admin-router.mjs";

const admin = {email:"staff@example.org",role:"admin",csrf:"test-token"};
const host = "https://admin.example.org";
function fixture(actor = admin) {
    const writes = [];
    const handlers = [async () => "<p>Records</p>",async (...args) => {writes.push(args);return null;}];
    const worker = createAdminWorker(async () => actor,{"/accounts":handlers,"/staff":handlers});
    return {writes,send:(path,options) => worker.fetch(new Request(host+path,options),{})};
}
test("staff management is owner-only on both reads and writes",async () => {
    const {send,writes} = fixture();
    assert.equal((await send("/staff")).status,403);
    assert.equal((await send("/staff",{method:"POST"})).status,403);
    assert.equal(writes.length,0);
});
test("an administrative write requires the session CSRF and same origin",async () => {
    const {send,writes} = fixture();
    const formPage = await send("/accounts");
    assert.equal(formPage.headers.get("Referrer-Policy"),"same-origin");
    for (const [origin,csrf,status] of [[host,"bad",403],["null","test-token",403],["https://other.example","test-token",403],[host,"test-token",303]]) {
        const res = await send("/accounts",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({csrf})});
        assert.equal(res.status,status);
        assert.equal(res.headers.get("Cache-Control"),"no-store");
    }
    assert.equal(writes.length,1);
});
