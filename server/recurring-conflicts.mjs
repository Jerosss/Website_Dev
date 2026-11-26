import { offeringCatalog } from "./offering-catalog.mjs";

// Published semesters replace the legacy timetable. Two different semesters cannot run together.
export const recurringConflicts = `
    WITH catalog AS (SELECT id,name,sections AS offering_sections,term_name,semester_id,start_date,end_date FROM (${offeringCatalog}))
    SELECT a.weekday, a.start_time AS start_a, a.end_time AS end_a, b.start_time AS start_b, b.end_time AS end_b,
        a.id AS meeting_a, oa.id AS oid_a, oa.name AS name_a, oa.offering_sections AS sections_a, oa.term_name AS term_a,
        b.id AS meeting_b, ob.id AS oid_b, ob.name AS name_b, ob.offering_sections AS sections_b, ob.term_name AS term_b,
        CASE WHEN trim(a.building)=trim(b.building) COLLATE NOCASE AND trim(a.room)=trim(b.room) COLLATE NOCASE
            THEN a.building || ', ' || a.room END AS shared_room,
        (SELECT group_concat(t.login, ', ') FROM teaching_assignments ta JOIN teaching_assignments tb USING (teacher_id)
         JOIN accounts t ON t.id=ta.teacher_id WHERE t.archived=0 AND ta.offering_id=a.offering_id AND tb.offering_id=b.offering_id) AS teachers,
        (SELECT group_concat(s.login, ', ') FROM student_offerings sa JOIN student_offerings sb USING (student_id)
         JOIN accounts s ON s.id=sa.student_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS students,
        (SELECT group_concat(s.name, ', ') FROM section_offerings sa JOIN section_offerings sb USING (section_id)
         JOIN sections s ON s.id=sa.section_id WHERE s.archived=0 AND sa.offering_id=a.offering_id AND sb.offering_id=b.offering_id) AS sections
    FROM meetings a JOIN meetings b ON b.id>a.id AND a.weekday=b.weekday AND a.start_time<b.end_time AND b.start_time<a.end_time
    JOIN catalog oa ON oa.id=a.offering_id JOIN catalog ob ON ob.id=b.offering_id
    WHERE oa.semester_id IS ob.semester_id
      AND date(max(a.effective_from,b.effective_from,coalesce(oa.start_date,'0001-01-01')),
          'weekday ' || (a.weekday % 7)) <= coalesce(oa.end_date,'9999-12-31')
      AND (shared_room IS NOT NULL OR teachers IS NOT NULL OR students IS NOT NULL OR sections IS NOT NULL OR oa.id=ob.id)
    ORDER BY a.weekday,a.start_time,b.start_time,a.id,b.id`;
