import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "./database.mjs";
import { renderSchedule } from "./timetable.mjs";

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
