import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";
import { createSite } from "./campus-server.mjs";
import { openDatabase, setAccount } from "./database.mjs";

registerHooks({load(url,context,next) {
    if (!url.endsWith(".html")) return next(url,context);
    return {format:"module",shortCircuit:true,source:"export default "+JSON.stringify(readFileSync(new URL(url),"utf8"))};
}});
const worker=(await import("../cloudflare/campus-worker.mjs")).default;

for (const runtime of ["Worker","local"]) {
    test(runtime+" serves portal GET and POST with a trailing slash",async t=>{
        const {db,sqlite}=runtime==="local" ? {sqlite:openDatabase(":memory:")} : createTestD1();
        t.after(()=>sqlite.close());
        const account=setAccount(sqlite,{login:"teacher",role:"teacher",password:"test"});
        sqlite.prepare("INSERT INTO teaching_assignments VALUES(?,1)").run(account.id);
        let origin="https://campus.example.test";
        let request=req=>worker.fetch(req,{DB:db,LOGIN_LIMIT:{limit:()=>({success:true})},ASSETS:{fetch:()=>new Response(null,{status:404})}});
        if(runtime==="local"){
            const server=createSite({db:sqlite});
            server.listen(0,"127.0.0.1");
            await once(server,"listening");
            t.after(()=>new Promise(resolve=>server.close(resolve)));
            origin="http://127.0.0.1:"+server.address().port;
            request=req=>fetch(req,{redirect:"manual"});
        }
        let headers={};
        const get=path=>request(new Request(origin+path,{headers}));
        const post=(path,fields,source=origin)=>request(new Request(origin+path,{
            method:"POST",headers:{...headers,Origin:source},body:new URLSearchParams(fields)
        }));
        assert.equal((await get("/portal/enrollment/")).headers.get("location"),"/login.html");
        const login=await post("/login",{studentId:"teacher",password:"test"});
        headers={Cookie:login.headers.get("set-cookie").split(";")[0]};
        const page=await get("/portal/enrollment/?offering=1&date=2030-01-07");
        assert.equal(page.status,200);
        const html=await page.text();
        assert.match(html,/name="date" value="2030-01-07"/);
        const csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
        const fields={csrf,action:"makeup",offering_id:1,date:"2030-01-08",start_time:"15:00",end_time:"16:00",building:"West",room:"1"};
        assert.equal((await post("/makeups/",{...fields,csrf:"invalid"})).status,403);
        assert.equal((await post("/makeups/",fields,"https://other.example.test")).status,403);
        const preview=await post("/makeups/",fields);
        assert.equal(preview.status,200);
        assert.match(await preview.text(),/action="\/makeups"/);
        assert.equal((await get("/admin/semester-settings/")).status,404);
    });
}
