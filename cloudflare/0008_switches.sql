CREATE TABLE enrollment_switches (
    id INTEGER PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    from_offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    to_offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL CHECK (end_date >= start_date),
    adviser_id INTEGER NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (from_offering_id <> to_offering_id)
) STRICT;
CREATE INDEX switches_by_student ON enrollment_switches(student_id,start_date,end_date);
CREATE INDEX switches_by_destination ON enrollment_switches(to_offering_id,start_date,end_date);

CREATE TABLE switch_previews (
    token TEXT PRIMARY KEY,
    adviser_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    from_offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    to_offering_id INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    revision INTEGER NOT NULL,
    expires INTEGER NOT NULL
) STRICT;

-- Pin the preview to the same schedule and membership state at commit time.
CREATE TABLE scheduling_revision(id INTEGER PRIMARY KEY CHECK (id=1),version INTEGER NOT NULL) STRICT;
INSERT INTO scheduling_revision VALUES(1,1);
CREATE TRIGGER revision_meetings_insert AFTER INSERT ON meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_meetings_update AFTER UPDATE ON meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_meetings_delete AFTER DELETE ON meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_meeting_changes_insert AFTER INSERT ON meeting_changes BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_meeting_changes_update AFTER UPDATE ON meeting_changes BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_meeting_changes_delete AFTER DELETE ON meeting_changes BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_makeup_meetings_insert AFTER INSERT ON makeup_meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_makeup_meetings_update AFTER UPDATE ON makeup_meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_makeup_meetings_delete AFTER DELETE ON makeup_meetings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_school_closures_insert AFTER INSERT ON school_closures BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_school_closures_update AFTER UPDATE ON school_closures BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_school_closures_delete AFTER DELETE ON school_closures BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_semesters_insert AFTER INSERT ON semesters BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_semesters_update AFTER UPDATE ON semesters BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_semesters_delete AFTER DELETE ON semesters BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_offerings_insert AFTER INSERT ON offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_offerings_update AFTER UPDATE ON offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_offerings_delete AFTER DELETE ON offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_sections_insert AFTER INSERT ON sections BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_sections_update AFTER UPDATE ON sections BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_sections_delete AFTER DELETE ON sections BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_offerings_insert AFTER INSERT ON section_offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_offerings_update AFTER UPDATE ON section_offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_offerings_delete AFTER DELETE ON section_offerings BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_teaching_assignments_insert AFTER INSERT ON teaching_assignments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_teaching_assignments_update AFTER UPDATE ON teaching_assignments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_teaching_assignments_delete AFTER DELETE ON teaching_assignments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_adjustments_insert AFTER INSERT ON enrollment_adjustments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_adjustments_update AFTER UPDATE ON enrollment_adjustments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_adjustments_delete AFTER DELETE ON enrollment_adjustments BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_advisers_insert AFTER INSERT ON section_advisers BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_advisers_update AFTER UPDATE ON section_advisers BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_section_advisers_delete AFTER DELETE ON section_advisers BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_accounts_insert AFTER INSERT ON accounts BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_accounts_update AFTER UPDATE OF role,section_id,archived,login ON accounts BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_accounts_delete AFTER DELETE ON accounts BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_switches_insert AFTER INSERT ON enrollment_switches BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_switches_update AFTER UPDATE ON enrollment_switches BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
CREATE TRIGGER revision_enrollment_switches_delete AFTER DELETE ON enrollment_switches BEGIN UPDATE scheduling_revision SET version=version+1 WHERE id=1; END;
