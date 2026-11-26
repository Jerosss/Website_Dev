import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "./database.mjs";
import { renderSchedule, publishChange, weeklyRows } from "./timetable.mjs";
import { localDb } from "./local-db.mjs";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";
import { editMeeting } from "../cloudflare/meeting-edits.mjs";
import { studentWeek } from "./student-week.mjs";
import { campusToday, mondayOf, shiftDate } from "./timetable-view.mjs";

for (const backend of ["local","Worker"]) {
    test(backend+" recurring changes preserve earlier weeks and new slots begin on their effective date", async t => {
        const fixture = backend === "Worker" ? createTestD1() : {sqlite:openDatabase(":memory:")};
        const {sqlite} = fixture;
        const db = fixture.db ?? localDb(sqlite);
        t.after(() => sqlite.close());
        sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
            (1,'student','student','fixture',1),(2,'teacher','teacher','fixture',NULL);
            INSERT INTO teaching_assignments VALUES(2,1)`);
        const actor = {id:2,role:"teacher",login:"teacher"};
        const save = async fields => {
            const form = new URLSearchParams({scope:"recurring",offering_id:"1",
                weekday:"1",start_time:"08:00",end_time:"09:30",building:"Science Hall",...fields});
            if (backend === "Worker") return editMeeting(db,actor,form,"/changes",{recurring:true});
            return publishChange(sqlite,actor,form);
        };
        const rooms = async offset => (await studentWeek(db,1,shiftDate(campusToday(),offset)))
            .filter(r=>r.offering_id===1).map(r=>r.room);
        await save({meeting_id:"1",version:"1",room:"Updated room"});
        await save({meeting_id:"1",version:"2",room:"Final room"});
        await save({weekday:"6",room:"New Saturday room"});
        assert.deepEqual(await rooms(-14),["Room 204"]);
        assert.deepEqual(await rooms(14),["Final room","New Saturday room"]);
        await save({meeting_id:"1",version:"3",weekday:"5",room:"Friday room"});
        const original = mondayOf(shiftDate(campusToday(),-14));
        const change = new URLSearchParams({meeting_id:"1",original_date:original,
            recurring_version:"4",version:"0",status:"moved",new_date:shiftDate(original,1)});
        if (backend === "Worker") await editMeeting(db,actor,change,"/changes");
        else publishChange(sqlite,actor,change);
        const moved = (await studentWeek(db,1,original)).find(r=>r.kind==="moved-to");
        assert.equal(moved.room,"Room 204");
        const historicalRows = weeklyRows(sqlite,[1],original);
        assert.deepEqual(historicalRows.map(r=>[r.kind,r.room]),[["moved-from","Room 204"],["moved-to","Room 204"]]);
    });
}

test("a visiting student follows the destination teacher only during the switch", t => {
    const db = openDatabase(":memory:");
    t.after(() => db.close());
    db.exec(`INSERT INTO accounts(id,login,password_hash,role,section_id) VALUES
      (1,'Student','x','student',1),(2,'Visiting teacher','x','teacher',NULL);
      INSERT INTO sections(id,name) VALUES (2,'Section B');
      INSERT INTO offerings(id,name) VALUES (6,'Mathematics');
      INSERT INTO section_offerings VALUES (2,6);
      INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES (6,2,'10:00','11:30','Annex','B-210');
      INSERT INTO teaching_assignments VALUES (2,6);
      INSERT INTO section_advisers(section_id,teacher_id) VALUES (1,2);
      INSERT INTO enrollment_switches(student_id,from_offering_id,to_offering_id,start_date,end_date,adviser_id)
      VALUES(1,2,6,'2026-11-10','2026-11-23',2)`);
    const page = week => renderSchedule(db,{id:1,role:"student"},new URLSearchParams({week}));
    assert.doesNotMatch(page("2026-11-03"), /B-210/);
    assert.match(page("2026-11-10"), /Visiting teacher/);
    assert.match(page("2026-11-17"), /B-210/);
    assert.doesNotMatch(page("2026-11-17"), /Room 105/);
    assert.match(page("2026-11-24"), /Room 105/);
});
