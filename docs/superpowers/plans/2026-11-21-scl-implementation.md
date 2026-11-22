# SCL database and scheduling implementation plan

Use the Superpowers subagent-driven development workflow. Implement the approved database and scheduling design in the current checkout containing the working frontend and server.

**Goal** — Personal weekly schedules, immediate teacher edits, and private administration backed by SQLite.

**Architecture** — Two loopback listeners share the database. Only the admin listener accepts an admin role and a matching trusted Serve identity. Sessions authorize every rendered page and mutation. Use Node's built-in SQLite, crypto, HTTP and test modules.

**Spec** — `docs/superpowers/specs/2026-11-21-scl-database-design.md`.

## Global constraints

Keep the logo, Home example and existing routes. Store the local database in ignored `data/scl.db`. Use Asia/Manila campus dates, one-hour in-memory sessions, escaped output, bound parameters, and transactions for related writes.

## Review focus

Verify revoked assignments, edits to a restored meeting with a stale version, moves across weeks, duplicate inherited enrollments and admin identity changes during a session.

## Tasks

- [x] **Storage.** Implement `server/database.mjs`, schema, bootstrap and operator CLI. Test persistence, salted credentials, independent student enrollments and atomic initialization in an isolated database.
- [x] **Schedules and publishing.** Implement `server/timetable.mjs`, teacher forms, dated student rendering, and schedule tests. Exercise revisions, restoration and stale edits. Use current assignment and actor identity on each request.
- [x] **Administration.** Implement `server/admin-dashboard.mjs` for student enrollment previews, teacher assignments, recurring classes and admin changes on behalf of a teacher. Verify form validation, conflicts and preview-to-save behavior.
- [x] **Integration.** Extend `server/campus-server.mjs` and `login.html`, with separate role-aware listeners, scoped sessions and form validation. Keep the student authentication regression suite. Verify redirects, role isolation, admin denial without matching identity and student updates through HTTP.
- [x] **Delivery.** Initialize the local SQLite file. Inspect its contents and integrity, run all tests, and document account setup, private Serve configuration and the limits of local verification in README.
