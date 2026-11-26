import { pickerAssets, directoryQuery } from "../server/room-guide.mjs";
import { editMeeting } from "./meeting-edits.mjs";
import { recurringFields } from "../server/meeting-impact.mjs";
import { historicalPeriod, nextMeetingDate, meetingOnDate } from "../server/meeting-period.mjs";
import { studentWeek } from "../server/student-week.mjs";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import loginTemplate from "../login.html";
import scheduleTemplate from "../server/views/schedule.html";
import { campusToday, mondayOf, schedulePage, layout, listClasses, editForm, fail } from "../server/timetable-view.mjs";

import { isPortalPath, portalPage } from "../server/scheduling-portal.mjs";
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
    const rows = await studentWeek(db,account.id,monday);
    return html(schedulePage(scheduleTemplate,monday,rows,account.csrf));
}
const assigned = " FROM meetings m JOIN offerings o ON o.id=m.offering_id JOIN teaching_assignments t ON t.offering_id=o.id WHERE t.teacher_id=?";
async function teacherPage(db, account, query) {
    const [classes, meetings] = await db.batch([
        db.prepare("SELECT o.* FROM offerings o JOIN teaching_assignments t ON t.offering_id=o.id WHERE t.teacher_id=? ORDER BY o.name").bind(account.id),
        db.prepare("SELECT m.*,o.name"+assigned+" ORDER BY weekday,start_time,m.id").bind(account.id)
    ]);
    let editor = "";
    if (query.has("meeting_id")) {
        const currentSlot = meetings.results.find(m => String(m.id) === query.get("meeting_id"));
        if (!currentSlot) fail(404,"Meeting unavailable.");
        const date = query.get("original_date") ?? nextMeetingDate(currentSlot);
        const meeting = meetingOnDate(currentSlot,date,await db.prepare(historicalPeriod).bind(currentSlot.id,date).first());
        const current = await db.prepare("SELECT * FROM meeting_changes WHERE meeting_id=? AND original_date=?").bind(meeting.id,date).first();
        editor = editForm(meeting,date,current,account.csrf,"/login.html","/changes",
            '<input type="hidden" name="recurring_version" value="'+meeting.version+'">');
    }
    const notice = query.get("saved") === "1" ? '<p role="status">Meeting change published.</p>' : "";
    return html(layout(scheduleTemplate,{title:"My classes",csrf:account.csrf,
        content:notice+'<div class="editor-columns"><section class="timetable"><h2>Class meetings</h2>'+
        listClasses(classes.results,meetings.results,"/login.html")+"</section>"+recurringFields(classes.results,meetings.results,account.csrf,"/changes")+editor+"</div>"+pickerAssets((await db.prepare(directoryQuery).all()).results)}));
}
async function updateMeeting(db, account, form) {
    const recurring = form.get("scope")==="recurring";
    const preview = await editMeeting(db,account,form,"/changes",{recurring});
    if (preview) return html(layout(scheduleTemplate,{title:"Review meeting change",csrf:account.csrf,content:preview}));
    return go(recurring ? "/login.html?saved=1" : "/login.html?"+new URLSearchParams({meeting_id:form.get("meeting_id"),original_date:form.get("original_date"),saved:"1"}));
}
async function route(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && ["/index","/index.html"].includes(url.pathname)) return go("/home.html"+url.search);
    const path = url.pathname.replace(/\/$/,"");
    const schedule = ["/schedule","/schedule.html"].includes(path);
    const login = ["/login","/login.html"].includes(path);
    if (!schedule && !login && !isPortalPath(path,false) && !["/logout","/changes"].includes(path)) return env.ASSETS.fetch(req);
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
    const account = raw && await db.prepare("SELECT a.id,a.login,a.section_id,a.role,a.password_hash,s.credential,s.csrf FROM campus_sessions s JOIN accounts a ON a.id=s.account_id WHERE a.archived=0 AND s.token_hash=? AND s.expires>? AND a.role IN ('student','teacher')").bind(digest(raw),Date.now()).first();
    if (!account || account.credential !== digest(account.password_hash)) return login && req.method==="GET" ? loginPage() : go("/login.html");
    const portal = form => portalPage(scheduleTemplate,{db,user:account,csrf:account.csrf,url,form});
    if (req.method==="GET") {
        if (isPortalPath(path,false)) return html(await portal(null));
        if (account.role==="teacher") return login ? teacherPage(db,account,url.searchParams) : go("/login.html");
        return schedule ? studentSchedule(db,account,url.searchParams) : go("/schedule.html");
    }
    if (req.method!=="POST") fail(405,"Method unavailable.");
    const form = await req.formData();
    if (form.get("csrf")!==account.csrf) fail(403,"Reopen the form.");
    if (isPortalPath(path,false)) {
        const result = await portal(new URLSearchParams(form));
        return result.redirect ? go(result.redirect) : html(result);
    }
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
