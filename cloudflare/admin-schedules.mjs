import { roomInput, pickerAssets, directoryQuery } from "../server/room-guide.mjs";
import { editMeeting } from "./meeting-edits.mjs";
import { editForm, esc, fail, intField, listClasses } from "../server/timetable-view.mjs";
import { historicalPeriod, nextMeetingDate, meetingOnDate } from "../server/meeting-period.mjs";
import { guardAdminWrite } from "./admin-access.mjs";
import { offeringCatalog, describeOffering } from "../server/offering-catalog.mjs";

const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const path = "/schedules";
const hidden = (name,value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const input = (label,name,type,value = "") => `<label>${label}<input required name="${name}" type="${type}" value="${esc(value)}"></label>`;
const option = (value,label,selected) => `<option value="${esc(value)}"${selected ? " selected" : ""}>${esc(label)}</option>`;
function form(actor,action,fields,button) {
    return `<form method="post" action="${path}">${hidden("csrf",actor.csrf)}${hidden("action",action)}${fields}<button>${button}</button></form>`;
}
function removalForm(actor,action,fields,label,impact) {
    return form(actor,action,fields+'<label class="removal-confirm"><input type="checkbox" name="confirm" value="yes" required> '+esc(impact)+'</label>',label);
}
function recurringForm(actor,offering,meeting) {
    const fields = hidden("offering_id",offering.id) + hidden("preview","1") + (meeting ? hidden("meeting_id",meeting.id)+hidden("version",meeting.version) : "") +
        '<label>Weekday<select name="weekday">'+days.map((d,i) => option(i+1,d,i+1===meeting?.weekday)).join("")+'</select></label>'+
        input("Starts","start_time","time",meeting?.start_time)+input("Ends","end_time","time",meeting?.end_time)+
        input("Building","building","text",meeting?.building)+roomInput("Room",meeting?.room,meeting?.room_id);
    const label = meeting ? days[meeting.weekday-1]+" "+meeting.start_time : "Add recurring meeting";
    const remove = meeting ? removalForm(actor,"remove-meeting",hidden("meeting_id",meeting.id)+hidden("version",meeting.version),
        "Remove recurring meeting","Remove this weekly meeting and all its dated changes.") : "";
    return "<details><summary>"+label+"</summary>"+form(actor,"meeting",fields,"Preview recurring meeting")+remove+"</details>";
}

async function sectionEditor(db,actor,sectionId) {
    const section = await db.prepare("SELECT id,name FROM sections WHERE id=? AND archived=0").bind(sectionId).first();
    if (!section) fail(404,"Section unavailable.");
    const {results} = await db.prepare(`SELECT catalog.*,EXISTS (
        SELECT 1 FROM section_offerings assigned WHERE assigned.section_id=? AND assigned.offering_id=catalog.id
    ) AS assigned FROM (${offeringCatalog}) catalog ORDER BY catalog.name,catalog.id`).bind(sectionId).all();
    const sectionField = hidden("section_id",sectionId);
    const controls = ["add","remove"].map(operation => {
        const choices = results.filter(o => Boolean(o.assigned)===(operation==="remove"));
        if (!choices.length) return "";
        return form(actor,"section-offering",sectionField+hidden("operation",operation)+
            '<label>Class offering<select name="offering_id">'+choices.map(o => option(o.id,describeOffering(o))).join("")+'</select></label>',
            operation==="add" ? "Add to section" : "Remove from section");
    }).join("");
    const remove = removalForm(actor,"remove-section",sectionField,"Archive section",
        "Move all enrolled students before archiving this section. Restore it from Accounts.");
    return '<p><a href="/schedules#sections">Back to sections</a></p><section class="panel"><h2>'+esc(section.name)+'</h2>'+controls+remove+'</section>';
}

export async function schedulesPage(db,actor,query = new URLSearchParams()) {
    const picker = pickerAssets((await db.prepare(directoryQuery).all()).results);
    if (query.has("meeting_id")) {
        const meetingId = query.get("meeting_id");
        const currentSlot = await db.prepare(`SELECT m.*,o.name,o.sections,o.term_name FROM meetings m
            JOIN (${offeringCatalog}) o ON o.id=m.offering_id WHERE m.id=?`).bind(meetingId).first();
        if (!currentSlot || String(currentSlot.id)!==meetingId) fail(404,"Meeting unavailable.");
        const date = query.get("original_date") ?? nextMeetingDate(currentSlot);
        const meeting = meetingOnDate(currentSlot,date,await db.prepare(historicalPeriod).bind(currentSlot.id,date).first());
        const current = await db.prepare("SELECT * FROM meeting_changes WHERE meeting_id=? AND original_date=?").bind(meeting.id,date).first();
        const name = describeOffering({...currentSlot,id:currentSlot.offering_id});
        return picker+'<p><a href="/schedules">Back to all schedules</a></p>'+
            editForm({...meeting,name},date,current,actor.csrf,path,path,hidden("action","change")+hidden("recurring_version",meeting.version),true);
    }
    if (query.has("section_id")) return sectionEditor(db,actor,numeric(query,"section_id"));
    const [catalog,slots,sections,changes] = await db.batch([
        db.prepare(offeringCatalog+" ORDER BY o.name,o.id"),
        db.prepare("SELECT * FROM meetings ORDER BY weekday,start_time,id"),
        db.prepare("SELECT id,name FROM sections WHERE archived=0 ORDER BY name,id"),
        db.prepare(`SELECT c.meeting_id,c.original_date,c.status,c.new_date,c.start_time,c.end_time,c.building,c.room,m.offering_id
            FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id JOIN offerings o ON o.id=m.offering_id
            WHERE c.status<>'normal' ORDER BY c.original_date DESC,o.name,c.meeting_id`)
    ]);
    const labels = new Map(catalog.results.map(o => [o.id,describeOffering(o)]));
    const changesList = changes.results.map(c => {
        const status = c.status==="moved" ? "Rescheduled to "+[c.new_date,c.start_time+"–"+c.end_time,c.building,c.room].join(" · ") :
            c.status==="online" ? "Online" : "Cancelled";
        return `<li><a href="/schedules?meeting_id=${c.meeting_id}&amp;original_date=${esc(c.original_date)}">${esc(labels.get(c.offering_id))} · ${esc(c.original_date)} · ${esc(status)}</a></li>`;
    }).join("");
    const meetingsByOffering = Map.groupBy(slots.results,m => m.offering_id);
    const recurring = catalog.results.map(offering => {
        const meetings = meetingsByOffering.get(offering.id) ?? [];
        return "<details><summary>"+esc(labels.get(offering.id))+"</summary>"+[...meetings,null].map(m => recurringForm(actor,offering,m)).join("")+"</details>";
    }).join("");
    const sectionLinks = sections.results.map(s => `<li><a href="/schedules?section_id=${s.id}">${esc(s.name)}</a></li>`).join("");
    const offerings = catalog.results.map(o => "<details><summary>"+esc(labels.get(o.id))+"</summary>"+
        removalForm(actor,"remove-offering",hidden("offering_id",o.id),"Remove subject",
            "Remove "+labels.get(o.id)+", its meetings, dated changes, and teacher and student assignments.")+
        form(actor,"offering",hidden("id",o.id)+input("Offering name","name","text",o.name),"Rename")+"</details>").join("");
    const classes = catalog.results.map(o => ({id:o.id,name:labels.get(o.id)}));
    return picker+'<section class="panel"><h2>Dated changes</h2><p>Select a meeting time to change one class date.</p>'+listClasses(classes,slots.results,path)+
        (changesList ? "<h3>Published changes</h3><ul>"+changesList+"</ul>" : "")+'</section>'+
        '<section class="panel"><h2>Recurring meetings</h2>'+recurring+'</section>'+
        '<section class="panel"><h2>Class offerings</h2>'+offerings+form(actor,"offering",input("Offering name","name","text"),"Create offering")+'</section>'+
        '<section class="panel" id="sections"><h2>Sections</h2><ul>'+sectionLinks+'</ul>'+form(actor,"section",input("Section name","name","text"),"Create section")+'</section>';
}

const numeric = (fields,key,min=1) => intField(fields.get(key),min,"Choose a valid "+key.replaceAll("_"," ")+".");
function requiredText(fields,key) {
    const value = fields.get(key)?.trim();
    if (!value || value.length>200 || /[\x00-\x1f\x7f]/.test(value)) fail(400,"Enter a valid "+key+".");
    return value;
}
async function write(db,actor,statement,conflict) {
    let result;
    try {
        [,result] = await db.batch([guardAdminWrite(db,actor),statement]);
    } catch (error) {
        const message = String(error.cause?.message || error.message);
        if (message.includes("admin_write_authorized")) fail(403,"Administrator access required.");
        if (message.includes("FOREIGN KEY")) fail(400,"Choose an existing section and offering.");
        if (message.includes("UNIQUE constraint failed")) fail(409,"That record already exists.");
        throw error;
    }
    if (!result.meta.changes) fail(409,conflict);
}

export async function schedulesAction(db,actor,fields) {
    switch (fields.get("action")) {
        case "meeting": return await editMeeting(db,actor,fields,path,{recurring:true,admin:true}) || null;
        case "change":
            const preview = await editMeeting(db,actor,fields,path,{admin:true});
            if (preview) return preview;
            return {redirect:path+"?"+new URLSearchParams({meeting_id:fields.get("meeting_id"),original_date:fields.get("original_date")})+"#meeting-editor"};
        case "remove-meeting":
        case "remove-section":
        case "remove-offering": {
            if (fields.get("confirm")!=="yes") fail(400,"Confirm the removal first.");
            const action = fields.get("action");
            let statement;
            if (action==="remove-meeting") {
                statement = db.prepare("DELETE FROM meetings WHERE id=? AND version=?").bind(numeric(fields,"meeting_id"),numeric(fields,"version"));
            } else if (action==="remove-section") {
                statement = db.prepare("UPDATE sections SET archived=1 WHERE id=? AND archived=0 AND NOT EXISTS (SELECT 1 FROM accounts WHERE section_id=sections.id)").bind(numeric(fields,"section_id"));
            } else {
                statement = db.prepare("DELETE FROM offerings WHERE id=?").bind(numeric(fields,"offering_id"));
            }
            await write(db,actor,statement,action==="remove-section" ? "Move enrolled students first or check whether the section is already archived." : "This record changed or was already removed. Reopen Schedules.");
            break;
        }
        case "section":
        case "offering": {
            const table = fields.get("action")==="section" ? "sections" : "offerings";
            const id = fields.get("id");
            const name = requiredText(fields,"name");
            if (id) {
                const where = table === "sections" ? "id=? AND archived=0" : "id=?";
                await write(db,actor,db.prepare(`UPDATE ${table} SET name=? WHERE ${where}`).bind(name,numeric(fields,"id")),"Unable to rename record.");
            } else {
                await write(db,actor,db.prepare(`INSERT INTO ${table}(name) VALUES(?)`).bind(name),"Unable to create record.");
            }
            break;
        }
        case "section-offering": {
            const operation = fields.get("operation");
            if (!["add","remove"].includes(operation)) fail(400,"Choose a section operation.");
            const sql = operation==="add" ? "INSERT INTO section_offerings(section_id,offering_id) SELECT id,?2 FROM sections WHERE id=?1 AND archived=0 ON CONFLICT DO NOTHING" :
                "DELETE FROM section_offerings WHERE section_id=?1 AND offering_id=?2 AND section_id IN (SELECT id FROM sections WHERE archived=0)";
            const sectionId = numeric(fields,"section_id");
            await write(db,actor,db.prepare(sql).bind(sectionId,numeric(fields,"offering_id")),"Section assignments changed. Reopen the form.");
            return {redirect:path+"?section_id="+sectionId};
        }
        default: fail(400,"Choose a schedule action.");
    }
    return null;
}
