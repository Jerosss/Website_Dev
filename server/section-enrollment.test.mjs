import test from "node:test";
import assert from "node:assert/strict";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";
import { handleEnrollment } from "./section-enrollment.mjs";
import { studentWeek } from "./student-week.mjs";
import { openDatabase } from "./database.mjs";
import { localDb } from "./local-db.mjs";

const adviser = {id:1,role:"teacher",login:"adviser"};
const receiver = {id:2,role:"teacher",login:"receiver"};
const start = "2026-11-23", end = "2026-12-06";
function fixture({db,sqlite} = createTestD1()) {
    sqlite.exec(`
        INSERT INTO sections VALUES(2,'B',0),(3,'C',0);
        INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
            (1,'adviser','teacher','x',NULL),(2,'receiver','teacher','x',NULL),(3,'regular','student','x',1),
            (4,'classmate','student','x',1),(5,'resident','student','x',2),(6,'irregular','student','x',3),(7,'other-adviser','teacher','x',NULL);
        INSERT INTO section_advisers VALUES(1,1),(3,7);
        INSERT INTO offerings(id,name,capacity) VALUES(6,'Mathematics',2);
        INSERT INTO section_offerings VALUES(2,6);
        INSERT INTO meetings(id,offering_id,weekday,start_time,end_time,building,room) VALUES(6,6,3,'08:00','09:00','North','202');
        INSERT INTO teaching_assignments VALUES(1,2),(2,6);
        INSERT INTO enrollment_adjustments VALUES(6,2,'include');`);
    const call = (user, params, post=false) => {
        const query = new URLSearchParams(params);
        return handleEnrollment({db,user,csrf:"csrf",url:new URL("https://school.test/portal/enrollment?"+query),form:post ? query : null});
    };
    const preview = async (user,student,overrides={})=>{
        const page = await call(user,{csrf:"csrf",action:"preview",student,from:2,to:6,start,end,...overrides},true);
        assert.match(page,/Current week/); assert.match(page,/Proposed week/); assert.match(page,/After the switch ends/);
        return page.match(/name="token" value="([^"]+)"/)[1];
    };
    const confirm = (user,token) => call(user,{csrf:"csrf",action:"confirm",token},true);
    return {sqlite,db,call,preview,confirm};
}
test("local adviser can confirm a switch once using the local installation schema",async t=>{
    const sqlite = openDatabase(":memory:");
    t.after(()=>sqlite.close());
    const f = fixture({sqlite,db:localDb(sqlite)});
    const token = await f.preview(adviser,3);
    await f.confirm(adviser,token);
    await assert.rejects(f.confirm(adviser,token),{status:409});
    assert.equal(sqlite.prepare("SELECT count(*) n FROM enrollment_switches").get().n,1);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM schedule_history").get().n,1);
});
test("adviser preview, dated rosters and schedule follow the one switched student",async()=>{
    const f = fixture();
    assert.match(await f.call(adviser,{student:3,from:2,start,end}),/1 seats available/);
    const token = await f.preview(adviser,3);
    await f.confirm(adviser,token);
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM schedule_notifications WHERE account_id IN (2,3)").get().n,2);
    assert.equal(f.sqlite.prepare("SELECT actor FROM schedule_history").get().actor,"adviser");
    for (const [date,offering,teacher] of [["2026-11-16",2,"adviser"],[start,6,"receiver"],["2026-12-07",2,"adviser"]]) {
        const math = (await studentWeek(f.db,3,date)).filter(r=>r.name==="Mathematics");
        assert.equal(math.length,1); assert.equal(math[0].offering_id,offering); assert.equal(math[0].teachers,teacher);
    }
    assert.equal((await studentWeek(f.db,4,start)).find(r=>r.name==="Mathematics").offering_id,2);
    assert.equal((await studentWeek(f.db,3,start)).length,5);
    const roster = async (teacher,offering,date) => (await f.call(teacher,{offering,date})).split("Show roster</button></form>")[1];
    assert.match(await roster(receiver,6,start),/regular/);
    assert.doesNotMatch(await roster(adviser,2,start),/<li>regular ·/);
    assert.doesNotMatch(await roster(receiver,6,"2026-12-07"),/<li>regular ·/);
    await assert.rejects(f.confirm(adviser,token),{status:409});
    f.sqlite.close();
});
test("competing advisers for a last seat preserve one complete switch",async()=>{
    const f = fixture(), other = {id:7,role:"teacher",login:"other-adviser"};
    const first = await f.preview(adviser,3), second = await f.preview(other,6);
    await f.confirm(other,second);
    await assert.rejects(f.confirm(adviser,first),{status:409});
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM enrollment_switches").get().n,1);
    assert.equal((await studentWeek(f.db,6,start))[0].offering_id,6);
    assert.equal((await studentWeek(f.db,3,start)).find(r=>r.name==="Mathematics").offering_id,2);
    f.sqlite.close();
});
test("subject teachers, other advisers, and students cannot change enrollment directly",async()=>{
    const f = fixture();
    await assert.rejects(f.preview(receiver,3),{status:403});
    await assert.rejects(f.preview(adviser,6),{status:403});
    await assert.rejects(f.preview({id:3,role:"student"},3),{status:403});
    await assert.rejects(f.call(receiver,{offering:2}),{status:403});
    await assert.rejects(f.call(adviser,{action:"confirm",token:"anything"},true),{status:403});
    f.sqlite.close();
});
test("a makeup conflict in the second week invalidates a preview without writes",async()=>{
    const f = fixture();
    const token = await f.preview(adviser,3);
    f.sqlite.exec("INSERT INTO makeup_meetings(offering_id,date,start_time,end_time,building,room) VALUES(3,'2026-12-02','08:15','09:15','South','A')");
    await assert.rejects(f.confirm(adviser,token),/Conflict with Computing.*2026-12-02, 08:15/);
    assert.match(await f.call(adviser,{student:3,from:2,start,end}),/Conflict with Computing/);
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM schedule_history").get().n,0);
    f.sqlite.close();
});
