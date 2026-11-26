import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function createTestD1() {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA foreign_keys=ON");
    for (const path of ["../../server/campus-schema.sql", "../0002_sessions.sql", "../0003_admin_access.sql", "../0004_meeting_versions.sql", "../0005_enrollment_previews.sql", "../0006_archive.sql", "../0007_semesters.sql", "../0008_switches.sql", "../0009_schedule_support.sql", "../0010_meeting_periods.sql", "../0011_report_submissions.sql","../0012_room_directory.sql"]) {
        sqlite.exec(readFileSync(new URL(path, import.meta.url), "utf8"));
    }
    function prepare(sql, values = []) {
        const statement = sqlite.prepare(sql);
        return {
            bind(...args) { return prepare(sql, args); },
            async first(column) {
                const row = statement.get(...values);
                return column ? row?.[column] ?? null : row ?? null;
            },
            async all() { return { results: statement.all(...values) }; },
            async run() {
                const meta = statement.run(...values);
                return { results: [], meta: { changes: meta.changes, last_row_id: meta.lastInsertRowid } };
            },
            execute() { return statement.columns().length ? this.all() : this.run(); }
        };
    }
    const db = {
        prepare,
        async batch(statements) {
            sqlite.exec("BEGIN");
            try {
                const results = [];
                for (const statement of statements) results.push(await statement.execute());
                sqlite.exec("COMMIT");
                return results;
            } catch (error) {
                sqlite.exec("ROLLBACK");
                throw error;
            }
        }
    };
    return { sqlite, db };
}
