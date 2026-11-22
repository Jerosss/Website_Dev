import { campusToday, changeValues, editForm, esc, fail, intField, listClasses,
    requireMeetingDate, shiftDate, weekday } from "../server/timetable-view.mjs";
import { guardAdminWrite } from "./admin-access.mjs";

const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const path = "/schedules";
const hidden = (name,value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const input = (label,name,type,value = "") => `<label>${label}<input required name="${name}" type="${type}" value="${esc(value)}"></label>`;
const option = (value,label,selected) => `<option value="${esc(value)}"${selected ? " selected" : ""}>${esc(label)}</option>`;
function form(actor,action,fields,button) {
    return `<form method="post" action="${path}">${hidden("csrf",actor.csrf)}${hidden("action",action)}${fields}<button>${button}</button></form>`;
}
function removalForm(actor,action,fields,label,impact) {
    return form(actor,action,fields+'<label class="removal-confirm"><input type="checkbox" name="confirm" value="yes" required> '+impact+'</label>',label);
}
function recurringForm(actor,offering,meeting) {
    const fields = hidden("offering_id",offering.id) + (meeting ? hidden("meeting_id",meeting.id)+hidden("version",meeting.version) : "") +
        '<label>Weekday<select name="weekday">'+days.map((d,i) => option(i+1,d,i+1===meeting?.weekday)).join("")+'</select></label>'+
        input("Starts","start_time","time",meeting?.start_time)+input("Ends","end_time","time",meeting?.end_time)+
        input("Building","building","text",meeting?.building)+input("Room","room","text",meeting?.room);
    const label = meeting ? days[meeting.weekday-1]+" "+meeting.start_time : "Add recurring meeting";
    const remove = meeting ? removalForm(actor,"remove-meeting",hidden("meeting_id",meeting.id)+hidden("version",meeting.version),
        "Remove recurring meeting","Remove this weekly meeting and all its dated changes.") : "";
    return "<details><summary>"+label+"</summary>"+form(actor,"meeting",fields,meeting ? "Save recurring meeting" : label)+remove+"</details>";
}

export async function schedulesPage(db,actor,query = new URLSearchParams()) {
    const [catalog,slots,sections,links] = await db.batch([
        db.prepare("SELECT id,name FROM offerings ORDER BY name,id"),
        db.prepare("SELECT m.*,o.name FROM meetings m JOIN offerings o ON m.offering_id=o.id ORDER BY weekday,start_time,m.id"),
        db.prepare("SELECT id,name FROM sections WHERE archived=0 ORDER BY name,id"),
        db.prepare("SELECT section_id,offering_id FROM section_offerings")
    ]);
    if (query.has("meeting_id")) {
        const meeting = slots.results.find(row => String(row.id)===query.get("meeting_id"));
        if (!meeting) fail(404,"Meeting unavailable.");
        const today = campusToday();
        const date = query.get("original_date") ?? shiftDate(today,(meeting.weekday-weekday(today)+7)%7);
        requireMeetingDate(meeting,date);
        const current = await db.prepare("SELECT * FROM meeting_changes WHERE meeting_id=? AND original_date=?").bind(meeting.id,date).first();
        return '<p><a href="/schedules">Back to all schedules</a></p>'+
            editForm(meeting,date,current,actor.csrf,path,path,hidden("action","change")+hidden("recurring_version",meeting.version),true);
    }
    const changes = await db.prepare(`SELECT c.meeting_id,c.original_date,c.status,c.new_date,c.start_time,c.end_time,c.building,c.room,o.name
        FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id JOIN offerings o ON o.id=m.offering_id
        WHERE c.status<>'normal' ORDER BY c.original_date DESC,o.name,c.meeting_id`).all();
    const changesList = changes.results.map(c => {
        const status = c.status==="moved" ? "Rescheduled to "+[c.new_date,c.start_time+"–"+c.end_time,c.building,c.room].join(" · ") :
            c.status==="online" ? "Online" : "Cancelled";
        return `<li><a href="/schedules?meeting_id=${c.meeting_id}&amp;original_date=${esc(c.original_date)}">${esc(c.name)} · ${esc(c.original_date)} · ${esc(status)}</a></li>`;
    }).join("");
    const recurring = catalog.results.map(offering => {
        const meetings = slots.results.filter(row => row.offering_id===offering.id);
        return "<details><summary>"+esc(offering.name)+"</summary>"+[...meetings,null].map(m => recurringForm(actor,offering,m)).join("")+"</details>";
    }).join("");
    const sectionEditor = sections.results.map(section => {
        const assigned = new Set(links.results.filter(row => row.section_id===section.id).map(row => row.offering_id));
        const controls = ["add","remove"].map(operation => {
            const choices = catalog.results.filter(o => assigned.has(o.id)===(operation==="remove"));
            if (!choices.length) return "";
            return form(actor,"section-offering",hidden("section_id",section.id)+hidden("operation",operation)+
                "<label>Class offering<select name=\"offering_id\">"+choices.map(o => option(o.id,o.name)).join("")+"</select></label>",
                operation==="add" ? "Add to section" : "Remove from section");
        }).join("");
        const remove = removalForm(actor,"remove-section",hidden("section_id",section.id),"Archive section",
            "Move all enrolled students before archiving this section. Restore it from Accounts.");
        return "<details><summary>"+esc(section.name)+"</summary>"+controls+remove+"</details>";
    }).join("");
    const offerings = catalog.results.map(o => "<details><summary>"+esc(o.name)+"</summary>"+
        removalForm(actor,"remove-offering",hidden("offering_id",o.id),"Remove subject",
            "Remove this subject, its meetings, dated changes, and teacher and student assignments.")+"</details>").join("");
    return '<section class="panel"><h2>Dated changes</h2><p>Select a meeting time to change one class date.</p>'+listClasses(catalog.results,slots.results,path)+
        (changesList ? "<h3>Published changes</h3><ul>"+changesList+"</ul>" : "")+'</section>'+
        '<section class="panel"><h2>Recurring meetings</h2>'+recurring+'</section>'+
        '<section class="panel"><h2>Class offerings</h2>'+offerings+form(actor,"offering",input("Offering name","name","text"),"Create offering")+'</section>'+
        '<section class="panel"><h2>Sections</h2>'+sectionEditor+form(actor,"section",input("Section name","name","text"),"Create section")+'</section>';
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

async function saveRecurring(db,actor,fields) {
    const offering = numeric(fields,"offering_id");
    const day = numeric(fields,"weekday");
    const start = fields.get("start_time"), end = fields.get("end_time");
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (day>7 || !time.test(start) || !time.test(end) || start>=end) fail(400,"Choose a weekday and an end time after the start time.");
    const values = [day,start,end,requiredText(fields,"building"),requiredText(fields,"room")];
    if (!fields.has("meeting_id")) {
        await write(db,actor,db.prepare("INSERT INTO meetings(weekday,start_time,end_time,building,room,offering_id) VALUES(?,?,?,?,?,?)").bind(...values,offering),"Offering unavailable.");
        return;
    }
    await write(db,actor,db.prepare(`UPDATE meetings SET weekday=?,start_time=?,end_time=?,building=?,room=?,version=version+1
        WHERE offering_id=? AND id=? AND version=? AND (weekday=? OR NOT EXISTS(
            SELECT 1 FROM meeting_changes WHERE meeting_id=meetings.id AND status<>'normal'))`).bind(
        ...values,offering,numeric(fields,"meeting_id"),numeric(fields,"version"),day),
        "Reopen this meeting. Restore active dated changes before switching its weekday.");
}
async function saveDated(db,actor,fields) {
    const id = numeric(fields,"meeting_id");
    const meeting = await db.prepare("SELECT * FROM meetings WHERE id=?").bind(id).first();
    if (!meeting) fail(404,"Meeting unavailable.");
    const recurringVersion = numeric(fields,"recurring_version");
    if (meeting.version!==recurringVersion) fail(409,"The recurring meeting changed. Reopen the editor.");
    const date = fields.get("original_date");
    requireMeetingDate(meeting,date);
    const version = numeric(fields,"version",0);
    const v = changeValues(fields,meeting,date);
    await write(db,actor,db.prepare(`INSERT INTO meeting_changes
        (meeting_id,original_date,status,new_date,start_time,end_time,building,room,link,note,version,updated_by)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? FROM meetings WHERE id=? AND version=?
        AND (?=0 OR EXISTS(SELECT 1 FROM meeting_changes WHERE meeting_id=? AND original_date=? AND version=?))
        ON CONFLICT(meeting_id,original_date) DO UPDATE SET
            status=excluded.status,new_date=excluded.new_date,start_time=excluded.start_time,end_time=excluded.end_time,
            building=excluded.building,room=excluded.room,link=excluded.link,note=excluded.note,
            version=excluded.version,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP
        WHERE meeting_changes.version=?`).bind(id,date,v.status,v.newDate,v.start,v.end,v.building,v.room,v.link,v.note,
        version+1,actor.accountId,id,recurringVersion,version,id,date,version,version),"This meeting changed. Reopen the editor.");
}
export async function schedulesAction(db,actor,fields) {
    switch (fields.get("action")) {
        case "meeting": await saveRecurring(db,actor,fields); break;
        case "change":
            await saveDated(db,actor,fields);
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
            await write(db,actor,db.prepare(`INSERT INTO ${table}(name) VALUES(?)`).bind(requiredText(fields,"name")),"Unable to create record.");
            break;
        }
        case "section-offering": {
            const operation = fields.get("operation");
            if (!["add","remove"].includes(operation)) fail(400,"Choose a section operation.");
            const sql = operation==="add" ? "INSERT INTO section_offerings(section_id,offering_id) SELECT id,?2 FROM sections WHERE id=?1 AND archived=0 ON CONFLICT DO NOTHING" :
                "DELETE FROM section_offerings WHERE section_id=?1 AND offering_id=?2 AND section_id IN (SELECT id FROM sections WHERE archived=0)";
            await write(db,actor,db.prepare(sql).bind(numeric(fields,"section_id"),numeric(fields,"offering_id")),"Section assignments changed. Reopen the form.");
            break;
        }
        default: fail(400,"Choose a schedule action.");
    }
    return null;
}
