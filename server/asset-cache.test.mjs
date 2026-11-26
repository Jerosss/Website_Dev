import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createSite, createAdminSite } from "./campus-server.mjs";
import { openDatabase } from "./database.mjs";

test("public assets revalidate by ETag and private pages stay out of shared caches", async t => {
    const db = openDatabase(":memory:");
    db.exec("INSERT INTO accounts(login,role,password_hash,tailscale_login) VALUES('staff','admin','x','staff@example.test')");
    const campus = createSite({db});
    const admin = createAdminSite({db,adminOrigin:"https://school.ts.net"});
    t.after(async () => {
        await Promise.all([campus,admin].map(server => new Promise(resolve => server.close(resolve))));
        db.close();
    });
    for (const server of [campus,admin]) {
        server.listen(0,"127.0.0.1");
        await once(server,"listening");
    }
    const get = (server,path,options) => fetch("http://127.0.0.1:"+server.address().port+path,{redirect:"manual",...options});
    for (const path of ["/Images/Logo-Icon.ico","/CSS-File/site.css","/js/theme.js"]) {
        const first = await get(campus,path);
        assert.equal(first.status,200);
        assert.match(first.headers.get("cache-control"),/public, max-age=[1-9]/);
        const etag = first.headers.get("etag");
        assert.ok(etag);
        const size = (await first.arrayBuffer()).byteLength;
        const cached = await get(campus,path,{headers:{"If-None-Match":etag}});
        assert.equal(cached.status,304);
        assert.equal(await cached.text(),"");
        const head = await get(campus,path,{method:"HEAD",headers:{"If-None-Match":'"old"'}});
        assert.equal(head.status,200);
        assert.equal(Number(head.headers.get("content-length")),size);
        assert.equal(await head.text(),"");
    }
    for (const path of ["/schedule.html","/login.html","/admin"]) {
        assert.equal((await get(campus,path)).headers.get("cache-control"),"no-store");
    }
    const css = await get(admin,"/CSS-File/admin.css",{headers:{"Tailscale-User-Login":"staff@example.test"}});
    assert.equal(css.status,200);
    assert.match(css.headers.get("cache-control"),/private/);
    const denied = await get(admin,"/CSS-File/admin.css",{headers:{"If-None-Match":css.headers.get("etag")}});
    assert.equal(denied.status,403);
    assert.equal(denied.headers.get("cache-control"),"no-store");
});
