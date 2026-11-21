# SCL database and student timetables

## What students see

Each student signs in and opens one weekly timetable. A student can follow a section, take classes individually, or combine the two. All students use the same login and Schedule page. The public Home map keeps its fictional example.

For example, Section A takes Monday Biology and Tuesday Mathematics. Ana follows Section A and sees both classes. Ben follows Section A, skips its Mathematics class, and takes Thursday Mathematics with Section B. He sees Monday Biology and Thursday Mathematics. Moving the Biology class to a different room updates both timetables.

## When a teacher changes a class

Teachers and students use the same Login page. After sign-in the server reads the role from the account record. Students go to their read-only timetable. For a teacher, the Login page becomes a private **My classes** editor with a logout button. It lists only that teacher's assigned offerings. An assigned teacher selects a meeting and calendar date and can publish, revise, or restore it immediately. A successful save makes the change visible on the next schedule request.

The server checks the active session, teacher role, and current teaching assignment before returning meeting details or accepting an edit. A teacher who loses an assignment loses access to that offering on the next request, even if an edit form is already open. Teacher responses contain only the class details needed for editing. The server keeps student rosters, account records, the SQLite file, and configuration private. Account and enrollment management remain on the VPN-only admin service.

When a professor requests leave, an admin can sign in through the VPN, select that professor's affected meeting and date, and publish the change directly from the admin interface. The teacher and admin edit the same dated meeting. Record the account that actually saved the edit. If both open the same meeting and one saves first, show the other editor the updated meeting before accepting a new edit. Students see the scheduling outcome. The professor's leave details stay private.

| Meeting change | What enrolled students see |
| --- | --- |
| Cancel a meeting because the teacher is unavailable | The original day and time with **Cancelled**. The teacher can leave the reason private. |
| Hold the meeting online | **Online** for that date, with an optional HTTPS meeting link or instructions in place of the room. |
| Move the meeting | **Rescheduled** with the new date, time, and location and a reference to the original slot. A room-only change shows the updated room. |
| Restore the regular meeting | The original meeting details return for that date. |

Students open the current calendar week and can choose another week. Use campus-local dates and show the date beside each weekday. For a move across weeks, mark the original slot as moved and show the class at its destination exactly once. Apply the same change to everyone enrolled in the offering through a section or individually. Students see published changes the next time they load or refresh Schedule.

For example, if Monday Biology moves online on November 23, Ana and Ben both see the online instructions for that meeting. Their November 30 Biology class still shows Science Hall, Room 204.

## Approaches

A shared timetable is easy to maintain and fits a section moving together. Individual enrollment fits students taking subjects across sections but requires the admin to assign every class. The proposed combination uses a section as a default and records only the student's additions and exclusions. It also supports a student with individual enrollments and no home section.

## SQLite records

The server creates a private `data/scl.db` that the operator can open in DB Browser for SQLite. Keep the live file outside the HTTP file allowlist and out of version control. Initialize it once with the existing five sample classes in one example section. Preserve operator edits on subsequent starts.

- **Accounts** store a unique login ID, role, salted password hash, and optional home section for students. Only an operator provisions admin accounts. A local setup command creates the first admin and identifies its allowed Tailscale user. Keep passwords and live credentials out of the repository.
- **Sections** identify student groups. **Class offerings** identify a particular run of a subject. Two sections of Mathematics meeting at different times have distinct offering IDs.
- **Meetings** store an offering's weekday, start and end times, building, and room. An offering can meet more than once a week. **Section offerings** link sections to their default classes.
- **Teaching assignments** link teacher accounts to offerings. **Meeting changes** store one current exception per meeting ID and original campus-local date, including its status, any replacement time or location, student-facing instructions, and the updating account and timestamp. Revisions update the same exception. Removing it restores the recurring meeting.
- **Student enrollment adjustments** store one inclusion or exclusion per student and offering. The weekly timetable includes all meetings from the home section plus individual inclusions, minus individual exclusions. Use distinct offering IDs so adding an inherited class never duplicates its meetings.

An admin can move a student to a new home section. Show the resulting timetable before saving, including existing individual adjustments, and save the section and any revised adjustments together. A room or time edit on an offering applies wherever that offering appears. For the first version, the database represents one active timetable. Conflicting meeting times should remain visible to the admin for resolution.

## Access and administration

The student server obtains the account ID from the authenticated session and queries that student's timetable. Keep the existing one-hour session, logout, weekday filter, and login redirect behavior. Show an empty timetable when a student has no assigned classes. Bootstrap the existing sample student on first setup and document how the operator can set its password after a restart.

Use a separate local admin service behind private Tailscale Serve. Require an allowed Tailscale identity from the trusted Serve proxy and its matching signed-in SCL admin account for every admin page and action. Keep the student and admin sessions separate. The student-facing service exposes no admin routes. The host and its local processes are trusted, and the admin service is bound to loopback. Document the required private network policy and verify it on the operator's tailnet before calling VPN access operational.

Through the admin interface, an authorized admin can manage teacher accounts and teaching assignments, student accounts, section membership, class offerings, recurring meeting times and rooms, and each student's enrollment adjustments. Keep a student's edited timetable consistent across a save. Use bound SQL parameters, foreign keys, server-side input validation, and HTML escaping when rendering stored values. Defer registration, map changes, and term history.

## Verification

Use an isolated temporary database for automated checks. Verify the regular, mixed, and individual-only examples, empty schedules, multiple meetings, duplicate enrollment handling, and the propagation of room changes. Check that accounts and schedule edits survive restart and that logged-out requests prompt for login. Test student isolation and both admin requirements independently. Check that DB Browser can read the generated SQLite file and that the web server does not serve it.

Verify that teachers can update only their own assigned offerings, and that students have read-only access. Exercise cancellation, online delivery, a cross-week move, revision, and restoration. Check the affected date for both enrollment paths and confirm the following recurring meeting still uses its usual time and room.

Check the Login page as a signed-out visitor, a student, and a teacher. Confirm that a teacher's editor lists only assigned classes and that removing an assignment blocks both reads and saves from an already-open editor. After logout, opening the editor should prompt for login again.

Verify that one teacher save publishes immediately, and that a VPN-authenticated admin can change or restore a dated meeting on behalf of an absent professor. Check that an admin edit is attributed to the admin, that an older edit cannot silently overwrite it, and that the next student request shows the saved result.
