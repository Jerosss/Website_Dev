export const offeringCatalog = `SELECT o.*,s.status,s.start_date,s.end_date,s.name AS term_name,
    (SELECT group_concat(x.name,', ' ORDER BY x.name,x.id) FROM sections x JOIN section_offerings so ON so.section_id=x.id WHERE so.offering_id=o.id) AS sections,
    (SELECT group_concat(a.login,', ') FROM accounts a JOIN teaching_assignments t ON t.teacher_id=a.id WHERE t.offering_id=o.id) AS teachers
    FROM offerings o LEFT JOIN semesters s ON s.id=o.semester_id`;

export function describeOffering(offering) {
    return `${offering.name} · ${offering.sections || "Individual enrollment"} · ${offering.term_name || "Existing timetable"} (#${offering.id})`;
}
