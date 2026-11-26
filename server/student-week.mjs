import { mondayOf, shiftDate } from "./timetable-view.mjs";

// dateExpression is a SQL column or placeholder supplied by the caller.
export function effectiveEnrollment(dateExpression) {
    return `WITH active_switch AS (
        SELECT * FROM enrollment_switches WHERE ${dateExpression} BETWEEN start_date AND end_date
    ), membership AS (
        SELECT student_id,offering_id FROM student_offerings
        EXCEPT SELECT student_id,from_offering_id FROM active_switch
        UNION SELECT student_id,to_offering_id FROM active_switch
    )
    SELECT e.student_id,e.offering_id FROM membership e JOIN offerings o ON o.id=e.offering_id
    JOIN accounts participant ON participant.id=e.student_id AND participant.role='student' AND participant.archived=0
    WHERE (o.semester_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM semesters term WHERE term.status='published' AND ${dateExpression} BETWEEN term.start_date AND term.end_date
    )) OR EXISTS (SELECT 1 FROM semesters term WHERE term.id=o.semester_id AND term.status='published'
        AND ${dateExpression} BETWEEN term.start_date AND term.end_date)`;
}

const weeklySql = `WITH RECURSIVE days(day) AS (
    VALUES(?) UNION ALL SELECT date(day,'+1 day') FROM days WHERE day < ?
), slots AS (
    SELECT m.id meeting_id,m.offering_id,d.day date,d.day original_date,
        CASE c.status WHEN 'moved' THEN 'moved-from' WHEN 'online' THEN 'online'
        WHEN 'cancelled' THEN 'cancelled' ELSE 'regular' END kind,
        m.start_time,m.end_time,m.building,m.room,m.room_id,c.link,c.note,c.new_date,
        m.start_time original_start,m.end_time original_end
    FROM days d JOIN meeting_periods m ON m.weekday=1+(CAST(strftime('%w',d.day) AS INTEGER)+6)%7
        AND m.effective_from<=d.day AND (m.effective_until IS NULL OR d.day<m.effective_until)
    LEFT JOIN meeting_changes c ON c.meeting_id=m.id AND c.original_date=d.day
    WHERE c.status IS NULL OR c.status!='moved' OR c.new_date!=d.day
    UNION ALL
    SELECT m.id,m.offering_id,d.day,c.original_date,'moved-to',c.start_time,c.end_time,c.building,c.room,c.room_id,
        NULL,c.note,d.day,m.start_time,m.end_time
    FROM days d JOIN meeting_changes c ON c.status='moved' AND c.new_date=d.day JOIN meeting_periods m ON m.id=c.meeting_id
        AND m.effective_from<=c.original_date AND (m.effective_until IS NULL OR c.original_date<m.effective_until)
    UNION ALL
    SELECT k.id,k.offering_id,d.day,d.day,'makeup',k.start_time,k.end_time,k.building,k.room,k.room_id,NULL,k.note,NULL,NULL,NULL
    FROM days d JOIN makeup_meetings k ON k.date=d.day
)
SELECT slot.*,r.floor,r.directions,r.entrance,r.latitude,r.longitude,r.gate,r.gate_lat,r.gate_lng,r.approach,r.walking_verified,o.name,(SELECT group_concat(a.login, ', ') FROM teaching_assignments ta
    JOIN accounts a ON a.id=ta.teacher_id WHERE a.archived=0 AND ta.offering_id=o.id) teachers
FROM slots slot LEFT JOIN room_directory r ON r.id=slot.room_id JOIN offerings o ON o.id=slot.offering_id
WHERE EXISTS (SELECT 1 FROM (${effectiveEnrollment("slot.date")}) eligible
    WHERE eligible.student_id=? AND eligible.offering_id=slot.offering_id)
AND (slot.kind='makeup' OR NOT EXISTS (SELECT 1 FROM school_closures c WHERE c.date=slot.date))
ORDER BY slot.date,slot.start_time,o.name,slot.meeting_id`;

export function studentWeekQuery(studentId, week) {
    const monday = mondayOf(week);
    return {sql: weeklySql, args: [monday,shiftDate(monday,6),studentId]};
}

export async function studentWeek(db, studentId, week) {
    const {sql,args} = studentWeekQuery(studentId,week);
    return (await db.prepare(sql).bind(...args).all()).results;
}
