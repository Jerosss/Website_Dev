import { applyRoom } from "../server/room-guide.mjs";
﻿import { datedPlan, recurringPlan, meetingImpact, previewMeeting, impactWrites, conflictText, offeringDetails } from "../server/meeting-impact.mjs";
import { intField, fail } from "../server/timetable-view.mjs";
import { historicalPeriod, meetingOnDate } from "../server/meeting-period.mjs";
import { guardAdminWrite } from "./admin-access.mjs";
import { offeringCatalog, describeOffering } from "../server/offering-catalog.mjs";

function assertState(db, condition, args = []) {
    // On failure SQLite aborts the entire D1 batch. No receipts can outlive a failed edit.
    return db.prepare(`SELECT CASE WHEN (${condition}) THEN 1 ELSE abs(-9223372036854775808) END`).bind(...args);
}

export async function editMeeting(db,actor,fields,path,{recurring = false, admin = false} = {}) {
    const actorId = admin ? actor.accountId : actor.id;
    const revision = (await db.prepare("SELECT version FROM scheduling_revision WHERE id=1").first()).version;
    const meetingId = fields.has("meeting_id") ? intField(fields.get("meeting_id"),1,"Choose a meeting.") : 0;
    const meeting = meetingId && await db.prepare("SELECT m.*,o.name FROM meetings m JOIN offerings o ON o.id=m.offering_id WHERE m.id=?").bind(meetingId).first();
    if (meetingId && !meeting) fail(404,"Meeting unavailable.");
    const offeringId = recurring ? intField(fields.get("offering_id"),1,"Choose an offering.") : meeting?.offering_id;
    if (!offeringId || (meeting && meeting.offering_id!==offeringId)) fail(404,"Meeting unavailable.");
    const authorized = "EXISTS(SELECT 1 FROM teaching_assignments t JOIN accounts a ON a.id=t.teacher_id WHERE a.role='teacher' AND a.archived=0 AND a.id=? AND t.offering_id=?)";
    if (!admin && !(await db.prepare("SELECT "+authorized+" allowed").bind(actorId,offeringId).first()).allowed) fail(403,"Teaching assignment required.");
    applyRoom(fields,fields.get("room_id") && await db.prepare("SELECT * FROM room_directory WHERE id=?").bind(fields.get("room_id")).first());
    let plan,mutation;
    if (recurring) {
        const offering = await db.prepare(offeringDetails).bind(offeringId).first();
        if (!offering) fail(404,"Offering unavailable.");
        plan = recurringPlan(fields,offering,meetingId);
        const values = [plan.weekday,plan.start,plan.end,plan.building,plan.room,plan.roomId,plan.date];
        if (meeting) {
            if (meeting.version!==intField(fields.get("version"),1,"Reopen the meeting.")) fail(409,"The recurring meeting changed. Reopen the editor.");
            if (meeting.weekday!==plan.weekday && await db.prepare("SELECT 1 FROM meeting_changes WHERE meeting_id=? AND status<>'normal' LIMIT 1").bind(meetingId).first())
                fail(409,"Restore active dated changes before switching its weekday.");
            mutation = db.prepare("UPDATE meetings SET weekday=?,start_time=?,end_time=?,building=?,room=?,room_id=?,effective_from=?,version=version+1 WHERE id=? AND version=?")
                .bind(...values,meetingId,meeting.version);
        } else mutation = db.prepare("INSERT INTO meetings(weekday,start_time,end_time,building,room,room_id,effective_from,offering_id) VALUES(?,?,?,?,?,?,?,?)").bind(...values,offeringId);
    } else {
        if (meeting.version!==intField(fields.get("recurring_version"),1,"Reopen the meeting.")) fail(409,"The recurring meeting changed. Reopen the editor.");
        const original = fields.get("original_date");
        const slot = meetingOnDate(meeting,original,await db.prepare(historicalPeriod).bind(meeting.id,original).first());
        const proposal = datedPlan(fields,slot);
        plan = proposal.plan;
        const v = proposal.value;
        const version = intField(fields.get("version"),0,"Reopen the meeting.");
        const current = await db.prepare("SELECT version FROM meeting_changes WHERE meeting_id=? AND original_date=?").bind(meetingId,plan.originalDate).first();
        if ((current?.version ?? 0)!==version) fail(409,"This meeting changed. Reopen the editor.");
        mutation = db.prepare(`INSERT INTO meeting_changes(meeting_id,original_date,status,new_date,start_time,end_time,building,room,room_id,link,note,version,updated_by)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(meeting_id,original_date) DO UPDATE SET status=excluded.status,new_date=excluded.new_date,
            start_time=excluded.start_time,end_time=excluded.end_time,building=excluded.building,room=excluded.room,room_id=excluded.room_id,link=excluded.link,
            note=excluded.note,version=excluded.version,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
            .bind(meetingId,plan.originalDate,v.status,v.newDate,v.start,v.end,v.building,v.room, v.roomId,v.link,v.note,version+1,actorId);
    }
    const impact = meetingImpact(plan);
    const {results} = await db.prepare(impact.sql).bind(...impact.args).all();
    if (fields.get("preview")==="1") {
        if (!admin) return previewMeeting(plan,results,fields,path);
        const offering = await db.prepare(offeringCatalog+" WHERE o.id=?").bind(offeringId).first();
        if (!offering) fail(404,"Offering unavailable.");
        return previewMeeting(plan,results,fields,path,describeOffering(offering));
    }
    const conflicts = conflictText(results);
    if (conflicts) fail(409,conflicts);
    const receipts = impactWrites(plan,actor.email ?? actor.login ?? actorId,results);
    try {
        await db.batch([admin ? guardAdminWrite(db,actor) : assertState(db,authorized,[actorId,offeringId]),
            assertState(db,"(SELECT version FROM scheduling_revision WHERE id=1)=?",[revision]),
            mutation,assertState(db,"changes()=1"),...receipts.map(({sql,args})=>db.prepare(sql).bind(...args))]);
    } catch (error) {
        const message = String(error.cause?.message || error.message);
        if (message.includes("admin_write_authorized")) fail(403,"Administrator access required.");
        if (message.includes("integer overflow")) fail(409,"Schedule or staff assignments changed. Reopen the editor.");
        throw error;
    }
}
