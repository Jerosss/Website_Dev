ALTER TABLE timetable_issues ADD COLUMN submission_id TEXT;
CREATE UNIQUE INDEX issue_submission_by_student ON timetable_issues(student_id,submission_id);
