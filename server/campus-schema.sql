CREATE TABLE sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(login)) BETWEEN 1 AND 100),
    role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
    password_hash TEXT NOT NULL,
    section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
    tailscale_login TEXT COLLATE NOCASE,
    CHECK (section_id IS NULL OR role = 'student'),
    CHECK ((role = 'admin' AND tailscale_login IS NOT NULL AND length(trim(tailscale_login)) > 0)
        OR (role <> 'admin' AND tailscale_login IS NULL))
) STRICT;

CREATE TABLE offerings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00'),
    end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time < '24:00' AND end_time > start_time),
    building TEXT NOT NULL,
    room TEXT NOT NULL
) STRICT;
CREATE INDEX meetings_by_offering ON meetings(offering_id);

CREATE TABLE section_offerings (
    section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    PRIMARY KEY (section_id, offering_id)
) STRICT;

CREATE TABLE teaching_assignments (
    teacher_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    PRIMARY KEY (teacher_id, offering_id)
) STRICT;

CREATE TABLE enrollment_adjustments (
    student_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('include', 'exclude')),
    PRIMARY KEY (student_id, offering_id)
) STRICT;

CREATE TRIGGER assign_teacher BEFORE INSERT ON teaching_assignments
WHEN (SELECT role FROM accounts WHERE id = NEW.teacher_id) IS NOT 'teacher'
BEGIN SELECT RAISE(ABORT, 'Teaching assignments require a teacher'); END;
CREATE TRIGGER change_teacher BEFORE UPDATE OF teacher_id ON teaching_assignments
WHEN (SELECT role FROM accounts WHERE id = NEW.teacher_id) IS NOT 'teacher'
BEGIN SELECT RAISE(ABORT, 'Teaching assignments require a teacher'); END;
CREATE TRIGGER enroll_student BEFORE INSERT ON enrollment_adjustments
WHEN (SELECT role FROM accounts WHERE id = NEW.student_id) IS NOT 'student'
BEGIN SELECT RAISE(ABORT, 'Enrollment requires a student'); END;
CREATE TRIGGER change_student BEFORE UPDATE OF student_id ON enrollment_adjustments
WHEN (SELECT role FROM accounts WHERE id = NEW.student_id) IS NOT 'student'
BEGIN SELECT RAISE(ABORT, 'Enrollment requires a student'); END;
CREATE TRIGGER preserve_membership_roles BEFORE UPDATE OF role ON accounts
WHEN (NEW.role <> 'student' AND EXISTS (SELECT 1 FROM enrollment_adjustments WHERE student_id = OLD.id))
  OR (NEW.role <> 'teacher' AND EXISTS (SELECT 1 FROM teaching_assignments WHERE teacher_id = OLD.id))
BEGIN SELECT RAISE(ABORT, 'Remove assignments or adjustments before changing the account role'); END;

CREATE VIEW student_offerings(student_id, offering_id) AS
    SELECT a.id, so.offering_id FROM accounts AS a
        JOIN section_offerings AS so ON a.section_id = so.section_id
        WHERE a.role = 'student'
    UNION SELECT student_id, offering_id FROM enrollment_adjustments WHERE mode = 'include'
    EXCEPT SELECT student_id, offering_id FROM enrollment_adjustments WHERE mode = 'exclude';

CREATE TABLE meeting_changes (
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    original_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('normal','cancelled','online','moved')),
    new_date TEXT,
    start_time TEXT,
    end_time TEXT,
    building TEXT,
    room TEXT,
    link TEXT,
    note TEXT,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by INTEGER NOT NULL REFERENCES accounts(id),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (meeting_id, original_date)
) STRICT;
CREATE INDEX changes_by_destination ON meeting_changes(new_date) WHERE status = 'moved';

INSERT INTO sections(id, name) VALUES (1, 'Section A');
INSERT INTO offerings(id, name) VALUES
    (1, 'Biology'), (2, 'Mathematics'), (3, 'Computing'), (4, 'Literature'), (5, 'Physics');
INSERT INTO meetings(id, offering_id, weekday, start_time, end_time, building, room) VALUES
    (1, 1, 1, '08:00', '09:30', 'Science Hall', 'Room 204'),
    (2, 2, 2, '10:00', '11:30', 'North Hall', 'Room 105'),
    (3, 3, 3, '13:00', '14:30', 'Technology Center', 'Lab 2'),
    (4, 4, 4, '09:00', '10:30', 'Arts Hall', 'Room 302'),
    (5, 5, 5, '13:00', '14:30', 'Science Hall', 'Lab 1');
INSERT INTO section_offerings SELECT 1, id FROM offerings;
PRAGMA user_version = 1;
