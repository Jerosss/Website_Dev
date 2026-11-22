import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import loginTemplate from "../login.html";
import scheduleTemplate from "../server/views/schedule.html";
import { campusToday, mondayOf, shiftDate, weekday, combineWeek, schedulePage, layout,
    requireMeetingDate, listClasses, editForm, changeValues, intField, fail } from "../server/timetable-view.mjs";

const cookie = "__Host-scl_session";
const flags = "Path=/; Secure; HttpOnly; SameSite=Lax";
const digest = value => createHash("sha256").update(value).digest("hex");
const html = (body, status = 200) => new Response(body, {status, headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"
}});
function go(location, setCookie) {
    const headers = new Headers({Location: location, "Cache-Control": "no-store"});
    if (setCookie) headers.set("Set-Cookie", setCookie);
    return new Response(null, {status:303, headers});
}
function loginPage(message = "", status = 200) {
    return html(loginTemplate.replace("<!-- login-feedback -->", message && '<p role="alert">'+message+'</p>'), status);
}
async function studentSchedule(db, account, query) {
    const monday = mondayOf(query.get("week") ?? campusToday());
    const sunday = shiftDate(monday, 6);
    const enrollment = "JOIN student_offerings e ON e.offering_id=m.offering_id WHERE e.student_id=?";
    const [meetings, changes] = await db.batch([
        db.prepare("SELECT m.*,m.id AS meeting_id,o.name FROM meetings m JOIN offerings o ON o.id=m.offering_id "+enrollment).bind(account.id),
        db.prepare("SELECT c.* FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id "+enrollment+
            " AND (original_date BETWEEN ? AND ? OR new_date BETWEEN ? AND ?)").bind(account.id,monday,sunday,monday,sunday)
    ]);
    return html(schedulePage(scheduleTemplate,monday,combineWeek(meetings.results,changes.results,monday,sunday),account.csrf));
}
const assigned = " FROM meetings m JOIN offerings o ON o.id=m.offering_id JOIN teaching_assignments t ON t.offering_id=o.id WHERE t.teacher_id=?";
async function teacherPage(db, account, query) {
    const [classes, meetings] = await db.batch([
        db.prepare("SELECT o.* FROM offerings o JOIN teaching_assignments t ON t.offering_id=o.id WHERE t.teacher_id=? ORDER BY o.name").bind(account.id),
        db.prepare("SELECT m.*,o.name"+assigned+" ORDER BY weekday,start_time,m.id").bind(account.id)
    ]);
    let editor = "";
    if (query.has("meeting_id")) {
        const meeting = meetings.results.find(m => String(m.id) === query.get("meeting_id"));
        if (!meeting) fail(404,"Meeting unavailable.");
        const today = campusToday();
        const date = query.get("original_date") ?? shiftDate(today,(meeting.weekday-weekday(today)+7)%7);
        requireMeetingDate(meeting,date);
        const current = await db.prepare("SELECT * FROM meeting_changes WHERE meeting_id=? AND original_date=?").bind(meeting.id,date).first();
        editor = editForm(meeting,date,current,account.csrf,"/login.html","/changes",
            '<input type="hidden" name="recurring_version" value="'+meeting.version+'">');
    }
    const notice = query.get("saved") === "1" ? '<p role="status">Meeting change published.</p>' : "";
    return html(layout(scheduleTemplate,{title:"My classes",csrf:account.csrf,
        content:notice+'<div class="editor-columns"><section class="timetable"><h2>Class meetings</h2>'+
        listClasses(classes.results,meetings.results,"/login.html")+"</section>"+editor+"</div>"}));
}
async function updateMeeting(db, account, form) {
    const meeting = await db.prepare("SELECT m.*"+assigned+" AND m.id=?").bind(account.id,form.get("meeting_id")).first();
    if (!meeting) fail(404,"Meeting unavailable.");
    const recurringVersion = intField(form.get("recurring_version"),1,"Reopen the recurring meeting before saving.");
    if (recurringVersion!==meeting.version) fail(409,"The recurring meeting changed. Reopen it before saving.");
    const date = form.get("original_date");
    requireMeetingDate(meeting,date);
    const version = intField(form.get("version"),0,"Reopen the meeting to refresh its version.");
    const v = changeValues(form,meeting,date);
    const result = await db.prepare(`INSERT INTO meeting_changes
        (meeting_id,original_date,status,new_date,start_time,end_time,building,room,link,note,version,updated_by)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM teaching_assignments t JOIN meetings m
          ON m.offering_id=t.offering_id WHERE m.id=? AND t.teacher_id=? AND m.version=?)
          AND (?=0 OR EXISTS(SELECT 1 FROM meeting_changes WHERE meeting_id=? AND original_date=? AND version=?))
        ON CONFLICT(meeting_id,original_date) DO UPDATE SET status=excluded.status,new_date=excluded.new_date,
          start_time=excluded.start_time,end_time=excluded.end_time,building=excluded.building,room=excluded.room,
          link=excluded.link,note=excluded.note,version=excluded.version,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP
          WHERE meeting_changes.version=?`).bind(meeting.id,date,v.status,v.newDate,v.start,v.end,v.building,v.room,v.link,v.note,
            version+1,account.id,meeting.id,account.id,recurringVersion,version,meeting.id,date,version,version).run();
    if (!result.meta.changes) fail(409,"This meeting changed. Reopen it before saving.");
    return go("/login.html?"+new URLSearchParams({meeting_id:meeting.id,original_date:date,saved:"1"}));
}
async function route(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && ["/indext","/indext.html"].includes(url.pathname)) return go("/home.html"+url.search);
    const path = url.pathname.replace(/\/$/,"");
    const schedule = ["/schedule","/schedule.html"].includes(path);
    const login = ["/login","/login.html"].includes(path);
    if (!schedule && !login && !["/logout","/changes"].includes(path)) return env.ASSETS.fetch(req);
    const db = env.DB;
    const raw = req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-scl_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (req.method === "POST" && req.headers.get("Origin") !== url.origin) fail(403,"Use the form on this website.");
    if (req.method === "POST" && login) {
        const limit = await env.LOGIN_LIMIT.limit({key:req.headers.get("CF-Connecting-IP") || "local"});
        if (!limit.success) return loginPage("Too many attempts. Try again in one minute.",429);
        const form = await req.formData();
        const id = String(form.get("studentId") || "").trim();
        const password = String(form.get("password") || "");
        if (id.length>100 || Buffer.byteLength(password)>1024) return loginPage("Invalid account ID or password.",401);
        const a = await db.prepare("SELECT id,role,password_hash FROM accounts WHERE login=? AND archived=0 AND role IN ('student','teacher')").bind(id).first();
        const hash = a?.password_hash.match(/^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/);
        const actual = scryptSync(password,Buffer.from(hash?.[1] || "00".repeat(16),"hex"),32);
        if (!hash || !timingSafeEqual(actual,Buffer.from(hash[2],"hex"))) return loginPage("Invalid account ID or password.",401);
        const token = randomBytes(32).toString("hex");
        const [,session] = await db.batch([db.prepare("DELETE FROM campus_sessions WHERE expires<=? OR token_hash=?").bind(Date.now(),digest(raw || "")),
            db.prepare("INSERT INTO campus_sessions SELECT ?1,?2,?3,?4,?5 FROM accounts WHERE id=?2 AND archived=0 AND password_hash=?6").bind(digest(token),a.id,digest(a.password_hash),randomBytes(24).toString("hex"),Date.now()+3600000,a.password_hash)]);
        if (!session.meta.changes) return loginPage("Invalid account ID or password.",401);
        return go(a.role === "teacher"?"/login.html":"/schedule.html",cookie+"="+token+"; Max-Age=3600; "+flags);
    }
    const account = raw && await db.prepare("SELECT a.id,a.role,a.password_hash,s.credential,s.csrf FROM campus_sessions s JOIN accounts a ON a.id=s.account_id WHERE a.archived=0 AND s.token_hash=? AND s.expires>? AND a.role IN ('student','teacher')").bind(digest(raw),Date.now()).first();
    if (!account || account.credential !== digest(account.password_hash)) return login && req.method==="GET" ? loginPage() : go("/login.html");
    if (req.method==="GET") {
        if (account.role==="teacher") return login ? teacherPage(db,account,url.searchParams) : go("/login.html");
        return schedule ? studentSchedule(db,account,url.searchParams) : go("/schedule.html");
    }
    if (req.method!=="POST") fail(405,"Method unavailable.");
    const form = await req.formData();
    if (form.get("csrf")!==account.csrf) fail(403,"Reopen the form.");
    if (path==="/logout") {
        await db.prepare("DELETE FROM campus_sessions WHERE token_hash=?").bind(digest(raw)).run();
        return go("/login.html",cookie+"=; Max-Age=0; "+flags);
    }
    if (path==="/changes" && account.role==="teacher") return updateMeeting(db,account,form);
    fail(403,"Permission denied.");
}
export default {async fetch(req,env) {
    try { return await route(req,env); }
    catch (error) {
        if (!error.status) console.error("Campus request failed",error.name);
        return new Response(error.status ? error.message : "Campus service unavailable.",{status:error.status || 500,headers:{"Cache-Control":"no-store"}});
    }
}};
