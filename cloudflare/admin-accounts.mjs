import { randomBytes, scryptSync } from "node:crypto";
import { Buffer } from "node:buffer";
import { campusToday, esc, fail } from "../server/timetable-view.mjs";
import { teacherConflicts, teacherConflictMessage } from "../server/teacher-assignment.mjs";
import { guardAdminWrite } from "./admin-access.mjs";
import { offeringCatalog, describeOffering } from "../server/offering-catalog.mjs";

const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const modes = [["inherit","Follow home section"],["include","Include individually"],["exclude","Exclude individually"]];
const hidden = (name, value) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
const select = (label, name, choices, selected) => `<label>${esc(label)}<select name="${esc(name)}">` +
    choices.map(([value,text]) => `<option value="${esc(value)}"${String(value) === String(selected ?? "") ? " selected" : ""}>${esc(text)}</option>`).join("") + "</select></label>";
const form = (actor, action, content, button) => `<form method="post" action="/accounts">${hidden("csrf",actor.csrf)}${hidden("action",action)}${content}<button>${esc(button)}</button></form>`;
function id(value) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) fail(400,"Choose a valid record.");
    return Number(value);
}
function nameField(value, max) {
    const name = (value || "").trim();
    if (!name || name.length > max || /[\u0000-\u001f\u007f]/u.test(name)) fail(400,"Enter a valid name.");
    return name;
}

export async function accountsPage(db, actor, query) {
    const view = query.get("view") || "students";
    if (!["students","teachers","sections"].includes(view)) fail(404,"Account page unavailable.");
    const key = query.get("id") ? id(query.get("id")) : null;
    const role = view === "students" ? "student" : "teacher";
    const sectionsView = view === "sections";
    const archived = Number(query.get("status") === "archived");
    const statusQuery = archived ? "&amp;status=archived" : "";
    const [list,sections,offerings] = await db.batch([
        sectionsView ? db.prepare("SELECT id,name FROM sections WHERE archived=? ORDER BY name").bind(archived) :
            db.prepare("SELECT id,login AS name,section_id FROM accounts WHERE role=? AND archived=? ORDER BY login").bind(role,archived),
        db.prepare("SELECT id,name FROM sections WHERE archived=0 ORDER BY name"),
        db.prepare(offeringCatalog+" ORDER BY o.name COLLATE NOCASE,o.id")
    ]);
    const target = list.results.find(r => r.id === key);
    if (key && !target) fail(404,"The selected record is unavailable.");
    const kind = sectionsView ? "section" : role;
    const nav = ["students","teachers","sections"].map(v => `<a href="/accounts?view=${v}"${v === view ? ' aria-current="page"' : ''}>${v[0].toUpperCase() + v.slice(1)}</a>`).join(" ");
    const directory = list.results.map(r => `<li><a href="/accounts?view=${view}${statusQuery}&amp;id=${r.id}">${esc(r.name)}</a></li>`).join("");
    const directoryFilter = archived ? `<a href="/accounts?view=${view}">View active ${view}</a>` : `<a href="/accounts?view=${view}&amp;status=archived">View archived ${view}</a>`;
    const control = key ? form(actor,archived ? "restore" : "archive",
        hidden("kind",kind) + hidden("id",key) + (archived ? "" : '<label><input type="checkbox" name="confirm" value="yes" required> Confirm archive</label>'),
        (archived ? "Restore " : "Archive ") + kind) : "";
    if (archived) return `<nav class="tabs">${nav}</nav><section class="panel"><h2>Archived ${view}</h2>${directoryFilter}<ul>${directory || "<li>No archived records.</li>"}</ul>${target ? "<h3>" + esc(target.name) + "</h3>" + control : ""}</section>`;
    const recordForm = sectionsView ? form(actor,"section",(key ? hidden("id",key) : "") +
        `<label>Section name<input name="name" maxlength="160" value="${esc(target?.name)}" required></label>`, key ? "Save section" : "Create section") :
        form(actor,"account",hidden("role",role) + (key ? hidden("id",key) : "") +
        `<label>Login ID<input name="login" maxlength="100" value="${esc(target?.name)}" required></label><label>${key ? "New password (leave blank to keep current password)" : "Password"}<input name="password" type="password" autocomplete="new-password"${key ? "" : " required"}></label>`,key ? "Save account" : "Create account");
    let details = "";
    if (key && view === "students") {
        const {results} = await db.prepare("SELECT offering_id,mode FROM enrollment_adjustments WHERE student_id=?").bind(key).all();
        const previous = new Map(results.map(r => [r.offering_id,r.mode]));
        details = "<h2>Enrollment</h2>" + form(actor,"preview-enrollment",hidden("student",key) +
            select("Home section","section",[["","No home section"],...sections.results.map(r => [r.id,r.name])],target.section_id) +
            "<fieldset><legend>Individual adjustments</legend>" + offerings.results.map(r => select(describeOffering(r),"mode_" + r.id,modes,previous.get(r.id) || "inherit")).join("") + "</fieldset>","Preview timetable");
    } else if (key) {
        const {results} = await db.prepare(sectionsView ? "SELECT offering_id FROM section_offerings WHERE section_id=?" :
            "SELECT offering_id FROM teaching_assignments WHERE teacher_id=?").bind(key).all();
        const assigned = new Set(results.map(r => r.offering_id));
        const action = sectionsView ? "section-offerings" : "assignment";
        const choices = offerings.results.filter(r => !assigned.has(r.id)).map(r => [r.id,describeOffering(r)]);
        details = `<h2>${sectionsView ? "Default classes" : "Teaching assignments"}</h2>` +
            offerings.results.filter(r => assigned.has(r.id)).map(r => form(actor,action,esc(describeOffering(r)) + hidden(kind,key) +
                hidden("offering",r.id) + hidden("operation","remove"),"Remove")).join("") +
            (choices.length ? form(actor,action,hidden(kind,key) + hidden("operation","add") + select("Offering","offering",choices,choices[0][0]),"Add offering") : "");
    }
    return `<nav class="tabs" aria-label="Account types">${nav}</nav><div class="admin-grid"><section class="panel"><h2>${view[0].toUpperCase() + view.slice(1)}</h2>${directoryFilter}<ul>${directory}</ul><a href="/accounts?view=${view}">Create ${kind}</a></section><section class="panel"><h2>${key ? "Edit" : "Create"} ${kind}</h2>${recordForm}${details}${control}</section></div>`;
}

// One query captures the proposed weekly timetable and its dependencies under the same D1 snapshot.
// Ordered JSON makes comparison in the committing transaction independent of the Worker isolate.
const snapshotSql = `
    WITH desired AS (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.mode') AS mode FROM json_each(?3)),
    included AS (
        SELECT offering_id AS id FROM section_offerings WHERE section_id=?2
        UNION SELECT id FROM desired WHERE mode='include'
        EXCEPT SELECT id FROM desired WHERE mode='exclude'
    )
    SELECT json_object(
        'student',a.login,'current_section',a.section_id,
        'section',(SELECT name FROM sections WHERE id=?2),
        'adjustments',(SELECT json_group_array(json_array(offering_id,mode) ORDER BY offering_id) FROM enrollment_adjustments WHERE student_id=?1),
        'defaults',(SELECT json_group_array(offering_id ORDER BY offering_id) FROM section_offerings WHERE section_id=?2),
        'classes',(SELECT json_group_array(json_object('id',id,'name',name,'sections',sections,'term_name',term_name) ORDER BY id)
            FROM (${offeringCatalog}) WHERE id IN included),
        'meetings',(SELECT json_group_array(json_array(m.offering_id,o.name,m.weekday,m.start_time,m.end_time,m.building,m.room)
            ORDER BY m.weekday,m.start_time,m.id) FROM meetings m JOIN offerings o ON o.id=m.offering_id WHERE m.offering_id IN included)
    ) AS snapshot FROM accounts a WHERE a.id=?1 AND a.role='student' AND a.archived=0
    AND (?2 IS NULL OR EXISTS(SELECT 1 FROM sections WHERE id=?2 AND archived=0))
    AND NOT EXISTS(SELECT id FROM desired EXCEPT SELECT id FROM offerings)`;

async function previewEnrollment(db, actor, fields) {
    const student = id(fields.get("student"));
    const section = fields.get("section") ? id(fields.get("section")) : null;
    const adjustments = [];
    for (const [name,mode] of fields) {
        if (!name.startsWith("mode_")) continue;
        if (!modes.some(([value]) => value === mode)) fail(400,"Invalid enrollment adjustment.");
        if (mode !== "inherit") adjustments.push({id:id(name.slice(5)),mode});
    }
    const proposal = JSON.stringify(adjustments);
    const token = randomBytes(24).toString("hex");
    const results = await db.batch([guardAdminWrite(db,actor),db.prepare("DELETE FROM admin_enrollment_previews WHERE expires<=unixepoch()"),
        db.prepare(`INSERT INTO admin_enrollment_previews(token,actor_id,student_id,section_id,adjustments,snapshot,expires)
            SELECT ?4,?5,?1,?2,?3,snapshot,unixepoch()+900 FROM (${snapshotSql}) RETURNING snapshot`)
            .bind(student,section,proposal,token,actor.accountId)]);
    const row = results[2].results[0];
    if (!row) fail(404,"The proposed student, section or class is unavailable.");
    const plan = JSON.parse(row.snapshot);
    const labels = new Map(plan.classes.map(o => [o.id,describeOffering(o)]));
    const scheduled = new Set(plan.meetings.map(([offering]) => offering));
    const rows = plan.meetings.map(([offering,,day,start,end,building,room],i) => {
        const overlap = plan.meetings.some((m,j) => j !== i && m[2] === day && m[3] < end && start < m[4]);
        return `<li>${esc(labels.get(offering))} · ${days[day]} ${esc(start)}–${esc(end)} · ${esc(building)}, ${esc(room)}${overlap ? " (Time overlap)" : ""}</li>`;
    }).join("");
    const pending = plan.classes.filter(o => !scheduled.has(o.id)).map(o => `<li>${esc(labels.get(o.id))} · Awaiting meeting times</li>`).join("");
    return `<section class="panel"><h2>Timetable preview for ${esc(plan.student)}</h2><p>Home section · ${esc(plan.section || "No home section")}</p>${!rows ? "<p>No recurring meetings.</p>" : ""}<ul>${rows}${pending}</ul>${form(actor,"save-enrollment",hidden("preview",token),"Save enrollment")}<a href="/accounts?view=students&amp;id=${student}">Return to student</a></section>`;
}

async function saveEnrollment(db, actor, fields) {
    const token = fields.get("preview") || "";
    const ticket = await db.prepare("SELECT student_id,section_id,adjustments FROM admin_enrollment_previews WHERE token=? AND actor_id=?").bind(token,actor.accountId).first();
    if (!ticket) fail(409,"Open the student and preview the timetable again.");
    const {student_id:student,section_id:section,adjustments} = ticket;
    await db.batch([guardAdminWrite(db,actor),
        db.prepare(`INSERT INTO admin_preview_assertion SELECT EXISTS(SELECT 1 FROM admin_enrollment_previews p
            WHERE p.token=?4 AND p.actor_id=?5 AND p.expires>unixepoch() AND p.snapshot=(${snapshotSql}))`).bind(student,section,adjustments,token,actor.accountId),
        db.prepare("UPDATE accounts SET section_id=? WHERE id=? AND role='student'").bind(section,student),
        db.prepare("DELETE FROM enrollment_adjustments WHERE student_id=?").bind(student),
        db.prepare("INSERT INTO enrollment_adjustments SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.mode') FROM json_each(?)").bind(student,adjustments),
        db.prepare("DELETE FROM admin_enrollment_previews WHERE token=?").bind(token)]);
}

export async function accountsAction(db, actor, fields) {
    if (new Set(fields.keys()).size !== [...fields.keys()].length) fail(400,"The form contains a repeated field.");
    const action = fields.get("action");
    try {
        if (action === "archive" || action === "restore") {
            const kind = fields.get("kind");
            if (!["student","teacher","section"].includes(kind)) fail(400,"Choose a valid record type.");
            const archive = action === "archive";
            if (archive && fields.get("confirm") !== "yes") fail(400,"Confirm the archive first.");
            const key = id(fields.get("id"));
            const statement = kind === "section"
                ? db.prepare("UPDATE sections SET archived=? WHERE id=? AND archived=?").bind(+archive,key,+!archive)
                : db.prepare("UPDATE accounts SET archived=? WHERE id=? AND archived=? AND role=?").bind(+archive,key,+!archive,kind);
            const [,result] = await db.batch([guardAdminWrite(db,actor),statement]);
            if (!result.meta.changes) fail(409,"This record is unavailable or has changed.");
            return {redirect:"/accounts?view="+kind+"s"+(archive ? "&status=archived" : "")+"&id="+key};
        }
        if (action === "preview-enrollment") return await previewEnrollment(db,actor,fields);
        if (action === "save-enrollment") {
            await saveEnrollment(db,actor,fields);
            return null;
        }
        let stmt;
        if (action === "account") {
            const role = fields.get("role");
            if (!["student","teacher"].includes(role)) fail(400,"Choose student or teacher.");
            const key = fields.get("id") ? id(fields.get("id")) : null;
            const login = nameField(fields.get("login"),100);
            const password = fields.get("password") || "";
            if ((!key && !password) || Buffer.byteLength(password)>1024) fail(400,"Enter a password of up to 1024 bytes.");
            let hash = null;
            if (password) {
                const salt = randomBytes(16);
                hash = ["scrypt",salt.toString("hex"),scryptSync(password,salt,32).toString("hex")].join("$");
            }
            stmt = key ? db.prepare("UPDATE accounts SET login=?,password_hash=coalesce(?,password_hash) WHERE id=? AND role=? AND archived=0").bind(login,hash,key,role) :
                db.prepare("INSERT INTO accounts(login,password_hash,role) VALUES(?,?,?)").bind(login,hash,role);
        } else if (action === "section") {
            const name = nameField(fields.get("name"),160);
            stmt = fields.get("id") ? db.prepare("UPDATE sections SET name=? WHERE id=? AND archived=0").bind(name,id(fields.get("id"))) :
                db.prepare("INSERT INTO sections(name) VALUES(?)").bind(name);
        } else if (action === "assignment" || action === "section-offerings") {
            const teacher = action === "assignment";
            const table = teacher ? "teaching_assignments" : "section_offerings";
            const column = teacher ? "teacher_id" : "section_id";
            const owner = id(fields.get(teacher ? "teacher" : "section"));
            const offering = id(fields.get("offering"));
            const operation = fields.get("operation");
            if (!["add","remove"].includes(operation)) fail(400,"Choose an assignment operation.");
            const source = teacher ? "accounts WHERE role='teacher'" : "sections WHERE 1=1";
            const activeOwner = `SELECT id FROM ${source} AND archived=0 AND id=?`;
            if (teacher && operation === "add") {
                const args = [offering,owner,campusToday()];
                const [,conflicts,write] = await db.batch([guardAdminWrite(db,actor),
                    db.prepare(teacherConflicts+' LIMIT 1').bind(...args),
                    db.prepare(`INSERT INTO teaching_assignments(teacher_id,offering_id) SELECT id,? FROM (${activeOwner})
                        WHERE NOT EXISTS (${teacherConflicts})`).bind(offering,owner,...args)]);
                if (conflicts.results.length) fail(409,teacherConflictMessage(conflicts.results[0]));
                if (!write.meta.changes) fail(404,"The selected record is unavailable.");
                return null;
            }
            stmt = operation === "add" ? db.prepare(`INSERT INTO ${table}(${column},offering_id) SELECT id,? FROM (${activeOwner})`).bind(offering,owner) :
                db.prepare(`DELETE FROM ${table} WHERE offering_id=? AND ${column} IN (${activeOwner})`).bind(offering,owner);
        } else fail(400,"Unknown account action.");
        const [,result] = await db.batch([guardAdminWrite(db,actor),stmt]);
        if (!result.meta.changes) fail(404,"The selected record is unavailable.");
        return null;
    } catch (error) {
        const reason = [error.message,error.cause?.message].join(" ");
        if (reason.includes("admin_write_authorized")) fail(403,"Administrator access required.");
        if (reason.includes("admin_enrollment_preview_stale")) fail(409,"The timetable changed. Preview it again.");
        if (reason.includes("Move enrolled students")) fail(409,"Move enrolled students before archiving this section. Restore archived students first if needed.");
        if (/constraint failed|Teaching assignments require a teacher/i.test(reason)) fail(409,"This change conflicts with an existing record.");
        throw error;
    }
}
