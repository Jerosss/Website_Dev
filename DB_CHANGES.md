# Database changes

## Effective dates for recurring meetings

Migration `cloudflare/0010_meeting_periods.sql` advances the local SQLite schema from version 6 to version 7. The same SQL is used for Cloudflare D1.

- Added `meetings.effective_from`. Existing meetings start at the historical baseline of `0001-01-01`, so upgrading preserves the timetable that was available immediately before the migration.
- Added `meeting_history` to retain the weekday, time, building, and room from each earlier period. The end date is exclusive. A database trigger saves the previous period when a recurring edit advances its start date. A second trigger rejects moving that start date backward.
- Added the `meeting_periods` view so dated timetable queries can select the version that applies on the class date. Multiple edits effective on the same day use the latest revision for that day.

The migration preserves existing records. Earlier values overwritten before this migration cannot be reconstructed from the current meeting row.

Local installations apply the migration automatically when opened. Production D1 database `scl-db` applied migration 0010 on November 26, 2026 (Asia/Manila), before the Worker rollout.

## Adviser switch confirmation

The switch transaction now uses the existing `semester_edit_checks` validation view on both SQLite and D1. This fix requires no separate schema migration.

## Timetable report submissions

Migration `cloudflare/0011_report_submissions.sql` advances local SQLite to version 8. It adds a nullable submission identifier and a unique index on student and submission identifier. Existing reports retain their IDs, responses, and statuses. New forms use a fresh identifier so retrying the same form creates one report and one adviser notification.

Local SQLite applies the migration when opened. Production D1 database `scl-db` applied migration 0011 on November 26, 2026 (Asia/Manila), immediately after 0010. D1 reported success for both imports.
