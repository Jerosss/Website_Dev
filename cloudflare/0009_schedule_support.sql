CREATE TABLE schedule_notifications (
    id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX notifications_by_account ON schedule_notifications(account_id,id);
CREATE TABLE schedule_history (
    id INTEGER PRIMARY KEY, actor TEXT NOT NULL, offering_id INTEGER REFERENCES offerings(id) ON DELETE SET NULL,
    student_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE timetable_issues (
    id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    section_id INTEGER NOT NULL REFERENCES sections(id), description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','In progress','Resolved')),
    response TEXT, responded_by INTEGER REFERENCES accounts(id),
    version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX issues_by_section ON timetable_issues(section_id,id);
