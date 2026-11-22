ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1));
ALTER TABLE sections ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1));

CREATE TRIGGER archive_campus_sessions AFTER UPDATE OF archived ON accounts
WHEN NEW.archived = 1 BEGIN
    DELETE FROM campus_sessions WHERE account_id = NEW.id;
END;

CREATE TRIGGER archive_empty_sections BEFORE UPDATE OF archived ON sections
WHEN NEW.archived = 1 AND EXISTS (SELECT 1 FROM accounts WHERE section_id = NEW.id)
BEGIN
    SELECT RAISE(ABORT,'Move enrolled students before archiving this section.');
END;
