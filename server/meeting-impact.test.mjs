import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "./database.mjs";
import { meetingImpact } from "./meeting-impact.mjs";

const plan = {offeringId:1,meetingId:1,date:"2030-01-14",originalDate:"2030-01-07",
    start:"08:00",end:"09:30",building:"Science Hall",room:"Room 204",moved:true};

function impact(db, fields = {}) {
    const {sql,args} = meetingImpact({...plan,...fields});
    return db.prepare(sql).all(...args);
}

test("meeting impact combines original and replacement audiences but evaluates conflicts on the new date", t => {
    const db = openDatabase(":memory:");
    t.after(()=>db.close());
    db.exec(`INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
        (1,'Teacher','teacher','x',NULL),(2,'Original','student','x',1),
        (3,'New destination','student','x',NULL),(4,'Prior destination','student','x',NULL),
        (5,'Archived','student','x',1);
        UPDATE accounts SET archived=1 WHERE id=5;
        INSERT INTO teaching_assignments VALUES(1,1),(1,2);
        UPDATE meetings SET weekday=1,start_time='08:00',end_time='09:30',
            building='Science Hall',room='Room 204' WHERE id=2;
        INSERT INTO enrollment_adjustments VALUES(3,3,'include'),(4,3,'include');
        INSERT INTO enrollment_switches(student_id,from_offering_id,to_offering_id,start_date,end_date,adviser_id)
            VALUES(2,1,3,'2030-01-14','2030-01-21',1),
                  (3,3,1,'2030-01-14','2030-01-14',1),(4,3,1,'2030-01-21','2030-01-21',1);
        INSERT INTO meeting_changes(meeting_id,original_date,status,new_date,start_time,end_time,building,room,updated_by)
            VALUES(1,'2030-01-07','moved','2030-01-21','09:00','10:00','Science Hall','Former room',1);
        INSERT INTO meeting_changes(meeting_id,original_date,status,updated_by) VALUES(1,'2030-01-14','cancelled',1)`);
    const rows = impact(db);
    assert.deepEqual(rows.filter(r=>r.kind==="affected").map(r=>r.student_id).sort(),[2,3,4]);
    const conflicts = rows => rows.filter(r=>r.kind!=="affected").map(r=>r.kind).sort();
    assert.deepEqual(conflicts(rows),["room","teacher"]);
    db.exec("INSERT INTO enrollment_adjustments VALUES(3,2,'include')");
    assert.deepEqual(conflicts(impact(db)),["room","student","teacher"]);
    db.exec("INSERT INTO semesters VALUES(1,'Draft','2030-01-01','2030-01-31','draft'); UPDATE offerings SET semester_id=1 WHERE id IN (1,2)");
    assert.deepEqual(impact(db).map(r=>r.kind).sort(),["room","teacher"]);
});

test("meeting impact reads section memberships a bounded number of times as the roster grows", t => {
    const db = openDatabase(":memory:");
    t.after(()=>db.close());
    let reads = 0;
    db.function("observe_membership", id=>{ reads++; return id; });
    const {sql} = db.prepare("SELECT sql FROM sqlite_schema WHERE name='student_offerings'").get();
    db.exec(sql.replace("VIEW student_offerings","VIEW base_student_offerings"));
    db.exec(`DROP VIEW student_offerings;
        CREATE VIEW student_offerings AS SELECT observe_membership(student_id) AS student_id,offering_id FROM base_student_offerings;
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
        INSERT INTO accounts(login,role,password_hash,section_id) SELECT 'Student '||i,'student','x',1 FROM n`);
    const rows = impact(db,{weekday:1,originalDate:plan.date,moved:false});
    assert.equal(rows.filter(r=>r.kind==="affected").length,100);
    const memberships = db.prepare("SELECT count(*) AS n FROM base_student_offerings").get().n;
    assert.ok(reads<=memberships*4,`Read ${memberships} memberships ${reads} times in total`);
});
