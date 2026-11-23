# SCL section and student scheduling

## Task for the implementing agent

Implement this brief in the existing SCL portal. Deliver the workflows through the campus and admin interfaces, with database migrations and tests. Read the current code first and reuse the scheduling and enrollment logic already in place. Run the repository's tests and applicable Worker bundle checks from the README. In your handoff, report what you verified and identify anything that still needs a live environment to verify.

## Operating model

Each section has a shared timetable. Every student inherits their section's subjects. An adviser can adjust an individual timetable for either a regular or an irregular student. A student who attends a subject with another section follows that class's actual meetings, teacher, room changes, and cancellations. One student's switch leaves their classmates' schedules intact.

| Role | Responsibilities |
| --- | --- |
| Admin | Manage section timetables, designate section advisers, and assign a teacher to each subject offering. The same subject can have different teachers and meeting times in different sections. |
| Subject teacher | Manage recurring meetings and individual dates for assigned offerings, including changes of time or room, online meetings, cancellations, and makeup sessions. View the roster of students actually attending each class. |
| Section adviser | View the section roster and manage each advisee's individual timetable. Find classes across sections, preview a switch, and set its effective dates. A teacher who also serves as an adviser can exercise both responsibilities within their respective assignments. |
| Student | View their own timetable and teachers, receive relevant updates, report a timetable issue to their adviser, and track its response. Timetable editing is restricted to authorized staff. |

## Adviser workflow

1. Open a student from the adviser's section roster. Show the section timetable and identify any individual changes that apply to this student.
2. Find offerings of the needed subject across sections. Show the teacher, meeting times, available seats, and conflicts with the student's other classes.
3. Compare the current and proposed week side by side. Support temporary changes with start and end dates and changes lasting through the semester. Show which classes the student will attend when a temporary change ends.
4. Use **adviser confirmation** as the proposed default for a cross-section switch. The alternative discussed was prior approval by the receiving teacher. This brief assumes the adviser can confirm directly and the receiving teacher is notified.
5. Recheck availability and conflicts at confirmation. Apply the enrollment change consistently to the timetable and both class rosters for the effective dates. Notify the student and receiving teacher, and record who made the change and when.

## Publishing and student support

- Before a staff member publishes a schedule edit, show its effective date, whether it applies once or recurs, and who it affects. Check student, teacher, and room conflicts and identify the conflicting class and time.
- Let staff prepare a semester timetable as a draft and choose when to publish it. Students keep access to their current schedule while staff prepare the next semester.
- Provide a school calendar for holidays and closures. Reflect closures and published makeup sessions in the relevant week's timetable.
- Notify each affected student of the specific change and when it takes effect. Keep a staff-visible change history with the editor and affected class or student. In-portal notifications are a suitable default.
- Let a student report an issue from their timetable. Route it to their section adviser and show the student its status and the adviser's response.

## Repository starting points

Read `server/campus-schema.sql` for section defaults, individual enrollment adjustments, teaching assignments, recurring meetings, and dated changes. The `student_offerings` view already combines section and individual enrollments. Preserve existing records and effective timetables when introducing semester dates, adviser assignments, and capacity.

Trace local behavior through `server/timetable.mjs`, `server/timetable-view.mjs`, and `server/admin-dashboard.mjs`. Trace Cloudflare behavior through `cloudflare/campus-worker.mjs`, `cloudflare/admin-accounts.mjs`, and `cloudflare/admin-schedules.mjs`. Keep local SQLite and Cloudflare D1 behavior consistent. Preserve the separate admin access boundary and existing server-side authorization, CSRF protection, and stale-edit checks.

## Acceptance scenarios

- Assign different Math teachers to Sections A and B. A student sees the teacher for the offering they attend. Each teacher can edit their assigned class and see its attendees, including students visiting from another section.
- Starting with Section A defaults, switch one student to Section B Math for two weeks. Verify the preview, both rosters, notifications, and the student's schedule before, during, and after the transfer. The student's other subjects and classmates remain on their original schedules. Exercise individual changes for both regular and irregular students.
- Move one Section B Math meeting online. Every student scheduled to attend on that date sees the update, including the visiting student. Students attending Section A Math see their own meeting details.
- Exercise overlapping student, teacher, and room bookings. Verify that each preview identifies the conflict. Have two advisers attempt to claim the last seat and verify that only one switch succeeds and both students' timetables and rosters remain consistent.
- Verify staff permissions on direct write requests. Subject teachers can edit assigned classes, advisers can change enrollment for their own advisees, and students can submit issues while their schedules remain read-only.
- Prepare and publish a future semester, record a closure, and schedule a makeup class. Verify the student sees the correct published timetable for each affected week.
- Submit a missing-class report as a student, respond as the adviser, and verify the student can track the outcome. Verify that affected users receive schedule updates and staff can trace an edit to its author.
