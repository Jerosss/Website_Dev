CREATE TABLE admin_enrollment_previews (
    token TEXT PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    section_id INTEGER,
    adjustments TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    expires INTEGER NOT NULL
) STRICT;
CREATE INDEX admin_preview_expiry ON admin_enrollment_previews(expires);

-- A failed assertion aborts the entire D1 batch, including concurrent/replayed saves.
CREATE VIEW admin_preview_assertion AS SELECT 1 AS valid;
CREATE TRIGGER admin_require_current_preview INSTEAD OF INSERT ON admin_preview_assertion
WHEN NEW.valid IS NOT 1
BEGIN SELECT RAISE(ABORT, 'admin_enrollment_preview_stale'); END;
