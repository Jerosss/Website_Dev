CREATE TABLE semesters (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL CHECK(end_date >= start_date),
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published'))
) STRICT;
CREATE TRIGGER prevent_overlapping_semesters BEFORE UPDATE OF status,start_date,end_date ON semesters
WHEN NEW.status='published' AND EXISTS(
    SELECT 1 FROM semesters WHERE id<>NEW.id AND status='published'
    AND start_date<=NEW.end_date AND end_date>=NEW.start_date
) BEGIN SELECT RAISE(ABORT,'Published semesters overlap.'); END;
ALTER TABLE offerings ADD COLUMN semester_id INTEGER REFERENCES semesters(id);
ALTER TABLE offerings ADD COLUMN capacity INTEGER CHECK(capacity IS NULL OR capacity > 0);
CREATE INDEX offerings_by_semester ON offerings(semester_id);
CREATE TABLE section_advisers (
    section_id INTEGER PRIMARY KEY REFERENCES sections(id) ON DELETE CASCADE,
    teacher_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT
) STRICT;
CREATE TRIGGER adviser_role_insert BEFORE INSERT ON section_advisers
WHEN (SELECT role FROM accounts WHERE id=NEW.teacher_id) IS NOT 'teacher'
BEGIN SELECT RAISE(ABORT,'Adviser must be a teacher.'); END;
CREATE TRIGGER adviser_role_update BEFORE UPDATE OF teacher_id ON section_advisers
WHEN (SELECT role FROM accounts WHERE id=NEW.teacher_id) IS NOT 'teacher'
BEGIN SELECT RAISE(ABORT,'Adviser must be a teacher.'); END;
CREATE TRIGGER preserve_adviser_role BEFORE UPDATE OF role ON accounts
WHEN NEW.role<>'teacher' AND EXISTS(SELECT 1 FROM section_advisers WHERE teacher_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'Reassign advised sections first.'); END;
CREATE TABLE school_closures (
    date TEXT PRIMARY KEY,
    reason TEXT NOT NULL
) STRICT;
CREATE TABLE makeup_meetings (
    id INTEGER PRIMARY KEY,
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL CHECK(end_time>start_time),
    building TEXT NOT NULL,
    room TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    UNIQUE(offering_id,date,start_time)
) STRICT;
CREATE INDEX makeup_by_date ON makeup_meetings(date,offering_id);
CREATE VIEW semester_edit_checks AS SELECT 1 AS valid;
CREATE TRIGGER semester_edit_guard INSTEAD OF INSERT ON semester_edit_checks
WHEN NEW.valid IS NOT 1 BEGIN SELECT RAISE(ABORT,'Semester settings changed. Reopen the preview.'); END;
