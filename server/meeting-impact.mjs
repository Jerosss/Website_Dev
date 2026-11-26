import { roomInput } from "./room-guide.mjs";
﻿import { campusToday, changeValues, esc, fail, intField, requireMeetingDate } from "./timetable-view.mjs";

// A recurring booking changes only at a term/enrollment boundary or an exceptional
// meeting. Check the matching weekday on and immediately after each such boundary.
export function meetingImpact(plan) {
    const {offeringId, date, start, end, building, room, meetingId = 0,
        originalDate = date, cancelled = false, weekday = 0, teacherId = null} = plan;
    const withinTerm = date => `(t.semester_id IS NULL AND NOT EXISTS(
        SELECT 1 FROM semesters s WHERE s.status='published' AND ${date} BETWEEN s.start_date AND s.end_date)
        OR ${date} BETWEEN t.start_date AND t.end_date)`;
    const sql = `WITH
    p(offering,dt,starts,ends,building,room,id,original,cancelled,day,teacher) AS
      (VALUES(?,?,?,?,?,?,?,?,?,?,?)),
    target AS (SELECT o.semester_id,s.start_date,s.end_date,s.status FROM offerings o JOIN p ON p.offering=o.id
        LEFT JOIN semesters s ON s.id=o.semester_id),
    boundaries(dt) AS (
        SELECT dt FROM p UNION SELECT start_date FROM semesters UNION SELECT date(end_date,'+1 day') FROM semesters
        UNION SELECT effective_from FROM meeting_periods
        UNION SELECT start_date FROM enrollment_switches UNION SELECT date(end_date,'+1 day') FROM enrollment_switches
        UNION SELECT original_date FROM meeting_changes UNION SELECT date(original_date,'+1 day') FROM meeting_changes
        UNION SELECT new_date FROM meeting_changes UNION SELECT date(new_date,'+1 day') FROM meeting_changes
        UNION SELECT date FROM makeup_meetings UNION SELECT date(date,'+1 day') FROM makeup_meetings
        UNION SELECT date FROM school_closures UNION SELECT date(date,'+1 day') FROM school_closures),
    dates(date) AS (SELECT dt FROM p WHERE day=0 UNION
        SELECT date(b.dt,'weekday '||(p.day%7)) FROM boundaries b,p WHERE p.day>0 AND b.dt>=p.dt),
    eligible AS (SELECT d.date FROM dates d,target t WHERE ${withinTerm("d.date")}),
    slots(offering_id,meeting_id,original,date,start_time,end_time,building,room) AS (
        SELECT m.offering_id,m.id,d.date,d.date,m.start_time,m.end_time,
          CASE WHEN c.status IS NOT 'online' THEN m.building END, CASE WHEN c.status IS NOT 'online' THEN m.room END
        FROM eligible d JOIN meeting_periods m ON (m.weekday%7)=CAST(strftime('%w',d.date) AS INTEGER)
          AND m.effective_from<=d.date AND (m.effective_until IS NULL OR d.date<m.effective_until)
        LEFT JOIN meeting_changes c ON c.meeting_id=m.id AND c.original_date=d.date
        WHERE coalesce(c.status,'normal') IN ('normal','online')
        UNION ALL SELECT m.offering_id,m.id,c.original_date,d.date,c.start_time,c.end_time,c.building,c.room FROM eligible d
        JOIN meeting_changes c ON c.new_date=d.date JOIN meetings m ON m.id=c.meeting_id WHERE c.status='moved'
        UNION ALL SELECT m.offering_id,0,NULL,d.date,m.start_time,m.end_time,m.building,m.room FROM eligible d
        JOIN makeup_meetings m ON m.date=d.date),
    overlap AS (SELECT x.*,o.name FROM slots x JOIN offerings o ON o.id=x.offering_id,p,target t
        WHERE o.semester_id IS t.semester_id AND NOT p.cancelled AND x.start_time<p.ends AND x.end_time>p.starts
        AND NOT (x.meeting_id=p.id AND p.id<>0 AND (p.day<>0 OR x.original=p.original))
        AND NOT EXISTS(SELECT 1 FROM school_closures WHERE date=x.date)
        AND NOT EXISTS(SELECT 1 FROM meeting_changes c WHERE p.day<>0 AND c.meeting_id=p.id AND c.original_date=x.date AND c.status IN ('moved','cancelled'))),
    audience_dates(date) AS (SELECT date FROM eligible UNION SELECT p.original FROM p WHERE day=0 UNION
        SELECT c.new_date FROM meeting_changes c,p WHERE p.day=0 AND c.meeting_id=p.id AND c.original_date=p.original AND c.status='moved'),
    requested_rosters(date,offering) AS (
        SELECT d.date,p.offering FROM audience_dates d,p
        UNION SELECT date,offering_id FROM overlap),
    visible_rosters AS (
        SELECT r.* FROM requested_rosters r,target t
        WHERE (t.semester_id IS NULL OR t.status='published') AND ${withinTerm("r.date")}),
    -- All overlapping offerings belong to the target's term. Build each needed roster once.
    -- A switch adds its destination independently of the student's base enrollment.
    membership(date,offering,student_id) AS (
        SELECT r.date,r.offering,e.student_id FROM visible_rosters r JOIN student_offerings e ON e.offering_id=r.offering
        WHERE NOT EXISTS(SELECT 1 FROM enrollment_switches s WHERE s.student_id=e.student_id
            AND s.from_offering_id=r.offering AND r.date BETWEEN s.start_date AND s.end_date)
        UNION SELECT r.date,r.offering,s.student_id FROM visible_rosters r JOIN enrollment_switches s
            ON s.to_offering_id=r.offering AND r.date BETWEEN s.start_date AND s.end_date),
    attendance AS MATERIALIZED (
        SELECT m.date,m.offering,m.student_id,a.login FROM membership m JOIN accounts a ON a.id=m.student_id
        WHERE a.role='student' AND a.archived=0),
    audience AS (SELECT DISTINCT e.student_id AS id,e.login FROM attendance e,p WHERE e.offering=p.offering),
    conflicts(kind,name,date,start_time,end_time,student_id) AS (
        SELECT 'room',d.name,d.date,d.start_time,d.end_time,NULL FROM overlap d,p WHERE
            trim(d.building)=trim(p.building) COLLATE NOCASE AND trim(d.room)=trim(p.room) COLLATE NOCASE
        UNION SELECT 'teacher',d.name,d.date,d.start_time,d.end_time,NULL FROM overlap d,p WHERE EXISTS
            (SELECT 1 FROM teaching_assignments a WHERE a.offering_id=d.offering_id AND
            (a.teacher_id=p.teacher OR (p.teacher IS NULL AND a.teacher_id IN (SELECT teacher_id FROM teaching_assignments WHERE offering_id=p.offering))))
        UNION SELECT 'student',d.name,d.date,d.start_time,d.end_time,NULL FROM overlap d,p WHERE EXISTS
            (SELECT 1 FROM attendance e JOIN attendance other ON other.student_id=e.student_id AND other.date=e.date
             WHERE e.date=d.date AND e.offering=p.offering AND other.offering=d.offering_id))
    SELECT * FROM conflicts
    ${plan.moved ? `UNION ALL SELECT 'unavailable','The school is closed',p.dt,NULL,NULL,NULL
        FROM p WHERE EXISTS (SELECT 1 FROM school_closures WHERE date=p.dt)
        UNION ALL SELECT 'unavailable','The destination falls outside this offering’s semester',p.dt,NULL,NULL,NULL
        FROM p WHERE NOT EXISTS (SELECT 1 FROM eligible WHERE date=p.dt)
        UNION ALL SELECT 'unavailable','The original date falls outside this offering’s semester',p.original,NULL,NULL,NULL
        FROM p WHERE NOT EXISTS (SELECT 1 FROM target t WHERE ${withinTerm("p.original")})` : ""}
    UNION ALL SELECT 'affected',login,NULL,NULL,NULL,id FROM audience`;
    return {sql,args:[offeringId,date,start,end,building,room,meetingId,originalDate,+cancelled,weekday,teacherId]};
}

export function datedPlan(fields, meeting) {
    const date = fields.get("original_date");
    requireMeetingDate(meeting,date);
    const value = changeValues(fields,meeting,date);
    const sameLocation = value.building === meeting.building && value.room === meeting.room;
    const defaultRoom = sameLocation && !fields.has("room_id") ? meeting.room_id : null;
    value.roomId = value.status === "moved" ? fields.get("room_id") || defaultRoom || null : null;
    const plan = {offeringId:meeting.offering_id, meetingId:meeting.id, originalDate:date,
        date:value.newDate ?? date, start:value.start ?? meeting.start_time, end:value.end ?? meeting.end_time,
        building:value.status==="online" ? null : value.building ?? meeting.building,
        room:value.status==="online" ? null : value.room ?? meeting.room, cancelled:value.status==="cancelled",
        moved:value.status==="moved"};
    const status = {normal:"regular meeting restored",moved:"rescheduled",online:"online",cancelled:"cancelled"}[value.status];
    const details = plan.cancelled ? "" : ` · ${plan.start}–${plan.end}`+(plan.room ? ` · ${plan.building}, ${plan.room}` : "");
    plan.message = `${meeting.name} · ${date}: ${status}`+(plan.date!==date ? ` to ${plan.date}` : "")+details+(value.note ? " · "+value.note : "");
    return {value,plan};
}

export function recurringPlan(fields, offering, meetingId, today = campusToday()) {
    const day = intField(fields.get("weekday"),1,"Choose a valid weekday.");
    const start = fields.get("start_time"), end = fields.get("end_time");
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (day>7 || !time.test(start) || !time.test(end) || start>=end) fail(400,"Choose a weekday and an end time after the start time.");
    const location = key => {
        const value = fields.get(key)?.trim();
        if (!value || value.length>200 || /[\x00-\x1f\x7f]/.test(value)) fail(400,"Enter a valid "+key+".");
        return value;
    };
    const building = location("building"), room = location("room");
    const date = offering.start_date && offering.start_date>today ? offering.start_date : today;
    const dayName = ["","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][day];
    return {roomId:fields.get("room_id") || null,offeringId:offering.id,meetingId,weekday:day,date,start,end,building,room,
        message:`${offering.name} · weekly on ${dayName} · ${start}–${end} · ${building}, ${room}`};
}

export function conflictText(rows) {
    return rows.filter(r=>r.kind!=="affected").map(r=>r.kind==="unavailable"
        ? `${r.name} on ${r.date}.`
        : `${r.kind} conflict with ${r.name} on ${r.date} at ${r.start_time}–${r.end_time}`).join(". ");
}

export function previewMeeting(plan,rows,fields,path,offeringLabel = "") {
    const conflicts = conflictText(rows);
    const students = rows.filter(r=>r.kind==="affected").map(r=>esc(r.name));
    const hidden = Array.from(fields).filter(([key])=>key!=="preview").map(([key,value])=>
        `<input type="hidden" name="${esc(key)}" value="${esc(value)}">`).join("");
    return `<section class="panel"><h2>Review meeting change</h2>${offeringLabel ? "<p>"+esc(offeringLabel)+"</p>" : ""}<p>${esc(plan.message)}</p>
        <p>${plan.weekday ? "Recurring weekly" : "One occurrence"} · Effective ${esc(plan.date)}</p>
        ${fields.get("guide_preview") && (plan.weekday || plan.moved) ? "<p>"+esc(fields.get("guide_preview"))+"</p>" : ""}
        <p>Affected students (${students.length}): ${students.join(", ") || "None"}</p>
        ${conflicts ? '<p role="alert">'+esc(conflicts)+'</p>' : '<form method="post" action="'+esc(path)+'">'+hidden+'<button>Publish change</button></form>'}</section>`;
}

export function impactWrites(plan,actor,rows) {
    const ids = rows.filter(r=>r.kind==="affected").map(r=>r.student_id);
    return [
        {sql:"INSERT INTO schedule_history(actor,offering_id,message) VALUES(?,?,?)",args:[String(actor),plan.offeringId,plan.message]},
        {sql:"INSERT INTO schedule_notifications(account_id,message) SELECT value,? FROM json_each(?)",args:[plan.message,JSON.stringify(ids)]}
    ];
}

export function recurringFields(offerings,meetings,csrf,postPath) {
    const field = (key,value,type,label) => `<label>${label}<input required type="${type}" name="${key}" value="${esc(value)}"></label>`;
    return '<section class="panel"><h2>Recurring meetings</h2>'+offerings.map(o => {
        return '<details><summary>'+esc(o.name)+'</summary>'+[...meetings.filter(m=>m.offering_id===o.id),null].map(m=>
            `<form method="post" action="${esc(postPath)}"><input type="hidden" name="csrf" value="${esc(csrf)}">
            <input type="hidden" name="scope" value="recurring"><input type="hidden" name="offering_id" value="${o.id}">
            ${m ? `<input type="hidden" name="meeting_id" value="${m.id}"><input type="hidden" name="version" value="${m.version}">` : ""}
            <h3>${m ? "Edit weekly meeting" : "Add weekly meeting"}</h3><label>Weekday<select name="weekday">
            ${["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].map((d,i)=>`<option value="${i+1}"${m?.weekday===i+1 ? " selected" : ""}>${d}</option>`).join("")}</select></label>
            ${field("start_time",m?.start_time,"time","Starts")}${field("end_time",m?.end_time,"time","Ends")}
            ${field("building",m?.building,"text","Building")}${roomInput("Room",m?.room,m?.room_id)}
            <button name="preview" value="1">Preview weekly change</button></form>`).join("")+'</details>';
    }).join("")+'</section>';
}

export const offeringDetails = "SELECT o.*,s.start_date,s.end_date,s.status FROM offerings o LEFT JOIN semesters s ON s.id=o.semester_id WHERE o.id=?";
