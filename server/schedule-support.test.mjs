import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./database.mjs";
import { localDb } from "./local-db.mjs";
import { handleSupport } from "./schedule-support.mjs";
import { semesterSettings } from "./scheduling-portal.mjs";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";

const submissionId = html => {
    const match = /name="submission_id" value="([^"]+)"/.exec(html);
    assert.ok(match, "each report form needs a submission identifier");
    return match[1];
};

test("semester settings displays each history entry once", async t => {
    const {sqlite,db} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec("INSERT INTO schedule_history(actor,message) VALUES('staff','Room revised')");
    const html = await semesterSettings({db,user:{id:1,role:"admin"},url:new URL("https://local/admin/semester-settings"),csrf:"test"});
    assert.equal(html.split("Schedule change history").length-1,1);
    assert.equal(html.split("Room revised").length-1,1);
});

test("a student tracks their report and only their adviser can respond", async t => {
    const sqlite = openDatabase(":memory:");
    t.after(() => sqlite.close());
    sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
        (1,'Ana','student','x',1),(2,'Adviser','teacher','x',NULL),(3,'Other','teacher','x',NULL),
        (4,'Ben','student','x',1);
        INSERT INTO section_advisers(section_id,teacher_id) VALUES(1,2)`);
    const visit = (id,params) => handleSupport({db:localDb(sqlite),user:{id,role:id===1||id===4?'student':'teacher'},
        csrf:'test',form:params ? new URLSearchParams(params) : null});
    const report = {action:'report',description:'Missing Math',submission_id:submissionId(await visit(1))};
    for (let attempt=0; attempt<2; attempt++) {
        assert.deepEqual(await visit(1,report),{redirect:"/portal/support#report-1"});
    }
    assert.equal(sqlite.prepare("SELECT count(*) n FROM timetable_issues").get().n,1);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM schedule_notifications").get().n,1);
    await assert.rejects(visit(1,{...report,description:"Different report"}),{status:409});
    assert.match(await visit(1),/Missing Math/);
    assert.doesNotMatch(await visit(4), /Missing Math/);
    assert.match(await visit(2), /Missing Math/);
    const answer={action:'respond',issue_id:'1',version:'0',status:'Resolved',response:'Math is restored.'};
    await assert.rejects(visit(3,answer),{status:403});
    await visit(2,answer);
    assert.match(await visit(2),/<option selected>Resolved<\/option>/);
    await assert.rejects(visit(2,answer),{status:409});
    assert.match(await visit(1), /Math is restored/);
    const nextId = submissionId(await visit(1));
    assert.notEqual(nextId,report.submission_id);
    assert.deepEqual(await visit(1,{...report,submission_id:nextId}),{redirect:"/portal/support#report-2"});
});

test("notifications and history page independently, with permissions applied before the limit", async t => {
    const {sqlite,db} = createTestD1();
    t.after(() => sqlite.close());
    sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash) VALUES (1,'Lee','teacher','x'),(2,'Ana','student','x');
        INSERT INTO teaching_assignments VALUES(1,1);
        WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<201)
        INSERT INTO schedule_notifications(account_id,message) SELECT 1,'Update-'||n FROM nums;
        INSERT INTO schedule_notifications(account_id,message) VALUES(2,'Private notification');
        INSERT INTO schedule_history(actor,offering_id,message) SELECT 'Office',1,'Change-'||id
          FROM schedule_notifications WHERE account_id=1 ORDER BY id;
        INSERT INTO schedule_history(actor,offering_id,message) VALUES('Office',2,'Other class');`);
    const start = new URL("https://campus.test/portal/support");
    const visit = url => handleSupport({db,user:{id:1,role:"teacher"},url,csrf:"test"});
    const link = (html,feed,label) => {
        const nav = html.match(new RegExp('<nav aria-label="'+feed+' pages">([\\s\\S]*?)</nav>'))?.[1] ?? "";
        const href = nav.match(new RegExp('<a href="([^"]+)">'+label+'</a>'))?.[1];
        return href ? new URL(href.replaceAll("&amp;","&"),start) : null;
    };
    const values = (html,prefix) => [...html.matchAll(new RegExp(prefix+'-(\\d+)',"g"))].map(m=>Number(m[1]));
    const first = await visit(start);
    assert.equal(values(first,'Update').length,100);
    assert.equal(values(first,'Change').length,100);
    assert.doesNotMatch(first,/Private notification|Other class/);
    assert.equal(link(first,"Notifications","Newer"),null);
    sqlite.exec("INSERT INTO schedule_notifications(account_id,message) VALUES(1,'Just arrived')");
    const second = await visit(link(first,"Notifications","Older"));
    assert.deepEqual(values(second,"Update"),Array.from({length:100},(_,i)=>101-i));
    assert.equal(values(second,"Change")[0],201);
    const both = await visit(link(second,"History","Older"));
    assert.deepEqual(values(both,"Update"),values(second,"Update"));
    assert.deepEqual(values(both,"Change"),values(second,"Update"));
    const last = await visit(link(both,"History","Older"));
    assert.deepEqual(values(last,"Change"),[1]);
    assert.equal(link(last,"History","Older"),null);
    assert.deepEqual(values(await visit(link(last,"History","Newer")),"Change"),values(both,"Change"));
    assert.deepEqual(values(await visit(link(second,"Notifications","Newer")),"Update"),values(first,"Update"));
});

test("admin history has no continuation at exactly 100 and honors a requested older page", async t => {
    const sqlite = openDatabase(":memory:");
    t.after(() => sqlite.close());
    const db = localDb(sqlite);
    const start = new URL("https://local/admin/semester-settings");
    const visit = url => semesterSettings({db,user:{id:1,role:"admin"},url,csrf:"test"});
    sqlite.exec(`WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<100)
        INSERT INTO schedule_history(actor,message) SELECT 'Office','Record-'||n FROM nums`);
    const page = await visit(start);
    assert.equal((page.match(/Record-\d+/g) || []).length,100);
    assert.doesNotMatch(page,/aria-label="History pages"/);
    sqlite.exec("INSERT INTO schedule_history(actor,message) VALUES('Office','Record-101')");
    const first = await visit(start);
    const older = first.match(/href="([^"]+)">Older<\/a>/);
    assert.ok(older);
    const last = await visit(new URL(older[1],start));
    assert.deepEqual(last.match(/Record-\d+/g),["Record-1"]);
    assert.match(last,/>Newer<\/a>/);
    await assert.rejects(visit(new URL("?history=older-invalid",start)),{status:400});
});
