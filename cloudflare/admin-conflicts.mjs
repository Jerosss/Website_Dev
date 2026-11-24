import { esc } from "../server/timetable-view.mjs";

const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const path = "/conflicts";

// Same self-join SQL as the Node admin dashboard's conflictsPage: two meetings conflict when
// they share a weekday and overlap in time, and share a room, teacher, student or section,
// or belong to the same offering (two meetings of one offering always conflict).
const conflictSql = `
    SELECT a.weekday, a.start_time AS start_a, a.end_time AS end_a, b.start_time AS start_b, b.end_time AS end_b,
        oa.id AS oid_a, oa.name AS name_a, ob.id AS oid_b, ob.name AS name_b,
        CASE WHEN trim(a.building)=trim(b.building) COLLATE NOCASE AND trim(a.room)=trim(b.room) COLLATE NOCASE
            THEN a.building || ', ' || a.room END AS shared_room,
        (SELECT group_concat(t.login, ', ') FROM teaching_assignments ta JOIN teaching_assignments tb USING (teacher_id)
         JOIN accounts t ON t.id=ta.teacher_id WHERE t.archived=0 AND ta.offering_id=a.offering_id AND tb.offering_id=b.offering_id) AS teachers,
        (SELECT group_concat(s.login, ', ') FROM student_offerings sa JOIN student_offerings sb USING (student_id)
         JOIN accounts s ON s.id=sa.student_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS students,
        (SELECT group_concat(s.name, ', ') FROM section_offerings sa JOIN section_offerings sb USING (section_id)
         JOIN sections s ON s.id=sa.section_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS sections
    FROM meetings a JOIN meetings b ON b.id>a.id AND a.weekday=b.weekday AND a.start_time<b.end_time AND b.start_time<a.end_time
    JOIN offerings oa ON oa.id=a.offering_id JOIN offerings ob ON ob.id=b.offering_id
    WHERE shared_room IS NOT NULL OR teachers IS NOT NULL OR students IS NOT NULL OR sections IS NOT NULL OR oa.id=ob.id
    ORDER BY a.weekday,a.start_time,b.start_time,a.id,b.id`;

export async function conflictsPage(db, actor, query = new URLSearchParams()) {
    const {results} = await db.prepare(conflictSql).all();
    if (!results.length) return '<p>No recurring meeting conflicts.</p>';
    const meeting = (row,suffix) => `<a href="/schedules">${esc(row["name_"+suffix])}</a> ${esc(row["start_"+suffix])}–${esc(row["end_"+suffix])}`;
    return '<div class="panels">' + results.map(r => `<section class="panel"><h2>${days[r.weekday]}</h2><p>${meeting(r,"a")} overlaps ${meeting(r,"b")}.</p>
${[["Room",r.shared_room],["Teachers",r.teachers],["Sections",r.sections],["Students",r.students]].filter(([,value]) => value).map(([label,value]) => `<p><strong>${label}</strong> · ${esc(value)}</p>`).join("")}</section>`).join("") + "</div>";
}

export async function conflictsAction() {
    return null;
}