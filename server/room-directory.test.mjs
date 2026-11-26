import test from "node:test";
import assert from "node:assert/strict";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";
import { bootstrapSql } from "../cloudflare/provision-admin-owner.mjs";
import { editMeeting } from "../cloudflare/meeting-edits.mjs";
import { openDatabase } from "./database.mjs";
import { localDb } from "./local-db.mjs";
import { roomAdmin } from "./room-admin.mjs";
import { handleMakeup } from "./semester-admin.mjs";
import { publishChange,renderSchedule } from "./timetable.mjs";
import { campusToday,mondayOf,shiftDate } from "./timetable-view.mjs";

for (const runtime of ["SQLite","D1"]) test(runtime+" maps a real occurrence through admin, teacher and student workflows",async t=>{
    // All labels and coordinates here are fictional test fixtures.
    const fixture = runtime==="D1" ? createTestD1() : {sqlite:openDatabase(":memory:")};
    const {sqlite} = fixture;
    const db = fixture.db ?? localDb(sqlite);
    t.after(()=>sqlite.close());
    sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
        (1,'student','student','fixture',1),(2,'teacher','teacher','fixture',NULL),(3,'visitor','student','fixture',NULL);
        INSERT INTO teaching_assignments VALUES(2,1);
        INSERT INTO accounts(id,login,role,password_hash,tailscale_login) VALUES(4,'local','admin','fixture','admin@test');`);
    let admin = {id:4,role:"admin"};
    if (fixture.db) {
        sqlite.exec(bootstrapSql("test@example.edu"));
        admin = sqlite.prepare("SELECT email,account_id accountId,role FROM admin_identities").get();
    }
    const teacher = {id:2,role:"teacher"};
    const catalog = (values,user=admin)=>roomAdmin({db,user,csrf:"test",form:values && new URLSearchParams({csrf:"test",...values})});
    const entrance = {action:"building",entrance:"Blue door",latitude:10,longitude:120,gate:"Test gate",gate_lat:10.1,gate_lng:120,approach:"Follow the footpath."};
    await assert.rejects(catalog({...entrance,name:"Denied"},teacher),{status:403});
    await catalog({...entrance,name:"Fixture East"});
    await catalog({...entrance,name:"Fixture West"});
    await catalog({...entrance,id:1,version:1,entrance:"East blue door"});
    await assert.rejects(catalog({...entrance,id:1,version:1}),{status:409});
    const room = {action:"room",label:"Room 1",floor:"Level 2"};
    await catalog({...room,building_id:1,directions:"Turn east."});
    await catalog({...room,building_id:2,directions:"Turn west."});
    await assert.rejects(catalog({...room,building_id:1,directions:"Duplicate"}),{status:409});
    assert.match(await catalog(null),/Preview student directions/);
    const save = values=>{
        const form = new URLSearchParams(values);
        return fixture.db ? editMeeting(db,teacher,form,"/changes",{recurring:values.scope==="recurring"}) : publishChange(sqlite,teacher,form);
    };
    const weekly = {scope:"recurring",meeting_id:1,offering_id:1,version:1,weekday:1,start_time:"08:00",end_time:"09:30",room_id:1};
    assert.match(await save({...weekly,preview:1}),/Level 2 · Turn east/);
    sqlite.exec("INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES(5,1,'08:00','09:30','fixture east',' Room 1 ')");
    assert.match(await save({...weekly,preview:1}),/room conflict with Physics/);
    sqlite.exec("DELETE FROM meetings WHERE id=last_insert_rowid()");
    await save(weekly);
    const monday = mondayOf(shiftDate(campusToday(),14));
    const thursday = shiftDate(monday,3);
    sqlite.prepare("INSERT INTO enrollment_switches(student_id,from_offering_id,to_offering_id,start_date,end_date,adviser_id) VALUES(3,2,1,?,?,2)").run(monday,thursday);
    const change = {meeting_id:1,original_date:monday,recurring_version:2,version:0,status:"moved",new_date:thursday,start_time:"14:00",end_time:"15:00",room_id:2};
    await save(change);
    const page = (week,id=1)=>renderSchedule(sqlite,{role:"student",id},new URLSearchParams({week}));
    for (const id of [1,3]) {
        const html = page(monday,id);
        assert.match(html,/Find room/);
        assert.match(html,/Turn west/);
        assert.doesNotMatch(html,/Turn east/);
    }
    const usualRoom = ()=>page(shiftDate(monday,7));
    assert.match(usualRoom(),/Turn east/);
    const walkingLink = /href="(https:\/\/www\.google\.com\/maps\/dir\/[^"]+)"/;
    const adminUrl = walkingLink.exec(await catalog(null))[1];
    assert.equal(new URL(adminUrl.replaceAll("&amp;","&")).searchParams.get("origin"),"10.1,120");
    assert.doesNotMatch(usualRoom(),walkingLink);
    const verify = version=>({action:"verify-walk",id:1,version,walked:1});
    await assert.rejects(catalog({...verify(2),walked:0}),{status:400});
    await catalog(verify(2));
    assert.equal(walkingLink.exec(usualRoom())[1],adminUrl);
    await catalog({...entrance,id:1,version:3,approach:"Follow the signed footpath."});
    assert.match(usualRoom(),walkingLink);
    await catalog({...entrance,id:1,version:4,latitude:11});
    await assert.rejects(catalog(verify(4)),{status:409});
    assert.doesNotMatch(usualRoom(),walkingLink);
    await catalog(verify(5));
    await catalog({...entrance,id:1,version:6,latitude:11,gate_lng:121});
    assert.doesNotMatch(usualRoom(),walkingLink);
    await catalog(verify(7));
    await catalog({action:"hide-walk",id:1,version:8});
    assert.doesNotMatch(usualRoom(),walkingLink);
    assert.doesNotMatch(page(shiftDate(monday,7),3),/Find room/);
    assert.match(page(monday),/Room 105/);
    const makeup = fields=>handleMakeup({db,user:teacher,url:new URL("https://test.invalid/makeups"),csrf:"test",form:new URLSearchParams({csrf:"test",action:"makeup",offering_id:1,date:thursday,start_time:"15:00",end_time:"16:00",room_id:1,...fields})});
    const review = await makeup({});
    assert.match(review,/Turn east/);
    await makeup({confirmation:review.match(/name="confirmation" value="([^"]+)"/)[1]});
    assert.match(page(monday,3),/Makeup session/);
    assert.match(page(monday,3),/Turn east/);
    await save({...change,status:"online",version:1,link:"https://example.edu/session"});
    assert.match(page(monday),/Join online/);
    assert.doesNotMatch(page(monday),/Turn west/);
    await save({...change,status:"cancelled",version:2});
    assert.match(page(monday),/Cancelled/);
    assert.doesNotMatch(page(monday),/Turn west/);
});
