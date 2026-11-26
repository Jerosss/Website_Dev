-- Existing recurring meetings continue to cover the same historical dates.
ALTER TABLE meetings ADD COLUMN effective_from TEXT NOT NULL DEFAULT '0001-01-01';

CREATE TABLE meeting_history (
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    effective_from TEXT NOT NULL,
    effective_until TEXT NOT NULL CHECK (effective_from < effective_until),
    weekday INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    building TEXT NOT NULL,
    room TEXT NOT NULL,
    PRIMARY KEY (meeting_id, effective_from)
) STRICT;

-- Revisions made on the same campus date share a single effective period.
CREATE TRIGGER preserve_meeting_period BEFORE UPDATE OF effective_from ON meetings
WHEN NEW.effective_from > OLD.effective_from BEGIN
    INSERT INTO meeting_history VALUES (
        OLD.id, OLD.effective_from, NEW.effective_from, OLD.weekday,
        OLD.start_time, OLD.end_time, OLD.building, OLD.room
    );
END;
CREATE TRIGGER prevent_backdated_meeting_period BEFORE UPDATE OF effective_from ON meetings
WHEN NEW.effective_from < OLD.effective_from BEGIN
    SELECT RAISE(ABORT, 'Recurring meeting periods must advance.');
END;

CREATE VIEW meeting_periods AS
    SELECT id, offering_id, effective_from, NULL AS effective_until, weekday, start_time, end_time, building, room
    FROM meetings
    UNION ALL
    SELECT m.id, m.offering_id, h.effective_from, h.effective_until, h.weekday, h.start_time, h.end_time, h.building, h.room
    FROM meeting_history h JOIN meetings m ON m.id=h.meeting_id;
