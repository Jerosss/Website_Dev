import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const defaultDatabasePath = fileURLToPath(new URL("../data/scl.db", import.meta.url));
const schemaFile = new URL("campus-schema.sql", import.meta.url);
const accountColumns = "id, login, role, section_id, tailscale_login";

export function openDatabase(path = process.env.SCL_DB_PATH || defaultDatabasePath) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(path);
    try {
        db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE");
        const { user_version: version } = db.prepare("PRAGMA user_version").get();
        if (version === 0) db.exec(readFileSync(schemaFile, "utf8"));
        if (version === 0 || version === 1) {
            db.exec(readFileSync(new URL("../cloudflare/0004_meeting_versions.sql", import.meta.url), "utf8"));
            db.exec("PRAGMA user_version = 2");
        } else if (version < 2 || version > 9) throw new Error("This database requires a different SCL schema version.");
        if (version < 3) {
            db.exec("ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))");
            db.exec("ALTER TABLE accounts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0");
            db.exec("ALTER TABLE sections ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))");
            db.exec("PRAGMA user_version = 3");
        }
        const migrations = ["0007_semesters.sql","0008_switches.sql","0009_schedule_support.sql","0010_meeting_periods.sql","0011_report_submissions.sql","0012_room_directory.sql"];
        for (const [index, file] of migrations.entries()) {
            if (version >= 4 + index) continue;
            db.exec(readFileSync(new URL("../cloudflare/" + file, import.meta.url), "utf8"));
            db.exec("PRAGMA user_version = " + (4 + index));
        }
        db.exec("COMMIT");
        return db;
    } catch (error) {
        db.close(); // Closing SQLite also rolls back an unfinished initialization.
        throw error;
    }
}

function validPassword(password) {
    return typeof password === "string" && password.length > 0 && Buffer.byteLength(password) <= 1024;
}

export function hashPassword(password) {
    if (!validPassword(password)) throw new Error("A password of 1 to 1024 UTF-8 bytes is required.");
    const salt = randomBytes(16);
    const digest = scryptSync(password, salt, 32);
    return ["scrypt", salt.toString("hex"), digest.toString("hex")].join("$");
}

export function verifyAccount(db, login, password) {
    if (typeof login !== "string" || !validPassword(password)) return null;
    const row = db.prepare("SELECT " + accountColumns + ", password_hash FROM accounts WHERE archived=0 AND login = ?")
        .get(login.trim());
    const match = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(row?.password_hash ?? "");
    // Unknown logins do the same password work as known logins.
    const salt = match ? Buffer.from(match[1], "hex") : Buffer.alloc(16);
    const expected = match ? Buffer.from(match[2], "hex") : Buffer.alloc(32);
    const actual = scryptSync(password, salt, 32);
    if (!timingSafeEqual(actual, expected) || !match) return null;
    const { password_hash, ...account } = row;
    return account;
}

function identifier(value, maxLength) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength ||
        /[\u0000-\u001f\u007f]/.test(value)) throw new Error("Invalid account identifier.");
    return value.trim();
}

// Operator provisioning. Existing records can only have their password reset.
export function setAccount(db, { login, password, role, sectionId, tailscaleLogin }) {
    login = identifier(login, 100);
    if (!["student", "teacher", "admin"].includes(role)) throw new Error("Unknown account role.");
    if (sectionId != null && (role !== "student" || !Number.isSafeInteger(sectionId) || sectionId < 1)) {
        throw new Error("A home section requires a student account and a positive section ID.");
    }
    if (tailscaleLogin != null) {
        if (role !== "admin") throw new Error("Only an admin account can have a Tailscale identity.");
        tailscaleLogin = identifier(tailscaleLogin, 254).toLowerCase();
    }
    const hash = hashPassword(password);
    db.exec("SAVEPOINT provision_account");
    try {
        const get = db.prepare("SELECT " + accountColumns + " FROM accounts WHERE login = ?");
        const existing = get.get(login);
        if (existing) {
            if (existing.role !== role ||
                (tailscaleLogin !== undefined && existing.tailscale_login !== tailscaleLogin) ||
                (sectionId !== undefined && existing.section_id !== sectionId)) {
                throw new Error("A password reset must retain the account's role, home section, and Tailscale identity.");
            }
            db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(hash, existing.id);
        } else {
            if (role === "admin" && !tailscaleLogin) throw new Error("An admin requires a Tailscale login.");
            db.prepare("INSERT INTO accounts(login, password_hash, role, section_id, tailscale_login) VALUES (?, ?, ?, ?, ?)")
                .run(login, hash, role, sectionId ?? null, tailscaleLogin ?? null);
        }
        const account = { ...get.get(login) };
        db.exec("RELEASE provision_account");
        return account;
    } catch (error) {
        db.exec("ROLLBACK TO provision_account; RELEASE provision_account");
        throw error;
    }
}
