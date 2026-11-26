import { campusToday, fail } from "./timetable-view.mjs";
import { effectiveEnrollment } from "./student-week.mjs";

// Timetables repeat weekly between changes. Sample a week at each boundary and
// restart the sample the day after a dated exception, including consecutive closures.
const calendar = `WITH
    request(offering,teacher,today) AS (VALUES(?,?,?)),
    target AS (SELECT o.id,o.semester_id,s.start_date,s.end_date FROM request r
        JOIN offerings o ON o.id=r.offering LEFT JOIN semesters s ON s.id=o.semester_id),
    relevant AS (SELECT o.id,o.name FROM offerings o,target t,request r WHERE o.semester_id IS t.semester_id
        AND (o.id=t.id OR EXISTS(SELECT 1 FROM teaching_assignments a WHERE a.teacher_id=r.teacher AND a.offering_id=o.id))),
    periods AS (SELECT p.* FROM meeting_periods p JOIN relevant o ON o.id=p.offering_id),
    changes AS (SELECT c.*,m.offering_id FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id JOIN relevant o ON o.id=m.offering_id),
    makeups AS (SELECT k.* FROM makeup_meetings k JOIN relevant o ON o.id=k.offering_id),
    exceptions(day) AS (
        SELECT original_date FROM changes UNION SELECT new_date FROM changes WHERE status='moved'
        UNION SELECT date FROM makeups UNION SELECT date FROM school_closures),
    boundaries(day) AS (
        SELECT today FROM request UNION SELECT start_date FROM target
        UNION SELECT effective_from FROM periods UNION SELECT effective_until FROM periods
        UNION SELECT date(end_date,'+1 day') FROM semesters WHERE status='published'
        UNION SELECT day FROM exceptions UNION SELECT date(day,'+1 day') FROM exceptions
        UNION SELECT start_date FROM enrollment_switches,request WHERE offering IN (from_offering_id,to_offering_id)
        UNION SELECT date(end_date,'+1 day') FROM enrollment_switches,request WHERE offering IN (from_offering_id,to_offering_id)),
    offsets(n) AS (VALUES(0),(1),(2),(3),(4),(5),(6)),
    days(day) AS (SELECT DISTINCT date(b.day,'+'||n||' days') FROM boundaries b,offsets,request WHERE b.day>=today),
    eligible AS (SELECT d.day FROM days d,target t WHERE d.day BETWEEN t.start_date AND t.end_date
        OR (t.semester_id IS NULL AND NOT EXISTS(SELECT 1 FROM semesters s WHERE s.status='published' AND d.day BETWEEN s.start_date AND s.end_date))),
    open_days AS (SELECT day FROM eligible WHERE NOT EXISTS(SELECT 1 FROM school_closures WHERE date=day)),
    slots(offering_id,slot,origin,day,start_time,end_time) AS (
        SELECT m.offering_id,m.id,d.day,d.day,m.start_time,m.end_time FROM open_days d JOIN periods m
            ON m.weekday%7=CAST(strftime('%w',d.day) AS INTEGER) AND m.effective_from<=d.day AND (m.effective_until IS NULL OR d.day<m.effective_until)
            WHERE NOT EXISTS(SELECT 1 FROM changes c WHERE c.meeting_id=m.id AND c.original_date=d.day AND c.status IN ('moved','cancelled'))
        UNION ALL SELECT c.offering_id,c.meeting_id,c.original_date,d.day,c.start_time,c.end_time
            FROM open_days d JOIN changes c ON c.new_date=d.day AND c.status='moved'
        UNION ALL SELECT k.offering_id,-k.id,d.day,d.day,k.start_time,k.end_time FROM eligible d JOIN makeups k ON k.date=d.day)
`;

export const teacherConflicts = calendar + `
    SELECT DISTINCT o.name,b.day AS date,b.start_time FROM request r JOIN slots a ON a.offering_id=r.offering
        JOIN slots b ON a.day=b.day AND a.start_time<b.end_time AND b.start_time<a.end_time
        JOIN relevant o ON o.id=b.offering_id
        WHERE (a.slot,a.origin)<>(b.slot,b.origin) ORDER BY b.day,b.start_time,o.name`;

export const assignmentAudience = calendar + `
    SELECT DISTINCT a.id AS student_id,a.login AS name FROM request r JOIN slots d ON d.offering_id=r.offering
        JOIN accounts a ON EXISTS(SELECT 1 FROM (${effectiveEnrollment("d.day")}) e
            WHERE e.offering_id=r.offering AND e.student_id=a.id)
        ORDER BY a.id`;

export function teacherConflictMessage(row) {
    return `Teacher conflict with ${row.name} on ${row.date} at ${row.start_time}.`;
}

export function checkLocalTeacherAssignment(db, offering, teacher) {
    // Both local add operations retain an existing assignment on retry.
    if (db.prepare("SELECT 1 FROM teaching_assignments WHERE teacher_id=? AND offering_id=?").get(teacher,offering)) return;
    const conflict = db.prepare(teacherConflicts).get(offering,teacher,campusToday());
    if (conflict) fail(409,teacherConflictMessage(conflict));
}
