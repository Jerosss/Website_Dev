import { applyRoom, pickerAssets, directoryQuery } from "./room-guide.mjs";
import { datedPlan, recurringFields } from "./meeting-impact.mjs";
import { localImpact, localReceipts, saveLocalRecurring } from "./local-meeting-edits.mjs";
import { readFileSync } from "node:fs";
import { historicalPeriod, nextMeetingDate, meetingOnDate } from "./meeting-period.mjs";

import { studentWeekQuery } from "./student-week.mjs";
const template = readFileSync(new URL("./views/schedule.html", import.meta.url), "utf8");
import { campusToday, shiftDate, weekday, mondayOf, combineWeek, schedulePage, layout, intField, listClasses, editForm, esc, fail } from "./timetable-view.mjs";
function requireRole(db, account, roles) {
    const active = db.prepare("SELECT role FROM accounts WHERE id=? AND archived=0").get(account.id);
    if (!active || active.role !== account.role || !roles.includes(active.role)) fail(403, "You do not have access to this page.");
}
function weeklyRows(db, offeringIds, week) {
    const monday = mondayOf(week);
    const sunday = shiftDate(monday, 6);
    const ids = JSON.stringify(offeringIds);
    const meetings = db.prepare(`SELECT m.id AS meeting_id,m.offering_id,o.name,m.weekday,m.start_time,m.end_time,m.building,m.room,m.effective_from,m.effective_until
        FROM meeting_periods m JOIN offerings o ON o.id=m.offering_id
        WHERE m.offering_id IN (SELECT value FROM json_each(?))`).all(ids);
    const changes = db.prepare(`SELECT c.* FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id
        WHERE m.offering_id IN (SELECT value FROM json_each(?))
        AND (c.original_date BETWEEN ? AND ? OR (c.status='moved' AND c.new_date BETWEEN ? AND ?))`)
        .all(ids, monday, sunday, monday, sunday);
    return combineWeek(meetings, changes, monday, sunday);
}
function renderSchedule(db, account, query, csrf = "") {
    requireRole(db, account, ["student"]);
    const monday = mondayOf(query.get("week") ?? campusToday());
    const {sql,args} = studentWeekQuery(account.id,monday);
    const rows = db.prepare(sql).all(...args);
    return schedulePage(template, monday, rows, csrf);
}
function visibleOfferings(db, account) {
    if (account.role === "admin") return db.prepare(`SELECT o.id,o.name,
        (SELECT group_concat(a.login, ', ') FROM teaching_assignments ta JOIN accounts a ON a.id=ta.teacher_id
        WHERE ta.offering_id=o.id) AS teachers FROM offerings o ORDER BY o.name,o.id`).all();
    return db.prepare(`SELECT o.id,o.name FROM offerings o JOIN teaching_assignments ta ON ta.offering_id=o.id
        WHERE ta.teacher_id=? ORDER BY o.name,o.id`).all(account.id);
}
function findMeeting(db, account, value) {
    const id = intField(value, 1, "Choose a meeting.");
    const meeting = db.prepare(`SELECT m.*,o.name FROM meetings m JOIN offerings o ON o.id=m.offering_id WHERE m.id=?
        AND (?='admin' OR EXISTS(SELECT 1 FROM teaching_assignments ta WHERE ta.teacher_id=? AND ta.offering_id=m.offering_id))`)
        .get(id, account.role, account.id);
    if (!meeting) fail(404, "This meeting is unavailable.");
    return meeting;
}
function classList(db, account, path, csrf) {
    const offerings = visibleOfferings(db, account);
    const meetings = db.prepare(`SELECT * FROM meetings WHERE offering_id IN (SELECT value FROM json_each(?))
        ORDER BY weekday,start_time,id`).all(JSON.stringify(offerings.map(o => o.id)));
    return listClasses(offerings, meetings, path) + (account.role==="teacher" ? recurringFields(offerings,meetings,csrf,"/changes") : "");
}
function renderEditor(db, account, query, csrf, { admin = false, message = "" } = {}) {
    requireRole(db, account, [admin ? "admin" : "teacher"]);
    const path = admin ? "/editor" : "/login.html";
    let editor = "";
    if (query.has("meeting_id")) {
        const currentSlot = findMeeting(db, account, query.get("meeting_id"));
        const date = query.get("original_date") ?? nextMeetingDate(currentSlot);
        const meeting = meetingOnDate(currentSlot,date,db.prepare(historicalPeriod).get(currentSlot.id,date));
        const current = db.prepare("SELECT * FROM meeting_changes WHERE meeting_id=? AND original_date=?").get(meeting.id, date);
        editor = editForm(meeting, date, current, csrf, path, "/changes",
            `<input type="hidden" name="recurring_version" value="${meeting.version}">`);
    }
    const notice = message ? `<p role="alert" class="editor-notice">${esc(message)}</p>`
        : query.get("saved") === "1" ? '<p role="status" class="editor-notice">Meeting change published.</p>' : "";
    const content = `<p class="lead">Choose a recurring meeting to update one class date.</p>${notice}
        <div class="editor-columns"><section class="timetable"><h2>Class meetings</h2>${classList(db, account, path, csrf)}</section>${editor}</div>`;
    return layout(template, { title: admin ? "Meeting editor" : "My classes", content:content+pickerAssets(db.prepare(directoryQuery).all()), admin, csrf });
}
function publishChange(db, account, form) {
    db.exec("BEGIN IMMEDIATE");
    try {
        requireRole(db, account, ["teacher", "admin"]);
        if (form.get("scope")==="recurring") {
            const preview = saveLocalRecurring(db,form,account,"/changes");
            db.exec("COMMIT");
            return preview;
        }
        const currentSlot = findMeeting(db, account, form.get("meeting_id"));
        const date = form.get("original_date");
        if (form.get("recurring_version") !== String(currentSlot.version)) {
            const query = new URLSearchParams({ meeting_id: currentSlot.id });
            if (weekday(date) === currentSlot.weekday) query.set("original_date", date);
            throw Object.assign(new Error("The recurring meeting changed. Review the current details before publishing."), { status: 409, query });
        }
        const meeting = meetingOnDate(currentSlot,date,db.prepare(historicalPeriod).get(currentSlot.id,date));
        const submitted = intField(form.get("version"), 0, "Reopen the meeting date to get its current version.");
        const current = db.prepare("SELECT version FROM meeting_changes WHERE meeting_id=? AND original_date=?").get(meeting.id, date);
        if (submitted !== (current?.version ?? 0)) {
            const query = new URLSearchParams({ meeting_id: meeting.id, original_date: date });
            throw Object.assign(new Error("Another editor saved this meeting. Review the current details before publishing again."), { status: 409, query });
        }
        applyRoom(form,form.get("room_id") && db.prepare("SELECT * FROM room_directory WHERE id=?").get(form.get("room_id")));
        const {value,plan} = datedPlan(form,meeting);
        const {preview,rows} = localImpact(db,plan,form,"/changes");
        if (preview) {
            db.exec("COMMIT");
            return preview;
        }
        // Retain the version on restoration so a form opened before the first change stays stale.
        db.prepare(`INSERT INTO meeting_changes(meeting_id,original_date,status,new_date,start_time,end_time,building,room,room_id,link,note,version,updated_by)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(meeting_id,original_date) DO UPDATE SET
            status=excluded.status,new_date=excluded.new_date,start_time=excluded.start_time,end_time=excluded.end_time,
            building=excluded.building,room=excluded.room,room_id=excluded.room_id,link=excluded.link,note=excluded.note,version=excluded.version,
            updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
            .run(meeting.id, date, value.status, value.newDate, value.start, value.end, value.building, value.room, value.roomId, value.link, value.note, submitted + 1, account.id);
        localReceipts(db,plan,account.login ?? account.id,rows);
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

export { campusToday, weeklyRows, renderSchedule, renderEditor, publishChange };
