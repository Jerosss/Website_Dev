import { applyRoom } from "./room-guide.mjs";
﻿import { conflictText, impactWrites, meetingImpact, offeringDetails, previewMeeting, recurringPlan } from "./meeting-impact.mjs";
import { fail } from "./timetable-view.mjs";

export function localImpact(db,plan,fields,path) {
    const query = meetingImpact(plan);
    const rows = db.prepare(query.sql).all(...query.args);
    if (fields.get("preview")==="1") return {preview:previewMeeting(plan,rows,fields,path)};
    const conflicts = conflictText(rows);
    if (conflicts) fail(409,conflicts);
    return {rows};
}

export function localReceipts(db,plan,actor,rows) {
    for (const {sql,args} of impactWrites(plan,actor,rows)) db.prepare(sql).run(...args);
}

export function saveLocalRecurring(db,fields,actor,path,legacy = false) {
    const id = Number(fields.get(legacy ? "id" : "meeting_id"));
    const offeringId = Number(fields.get(legacy ? "offering" : "offering_id"));
    const offering = db.prepare(offeringDetails).get(offeringId);
    if (!offering) fail(404,"Offering unavailable.");
    if (actor?.role==="teacher" && !db.prepare("SELECT 1 FROM teaching_assignments WHERE teacher_id=? AND offering_id=?").get(actor.id,offeringId)) fail(403,"Teaching assignment required.");
    applyRoom(fields,fields.get("room_id") && db.prepare("SELECT * FROM room_directory WHERE id=?").get(fields.get("room_id")));
    const plan = recurringPlan(fields,offering,id);
    if (id) {
        const meeting = db.prepare("SELECT * FROM meetings WHERE id=? AND offering_id=?").get(id,offering.id);
        if (!meeting) fail(404,"Meeting unavailable.");
        if (String(meeting.version)!==fields.get(legacy ? "recurring_version" : "version")) fail(409,"This recurring meeting changed. Reopen the editor.");
        if (plan.weekday!==meeting.weekday) {
            const changed = db.prepare("SELECT original_date FROM meeting_changes WHERE meeting_id=? AND status<>'normal' ORDER BY original_date LIMIT 1").get(id);
            if (changed) fail(409,"Restore the dated change for "+changed.original_date+" before switching its weekday.");
        }
    }
    const {preview,rows} = localImpact(db,plan,fields,path);
    if (preview) return preview;
    const values = [plan.weekday,plan.start,plan.end,plan.building,plan.room,plan.roomId,plan.date];
    if (id) db.prepare("UPDATE meetings SET weekday=?,start_time=?,end_time=?,building=?,room=?,room_id=?,effective_from=?,version=version+1 WHERE id=?").run(...values,id);
    else db.prepare("INSERT INTO meetings(weekday,start_time,end_time,building,room,room_id,effective_from,offering_id) VALUES(?,?,?,?,?,?,?,?)").run(...values,offering.id);
    localReceipts(db,plan,actor?.login ?? actor?.id ?? "Administrator",rows);
}
