CREATE TABLE admin_identities (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    account_id INTEGER UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
    role TEXT NOT NULL CHECK(role IN ('owner','admin')),
    state TEXT NOT NULL CHECK(state IN ('invited','active','revoked'))
) STRICT;

-- Each Access identity owns a distinct audit account. Its campus password is disabled.
CREATE TRIGGER admin_identity_account AFTER INSERT ON admin_identities
WHEN NEW.account_id IS NULL
BEGIN
    INSERT INTO accounts(login,role,password_hash,tailscale_login)
        VALUES ('private-' || lower(hex(randomblob(16))), 'admin', 'disabled',
                'access-only:' || lower(hex(randomblob(16))));
    UPDATE admin_identities SET account_id=last_insert_rowid() WHERE email=NEW.email;
END;

CREATE TRIGGER admin_keep_owner BEFORE UPDATE OF state,role ON admin_identities
WHEN OLD.state='active' AND OLD.role='owner' AND (NEW.state<>'active' OR NEW.role<>'owner')
 AND NOT EXISTS(SELECT 1 FROM admin_identities WHERE role='owner' AND state='active' AND email<>OLD.email)
BEGIN SELECT RAISE(ABORT,'last active owner'); END;

CREATE TRIGGER admin_keep_owner_on_delete BEFORE DELETE ON admin_identities
WHEN OLD.state='active' AND OLD.role='owner'
 AND NOT EXISTS(SELECT 1 FROM admin_identities WHERE role='owner' AND state='active' AND email<>OLD.email)
BEGIN SELECT RAISE(ABORT,'last active owner'); END;

-- The first statement in each D1 write batch asserts authorization inside its transaction.
CREATE VIEW admin_write_checks AS SELECT 1 AS authorized;
CREATE TRIGGER admin_require_authorization INSTEAD OF INSERT ON admin_write_checks
WHEN NEW.authorized IS NOT 1
BEGIN SELECT RAISE(ABORT,'admin_write_authorized'); END;
