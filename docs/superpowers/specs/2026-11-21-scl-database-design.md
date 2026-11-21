# SCL database and student timetables

## What students see

Each student signs in and opens one weekly timetable. A student can follow a section, take classes individually, or combine the two. All students use the same login and Schedule page. The public Home map keeps its fictional example.

For example, Section A takes Monday Biology and Tuesday Mathematics. Ana follows Section A and sees both classes. Ben follows Section A, skips its Mathematics class, and takes Thursday Mathematics with Section B. He sees Monday Biology and Thursday Mathematics. Moving the Biology class to a different room updates both timetables.

## Approaches

A shared timetable is easy to maintain and fits a section moving together. Individual enrollment fits students taking subjects across sections but requires the admin to assign every class. The proposed combination uses a section as a default and records only the student's additions and exclusions. It also supports a student with individual enrollments and no home section.

## SQLite records

The server creates a private `data/scl.db` that the operator can open in DB Browser for SQLite. Keep the live file outside the HTTP file allowlist and out of version control. Initialize it once with the existing five sample classes in one example section. Preserve operator edits on subsequent starts.

- **Accounts** store a unique login ID, role, salted password hash, and optional home section for students. Only an operator provisions admin accounts. A local setup command creates the first admin and identifies its allowed Tailscale user. Keep passwords and live credentials out of the repository.
- **Sections** identify student groups. **Class offerings** identify a particular run of a subject. Two sections of Mathematics meeting at different times have distinct offering IDs.
- **Meetings** store an offering's weekday, start and end times, building, and room. An offering can meet more than once a week. **Section offerings** link sections to their default classes.
- **Student enrollment adjustments** store one inclusion or exclusion per student and offering. The weekly timetable includes all meetings from the home section plus individual inclusions, minus individual exclusions. Use distinct offering IDs so adding an inherited class never duplicates its meetings.

An admin can move a student to a new home section. Show the resulting timetable before saving, including existing individual adjustments, and save the section and any revised adjustments together. A room or time edit on an offering applies wherever that offering appears. For the first version, the database represents one active timetable. Conflicting meeting times should remain visible to the admin for resolution.

## Access and administration

The student server obtains the account ID from the authenticated session and queries that student's timetable. Keep the existing one-hour session, logout, weekday filter, and login redirect behavior. Show an empty timetable when a student has no assigned classes. Bootstrap the existing sample student on first setup and document how the operator can set its password after a restart.

Use a separate local admin service behind private Tailscale Serve. Require an allowed Tailscale identity from the trusted Serve proxy and its matching signed-in SCL admin account for every admin page and action. Keep the student and admin sessions separate. The student-facing service exposes no admin routes. The host and its local processes are trusted, and the admin service is bound to loopback. Document the required private network policy and verify it on the operator's tailnet before calling VPN access operational.

Through the admin interface, an authorized admin can manage student accounts, section membership, class offerings, meeting times and rooms, and each student's enrollment adjustments. Keep a student's edited timetable consistent across a save. Use bound SQL parameters, foreign keys, server-side input validation, and HTML escaping when rendering stored values. Defer registration, map changes, and term history.

## Verification

Use an isolated temporary database for automated checks. Verify the regular, mixed, and individual-only examples, empty schedules, multiple meetings, duplicate enrollment handling, and the propagation of room changes. Check that accounts and schedule edits survive restart and that logged-out requests prompt for login. Test student isolation and both admin requirements independently. Check that DB Browser can read the generated SQLite file and that the web server does not serve it.
