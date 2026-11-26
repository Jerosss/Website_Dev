import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { openDatabase, setAccount, verifyAccount } from "./database.mjs";

function temporaryDirectory(t) {
    const dir = mkdtempSync(join(tmpdir(), "scl-database-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test("opening again preserves operator edits, deleted sample data, and credentials", t => {
    const path = join(temporaryDirectory(t), "private", "scl.db");
    const db = openDatabase(path);
    try {
        assert.equal(db.prepare("SELECT count(*) AS n FROM accounts").get().n, 0);
        assert.deepEqual(db.prepare("SELECT name FROM offerings ORDER BY id").all().map(row => row.name),
            ["Biology", "Mathematics", "Computing", "Literature", "Physics"]);
        setAccount(db, { login: "Sample", password: "first", role: "student", sectionId: 1 });
        db.exec("UPDATE meetings SET room = 'Lab 7' WHERE id = 1; DELETE FROM offerings WHERE id = 5");
    } finally { db.close(); }

    const reopened = openDatabase(path);
    try {
        assert.equal(reopened.prepare("SELECT room FROM meetings WHERE id = 1").get().room, "Lab 7");
        assert.equal(reopened.prepare("SELECT count(*) AS n FROM offerings").get().n, 4);
        assert.deepEqual(verifyAccount(reopened, "  sample ", "first"), {
            id: 1, login: "Sample", role: "student", section_id: 1, tailscale_login: null,
        });
        assert.equal(reopened.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    } finally { reopened.close(); }
});

test("initialization rolls back every new table on schema conflict", t => {
    const path = join(temporaryDirectory(t), "legacy.db");
    const raw = new DatabaseSync(path);
    try {
        raw.exec("CREATE TABLE meetings (legacy INTEGER)");
        assert.throws(() => openDatabase(path));
        assert.deepEqual(raw.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
            .map(row => row.name), ["meetings"]);
        assert.equal(raw.prepare("PRAGMA user_version").get().user_version, 0);
    } finally { raw.close(); }
});

test("upgrading a version 6 installation preserves its existing timetable", t => {
    const path = join(temporaryDirectory(t), "campus.db");
    const previous = new DatabaseSync(path);
    try {
        for (const file of ["./campus-schema.sql", "../cloudflare/0004_meeting_versions.sql"]) {
            previous.exec(readFileSync(new URL(file, import.meta.url), "utf8"));
        }
        previous.exec(`ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE accounts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE sections ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;`);
        for (const file of ["0007_semesters.sql", "0008_switches.sql", "0009_schedule_support.sql"]) {
            previous.exec(readFileSync(new URL("../cloudflare/" + file, import.meta.url), "utf8"));
        }
        previous.exec("UPDATE meetings SET room='Former lab',version=3 WHERE id=1; PRAGMA user_version=6");
    } finally { previous.close(); }

    const db = openDatabase(path);
    try {
        assert.equal(db.prepare("PRAGMA user_version").get().user_version, 8);
        assert.deepEqual({ ...db.prepare("SELECT effective_from, room FROM meeting_periods WHERE id=1").get() },
            { effective_from:"0001-01-01", room:"Former lab" });
        assert.equal(db.prepare("SELECT version FROM meetings WHERE id=1").get().version, 3);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meeting_history").get().n, 0);
    } finally { db.close(); }
});

test("credentials use independent salts and resets preserve account permissions", t => {
    const db = openDatabase(":memory:");
    t.after(() => db.close());
    const admin = setAccount(db, { login: "owner", role: "admin", password: "secret", tailscaleLogin: "OPS@example.org" });
    const student = setAccount(db, { login: "Pat", role: "student", password: "secret", sectionId: 1 });
    const hashes = db.prepare("SELECT password_hash FROM accounts").all().map(r => r.password_hash);
    assert.notEqual(hashes[0], hashes[1]);
    assert.ok(hashes.every(value => !value.includes("secret")));
    assert.equal(verifyAccount(db, "Pat", "bad"), null);
    assert.equal(verifyAccount(db, "missing", "secret"), null);
    assert.throws(() => setAccount(db, { login: "owner", role: "student", password: "new" }));
    assert.throws(() => setAccount(db, { login: "owner", role: "admin", password: "new", tailscaleLogin: "other@example.org" }));
    assert.deepEqual(verifyAccount(db, "owner", "secret"), admin);
    assert.deepEqual(setAccount(db, { login: "pat", role: "student", password: "new" }), student);
    assert.deepEqual(verifyAccount(db, "Pat", "new"), student);
    assert.equal(verifyAccount(db, "Pat", "secret"), null);
});

test("student enrollment merges section and individual offerings and enforces role references", t => {
    const db = openDatabase(":memory:");
    t.after(() => db.close());
    const ana = setAccount(db, { login: "ana", role: "student", password: "example", sectionId: 1 });
    const ben = setAccount(db, { login: "ben", role: "student", password: "example" });
    const lee = setAccount(db, { login: "lee", role: "teacher", password: "example" });
    const adjust = db.prepare("INSERT INTO enrollment_adjustments VALUES (?, ?, ?)");
    adjust.run(ana.id, 1, "include");
    adjust.run(ana.id, 2, "exclude");
    adjust.run(ben.id, 2, "include");
    const offerings = db.prepare("SELECT offering_id FROM student_offerings WHERE student_id=? ORDER BY offering_id");
    assert.deepEqual(offerings.all(ana.id).map(row => row.offering_id), [1, 3, 4, 5]);
    assert.deepEqual(offerings.all(ben.id).map(row => row.offering_id), [2]);
    assert.throws(() => adjust.run(lee.id, 2, "include"));
    assert.throws(() => db.prepare("INSERT INTO teaching_assignments VALUES (?, 1)").run(ana.id));
    assert.throws(() => adjust.run(ben.id, 999, "include"));
});

test("operator CLI initializes, provisions, assigns, and resets without printing the password", t => {
    const path = join(temporaryDirectory(t), "private", "scl.db");
    const setup = fileURLToPath(new URL("manage-database.mjs", import.meta.url));
    function command(args, password) {
        const result = spawnSync(process.execPath, [setup, ...args], {
            encoding: "utf8", env: { ...process.env, SCL_DB_PATH: path, SCL_SETUP_PASSWORD: password || "" },
        });
        assert.equal(result.status, 0, result.stderr);
        if (password) assert.ok(!(result.stdout + result.stderr).includes(password));
    }
    command(["init"]);
    command(["account", "admin", "owner", "--tailscale-login", "ops@example.org"], "test-password-1");
    command(["account", "teacher", "Lee"], "test-password-2");
    command(["assign", "Lee", "1"]);
    command(["account", "teacher", "Lee"], "test-password-3");
    const db = openDatabase(path);
    try {
        const teacher = verifyAccount(db, "lee", "test-password-3");
        assert.equal(db.prepare("SELECT offering_id FROM teaching_assignments WHERE teacher_id=?").get(teacher.id).offering_id, 1);
        db.exec("UPDATE meetings SET weekday=1,start_time='08:00',end_time='09:00' WHERE offering_id=2");
        const conflict=spawnSync(process.execPath,[setup,"assign","Lee","2"],{
            encoding:"utf8",env:{...process.env,SCL_DB_PATH:path}
        });
        assert.equal(conflict.status,1);
        assert.match(conflict.stderr,/Teacher conflict with Biology/);
        assert.equal(db.prepare("SELECT count(*) n FROM teaching_assignments WHERE teacher_id=?").get(teacher.id).n,1);
        assert.equal(verifyAccount(db, "owner", "test-password-1").tailscale_login, "ops@example.org");
    } finally { db.close(); }
});
