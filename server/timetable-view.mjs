import { roomInput, roomGuide } from "./room-guide.mjs";
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const htmlEntities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => htmlEntities[char]);
}
function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}
function campusToday(now = new Date()) {
    return new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now);
}
function calendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) fail(400, "Choose a valid calendar date.");
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail(400, "Choose a valid calendar date.");
    return date;
}
function weekday(value) {
    return calendarDate(value).getUTCDay() || 7;
}
function shiftDate(value, offset) {
    const date = calendarDate(value);
    date.setUTCDate(date.getUTCDate() + offset);
    const shifted = date.toISOString().split("T")[0];
    return /^\d{4}-/.test(shifted) && !shifted.startsWith("0000") ? shifted : null;
}
function mondayOf(value) {
    const monday = shiftDate(value, 1 - weekday(value));
    if (!monday || !shiftDate(monday, 6)) fail(400, "Choose a date within a complete calendar week.");
    return monday;
}
function clock(value) {
    const [hours, minutes] = value.split(":");
    return `${Number(hours) % 12 || 12}:${minutes} ${Number(hours) < 12 ? "AM" : "PM"}`;
}
function times(start, end) {
    return esc(`${clock(start)}–${clock(end)}`);
}
function safeLink(value) {
    if (!value || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return "";
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : "";
    } catch {
        return "";
    }
}
function layout(template, { title, content, csrf = "", admin = false, schedule = false, student = schedule,
    currentPath = admin ? "/editor" : student ? "/schedule.html" : "/login.html" }) {
    const home = admin ? "/" : "/home.html";
    const links = admin
        ? [["/","Administration"],["/admin/rooms","Campus rooms"],["/admin/semester-settings","Semester timetables"],["/editor","Meeting editor"]]
        : [
            ...(student ? [["/schedule.html","Schedule"]] : [["/login.html","My classes"],["/portal/enrollment","Rosters"],["/makeups","Makeup sessions"]]),
            ["/portal/support","Updates and reports"],["/home.html","Home"],["/about.html","About"],["/contact.html","Contact"]
        ];
    const navigation = links.map(([href,label]) =>
        `<a href="${href}"${href===currentPath ? ' aria-current="page"' : ""}>${label}</a>`).join(" ");
    const fields = { title: esc(title), content, csrf: esc(csrf), home, navigation,
        script: schedule ? '<script src="/js/schedule.js" defer></script><script src="/js/entrance-map.js" defer></script>' : "" };
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => fields[key]);
}
export function scheduledOn(meeting, date) {
    return (!meeting.effective_from || meeting.effective_from<=date) && (!meeting.effective_until || date<meeting.effective_until);
}
function combineWeek(meetings, changes, monday, sunday) {
    const byOccurrence = new Map(changes.map(change => [`${change.meeting_id}/${change.original_date}`, change]));
    const rows = [];
    for (const meeting of meetings) {
        const date = shiftDate(monday, meeting.weekday - 1);
        if (!scheduledOn(meeting,date)) continue;
        const change = byOccurrence.get(`${meeting.meeting_id}/${date}`);
        const row = { ...meeting, date, original_date: date, kind: "regular" };
        if (change?.status === "moved") {
            if (change.new_date !== date) rows.push({ ...row, kind: "moved-from", new_date: change.new_date });
        } else {
            if (change && change.status !== "normal") {
                row.kind = change.status;
                row.note = change.note;
                if (change.status === "online") {
                    row.link = safeLink(change.link);
                    row.room = row.building = "";
                }
            }
            rows.push(row);
        }
    }
    for (const change of changes) {
        if (change.status !== "moved" || change.new_date < monday || change.new_date > sunday) continue;
        const meeting = meetings.find(m=>m.meeting_id===change.meeting_id && scheduledOn(m,change.original_date));
        if (!meeting) continue;
        rows.push({ ...meeting, kind: "moved-to", date: change.new_date, original_date: change.original_date,
            original_start: meeting.start_time, original_end: meeting.end_time,
            start_time: change.start_time, end_time: change.end_time, building: change.building, room: change.room, note: change.note });
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
        || a.name.localeCompare(b.name) || a.meeting_id - b.meeting_id || a.original_date.localeCompare(b.original_date));
}
function meetingRow(row) {
    const day = days[weekday(row.date) - 1];
    const labels = { makeup: "Makeup session", regular: "", cancelled: "Cancelled", online: "Online", "moved-to": "Rescheduled", "moved-from": "Rescheduled" };
    let detail = "";
    if (row.kind === "moved-to") detail = `Originally ${esc(row.original_date)}, ${times(row.original_start, row.original_end)}`;
    if (row.kind === "moved-from") detail = `Moved to ${esc(row.new_date)}`;
    const label = labels[row.kind];
    const location = row.kind === "online"
        ? (safeLink(row.link) ? `<a class="text-link" href="${esc(row.link)}" rel="noreferrer">Join online</a>` : "Online meeting")
        : `${esc(row.building)}<strong>${esc(row.room)}</strong>`;
    return `<li class="meeting" data-day="${day}">
        <span class="weekday">${day}<time datetime="${esc(row.date)}">${esc(row.date)}</time></span>
        <div><h3>${esc(row.name)}</h3>${row.teachers ? `<small>${esc(row.teachers)}</small>` : ""}${label ? `<span class="change-label">${label}</span>` : ""}</div>
        <span class="class-time">${times(row.start_time, row.end_time)}</span>
        <div class="location">${location}${row.directions && ["regular","moved-to","makeup"].includes(row.kind) ? '<details class="find-room"><summary>Find room</summary>'+roomGuide(row)+'</details>' : ""}</div>
        ${detail || row.note ? `<div class="meeting-detail">${detail}${detail && row.note ? "<br>" : ""}${esc(row.note)}</div>` : ""}
    </li>`;
}
function schedulePage(template, monday, rows, csrf) {
    const navLink = (date, label) => date && shiftDate(date, 6) ? `<a class="text-link" href="/schedule.html?week=${date}">${label}</a>` : "";
    const content = `<p class="lead">Your classes for the week of <time datetime="${monday}">${monday}</time>.</p>
        <section class="timetable" aria-labelledby="week-title">
          <div class="week-header"><h2 id="week-title">Weekly timetable</h2>
            <div id="day-filter" hidden><label for="day">Show day</label><select id="day" aria-controls="meetings">
              <option value="">All days</option>${days.map(day => `<option>${day}</option>`).join("")}</select></div></div>
          <div class="week-controls"><div class="week-links">
            ${navLink(shiftDate(monday, -7), "Previous week")}<a class="text-link" href="/schedule.html">This week</a>${navLink(shiftDate(monday, 7), "Next week")}</div>
            <form class="date-picker" action="/schedule.html" method="get"><label for="week">Week containing</label>
            <input id="week" type="date" name="week" value="${monday}" required><button class="button">View week</button></form></div>
          <p class="schedule-status" role="status" id="schedule-status"></p>
          ${rows.length ? '<div class="column-headings" aria-hidden="true"><span>Day</span><span>Class</span><span>Time</span><span>Location</span></div>' : "<p>No classes scheduled this week.</p>"}
          <ul id="meetings" class="meetings">${rows.map(meetingRow).join("")}</ul>
        </section>`;
    return layout(template, { title: "Class schedule", content, csrf, schedule: true });
}

function intField(value, minimum, message) {
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) fail(400, message);
    return Number(value);
}
function requireMeetingDate(meeting, date) {
    if (weekday(date) !== meeting.weekday) fail(400, `Choose a ${days[meeting.weekday - 1]} for this meeting.`);
}
function listClasses(offerings, meetings, path) {
    const byOffering = new Map(offerings.map(o => [o.id, []]));
    for (const meeting of meetings) byOffering.get(meeting.offering_id).push(meeting);
    if (!offerings.length) return "<p>No classes assigned.</p>";
    return `<ul class="class-list">${offerings.map(offering => {
        const slots = byOffering.get(offering.id);
        return `<li><h3>${esc(offering.name)}</h3>${offering.teachers ? `<p>Teacher · ${esc(offering.teachers)}</p>` : ""}
            ${slots.length ? `<ul>${slots.map(m => `<li><a class="text-link" href="${path}?meeting_id=${m.id}#meeting-editor">
                ${days[m.weekday - 1]}, ${times(m.start_time, m.end_time)} · ${esc(m.building)}, ${esc(m.room)}</a></li>`).join("")}</ul>` : "<p>No recurring meetings.</p>"}</li>`;
    }).join("")}</ul>`;
}
const statuses = { normal: "Regular meeting (restore)", cancelled: "Cancelled", online: "Online", moved: "Rescheduled" };
function editForm(meeting, date, current, csrf, path, postPath = "/changes", hiddenFields = "", chooseChange = false) {
    const live = current || { status: "normal", version: 0 };
    const label = days[meeting.weekday - 1];
    const field = (name, caption, type, value, extra = "") =>
        `<label>${caption}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
    return `<section id="meeting-editor" class="panel"><h2>${esc(meeting.name)}</h2>
        <p>${label}, ${times(meeting.start_time, meeting.end_time)} · ${esc(meeting.building)}, ${esc(meeting.room)}</p>
        <form method="get" action="${path}#meeting-editor" class="date-picker">
          <input type="hidden" name="meeting_id" value="${meeting.id}">
          ${field("original_date", `Original meeting date (${label})`, "date", date, 'step="7" required')}
          <button class="button">Open date</button>
        </form>
        <form method="post" action="${esc(postPath)}" class="change-form">${hiddenFields}
          <input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="meeting_id" value="${meeting.id}">
          <input type="hidden" name="original_date" value="${date}"><input type="hidden" name="version" value="${live.version}">
          ${chooseChange ? `<p>Current status for ${date}: <strong>${live.status === "normal" ? "Regular meeting" : statuses[live.status]}</strong></p>` : ""}
          <label>Meeting on ${date}<select name="status" required>${chooseChange ? '<option value="" selected disabled>Choose a change</option>' : ""}${Object.entries(statuses).map(([value, caption]) =>
                `<option value="${value}"${!chooseChange && live.status === value ? " selected" : ""}>${caption}</option>`).join("")}</select></label>
          ${chooseChange ? "<p>Choose Rescheduled to change the date, time, building, or room.</p>" : ""}
          <fieldset><legend>Online meeting</legend>${field("link", "Meeting link (HTTPS, optional)", "url", live.link, 'maxlength="2048"')}</fieldset>
          <fieldset><legend>Rescheduled meeting</legend>
            ${field("new_date", "New date", "date", live.new_date ?? date)}
            <div class="form-pair">${field("start_time", "Starts", "time", live.start_time ?? meeting.start_time)}${field("end_time", "Ends", "time", live.end_time ?? meeting.end_time)}</div>
            ${field("building", "Building", "text", live.building ?? meeting.building, 'maxlength="200"')}
            ${roomInput("Room",live.room ?? meeting.room,live.status==="moved" ? live.room_id : meeting.room_id,false)}</fieldset>
          <label>Instructions for students (optional)<textarea name="note" rows="3" maxlength="2000">${esc(live.note)}</textarea></label>
          <p class="field-help">Students can read these instructions. Keep personal leave details private.</p>
          <button class="button" type="submit" name="preview" value="1">Preview change</button>
        </form></section>`;
}
function boundedText(form, key, max) {
    const value = (form.get(key) ?? "").trim();
    if (value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(400, "A meeting field is too long or contains an unsupported character.");
    return value;
}
function changeValues(form, meeting, date) {
    const status = form.get("status");
    if (!Object.hasOwn(statuses, status)) fail(400, "Choose a meeting status.");
    const result = { status, newDate: null, start: null, end: null, building: null, room: null, link: null, note: null };
    if (status !== "normal") result.note = boundedText(form, "note", 2000) || null;
    if (status === "online") {
        const link = boundedText(form, "link", 2048);
        if (link && !safeLink(link)) fail(400, "Use a valid HTTPS meeting link.");
        result.link = safeLink(link) || null;
    }
    if (status === "moved") {
        result.newDate = form.get("new_date") || date;
        calendarDate(result.newDate);
        result.start = form.get("start_time") || meeting.start_time;
        result.end = form.get("end_time") || meeting.end_time;
        const timeFormat = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
        if (!timeFormat.test(result.start) || !timeFormat.test(result.end) || result.start >= result.end) fail(400, "Choose a valid start and a later end time.");
        result.building = boundedText(form, "building", 200) || meeting.building;
        result.room = boundedText(form, "room", 200) || meeting.room;
    }
    return result;
}

export { campusToday, shiftDate, weekday, mondayOf, combineWeek, schedulePage, layout, intField, requireMeetingDate, listClasses, editForm, changeValues, esc, fail };
