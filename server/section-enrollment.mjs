import { randomUUID } from "node:crypto";
import { campusToday, weekday, shiftDate, mondayOf, esc, fail, intField, scheduledOn } from "./timetable-view.mjs";
import { effectiveEnrollment } from "./student-week.mjs";

const path = "/portal/enrollment";
const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const id = value => intField(value, 1, "Choose a valid record.");
const stmt = (db, sql, ...args) => args.length ? db.prepare(sql).bind(...args) : db.prepare(sql);
const all = async (db, sql, ...args) => (await stmt(db, sql, ...args).all()).results;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const href = params => esc(path + "?" + new URLSearchParams(params));
const list = items => items.length ? `<ul>${items.map(item => `<li>${item}</li>`).join("")}</ul>` : "<p>None.</p>";
const active = (item, date) => item.start_date <= date && date <= item.end_date;

async function landing(db, teacher, query) {
    const date = query.get("date") || campusToday();
    weekday(date);
    const classes = await all(db, `SELECT o.id,o.name,
        (SELECT group_concat(s.name, ', ') FROM sections s JOIN section_offerings so ON so.section_id=s.id WHERE so.offering_id=o.id) sections
        FROM teaching_assignments t JOIN offerings o ON o.id=t.offering_id WHERE t.teacher_id=? ORDER BY o.name,o.id`, teacher);
    const students = await all(db, `SELECT s.name,a.id,a.login FROM section_advisers sa JOIN sections s ON s.id=sa.section_id
        LEFT JOIN accounts a ON a.section_id=s.id AND a.role='student' AND a.archived=0
        WHERE sa.teacher_id=? AND s.archived=0 ORDER BY s.name,a.login`, teacher);
    const sections = new Map();
    for (const row of students) {
        if (!sections.has(row.name)) sections.set(row.name, []);
        if (row.id) sections.get(row.name).push(`<a href="${href({ student: row.id, date })}">${esc(row.login)}</a>`);
    }
    let roster = "";
    if (query.has("offering")) {
        const offering = classes.find(o => o.id === id(query.get("offering")));
        if (!offering) fail(403, "Choose one of your assigned offerings.");
        const members = await all(db, `SELECT a.login,s.name FROM (${effectiveEnrollment("'"+date+"'")}) e
            JOIN accounts a ON a.id=e.student_id LEFT JOIN sections s ON s.id=a.section_id
            WHERE e.offering_id=? AND a.archived=0 ORDER BY a.login`, offering.id);
        roster = `<h3>${esc(offering.name)} · ${esc(offering.sections)} · ${date}</h3>
            <form method="get">${hidden("offering", offering.id)}<label>Attendance date <input type="date" name="date" value="${date}" required></label><button>Show roster</button></form>
            ${list(members.map(a => esc(a.login) + " · " + esc(a.name || "Individual enrollment")))}`;
    }
    return `<h2>My section rosters</h2>${[...sections].map(([name, people]) => `<h3>${esc(name)}</h3>${list(people)}`).join("") || "<p>No adviser assignments.</p>"}
        <h2>My class rosters</h2>${list(classes.map(o => `<a href="${href({ offering:o.id, date })}">${esc(o.name)} · ${esc(o.sections || "Individual offering")}</a>`))}${roster}`;
}

async function snapshot(db, teacher, studentId) {
    const student = await stmt(db, `SELECT a.id,a.login,a.section_id,s.name section FROM accounts a
        JOIN sections s ON s.id=a.section_id JOIN section_advisers sa ON sa.section_id=s.id
        WHERE a.id=? AND sa.teacher_id=? AND a.role='student' AND a.archived=0 AND s.archived=0`, studentId, teacher).first();
    if (!student) fail(403, "Choose a student in your advised section.");
    // Read only this student's timetable, other offerings of those subjects, and their seat counts.
    const relevant = `WITH relevant AS (SELECT id FROM offerings WHERE name COLLATE NOCASE IN
        (SELECT o.name FROM offerings o JOIN student_offerings e ON e.offering_id=o.id WHERE e.student_id=?
         UNION SELECT o.name FROM offerings o JOIN section_offerings so ON so.offering_id=o.id WHERE so.section_id=?)
         UNION SELECT to_offering_id FROM enrollment_switches WHERE student_id=?) `;
    const scoped = sql => stmt(db,relevant + sql, studentId, student.section_id, studentId);
    const reads = [
        stmt(db,"SELECT version FROM scheduling_revision WHERE id=1"),
        stmt(db,"SELECT teacher_id FROM section_advisers sa JOIN accounts a ON a.section_id=sa.section_id WHERE a.id=? AND a.archived=0 AND a.section_id=?",studentId,student.section_id),
        scoped(`SELECT o.*, (SELECT GROUP_CONCAT(s.name,', ') FROM sections s JOIN section_offerings so ON s.id=so.section_id WHERE so.offering_id=o.id AND s.archived=0) sections,
            (SELECT GROUP_CONCAT(a.login,', ') FROM accounts a JOIN teaching_assignments t ON t.teacher_id=a.id WHERE t.offering_id=o.id AND a.archived=0) teachers,
            (SELECT COUNT(*) FROM student_offerings e JOIN accounts a ON a.id=e.student_id WHERE e.offering_id=o.id AND a.archived=0) enrolled
            FROM offerings o JOIN relevant r ON r.id=o.id ORDER BY o.name,o.id`),
        scoped("SELECT m.* FROM meeting_periods m JOIN relevant r ON r.id=m.offering_id ORDER BY m.weekday,m.start_time"),
        scoped("SELECT c.* FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id JOIN relevant r ON r.id=m.offering_id"),
        scoped("SELECT m.* FROM makeup_meetings m JOIN relevant r ON r.id=m.offering_id"),
        scoped(`SELECT sw.*,EXISTS(SELECT 1 FROM student_offerings WHERE student_id=sw.student_id AND offering_id=sw.from_offering_id) source_member,
            EXISTS(SELECT 1 FROM student_offerings WHERE student_id=sw.student_id AND offering_id=sw.to_offering_id) dest_member
            FROM enrollment_switches sw JOIN accounts a ON a.id=sw.student_id WHERE a.archived=0 AND
            (from_offering_id IN relevant OR to_offering_id IN relevant)`),
        stmt(db,"SELECT * FROM semesters WHERE status='published'"),
        stmt(db,"SELECT date FROM school_closures"),
        stmt(db,"SELECT offering_id FROM student_offerings WHERE student_id=?",studentId),
        stmt(db,"SELECT offering_id FROM section_offerings WHERE section_id=?",student.section_id),
        stmt(db,"SELECT offering_id,mode FROM enrollment_adjustments WHERE student_id=?",studentId)
    ];
    const [rev, advisers, offerings, meetings, changes, makeups, switches, terms, closures, base, defaults, adjustments] =
        (await db.batch(reads)).map(response => response.results);
    if (!advisers.some(a => a.teacher_id === teacher)) fail(403, "Your adviser assignment has changed.");
    return { student, revision:rev[0].version, offerings, meetings, changes, makeups, switches, terms, closures:new Set(closures.map(c=>c.date)),
        base:new Set(base.map(e=>e.offering_id)), defaults:new Set(defaults.map(e=>e.offering_id)), adjustments };
}

function published(data, offering, date) {
    if (offering.semester_id) return data.terms.some(t => t.id === offering.semester_id && active(t,date));
    return !data.terms.some(t => active(t,date));
}
function attends(data, offering, date) {
    if (!published(data, offering, date)) return false;
    const changes = data.switches.filter(s => s.student_id === data.student.id && active(s,date));
    return changes.some(s => s.to_offering_id === offering.id) ||
        (data.base.has(offering.id) && !changes.some(s => s.from_offering_id === offering.id));
}
function occurrences(data, offering, date) {
    if (!published(data, offering, date)) return [];
    const rows = [];
    const closed = data.closures.has(date);
    for (const m of data.meetings.filter(m=>m.offering_id === offering.id)) {
        const changes = data.changes.filter(c => c.meeting_id === m.id);
        if (scheduledOn(m,date) && m.weekday === weekday(date) && !closed) {
            const c = changes.find(c=>c.original_date === date);
            if (!c || c.status === "normal" || c.status === "online") rows.push({...m, mode:c?.status === "online" ? "Online" : ""});
        }
        for (const c of changes.filter(c=>c.status === "moved" && c.new_date === date && !closed && scheduledOn(m,c.original_date))) rows.push(c);
    }
    return [...rows, ...data.makeups.filter(m=>m.offering_id === offering.id && m.date === date)];
}
function label(o) { return `${o.name} · ${o.sections || "Individual offering"}`; }
function slots(data, o, date) {
    return data.meetings.filter(m=>m.offering_id===o.id && scheduledOn(m,date)).map(m=>`${days[m.weekday]} ${m.start_time}–${m.end_time}`).join(", ") || "No recurring meetings";
}
function datesToCheck(data, start, end) {
    // Between boundaries, attendance and weekly meetings repeat. Check one full week
    // per interval, isolating every dated exception, so long switches stay bounded.
    const bounds = new Set([start]);
    const add = value => { if (value && value >= start && value <= end) bounds.add(value); };
    for (const meeting of data.meetings) add(meeting.effective_from);
    for (const row of [...data.terms, ...data.switches]) {
        add(row.start_date); add(shiftDate(row.end_date,1));
    }
    for (const date of [...data.closures,...data.makeups.map(m=>m.date),...data.changes.flatMap(c=>[c.original_date,c.new_date]).filter(Boolean)]) {
        add(date); add(shiftDate(date,1));
    }
    const dates = new Set();
    for (const first of bounds) for (let i=0;i<7;i++) {
        const date = shiftDate(first,i);
        if (date && date<=end) dates.add(date);
    }
    return [...dates].sort();
}
function evaluate(data, source, dest, start, end) {
    let seats = dest.capacity;
    const problems = new Set();
    const dates = datesToCheck(data,start,end);
    for (const date of dates) {
        if (!attends(data,source,date) || !published(data,dest,date) || attends(data,dest,date)) {
            problems.add("The source or receiving enrollment is unavailable for part of this period.");
            break;
        }
        if (dest.capacity != null) {
            let count = dest.enrolled;
            for (const s of data.switches.filter(s=>active(s,date))) {
                if (s.from_offering_id===dest.id && s.source_member) count--;
                if (s.to_offering_id===dest.id && !s.dest_member) count++;
            }
            seats = Math.min(seats,dest.capacity-count);
            if (seats<=0) problems.add("No seats available during the requested dates.");
        }
        const proposed = occurrences(data,dest,date);
        if (!proposed.length) continue;
        for (const other of data.offerings.filter(o=>o.id!==source.id && o.id!==dest.id && attends(data,o,date))) {
            const overlap = occurrences(data,other,date).find(row=>proposed.some(slot=>slot.start_time<row.end_time && row.start_time<slot.end_time));
            if (overlap) {
                problems.add(`Conflict with ${label(other)} on ${date}, ${overlap.start_time}–${overlap.end_time}.`);
                return {seats, problems:[...problems]};
            }
        }
    }
    return { seats, problems:[...problems] };
}

function week(data, start, proposal) {
    let result = "";
    for (let i=0;i<7;i++) {
        const date = shiftDate(mondayOf(start),i);
        const included = data.offerings.filter(o=>{
            if (proposal && active(proposal,date)) {
                if (o.id===proposal.from_offering_id) return false;
                if (o.id===proposal.to_offering_id) return true;
            }
            return attends(data,o,date);
        });
        const meetings = included.flatMap(o=>occurrences(data,o,date).map(m=>({...m,label:label(o),teachers:o.teachers})))
            .sort((a,b)=>a.start_time.localeCompare(b.start_time));
        result += `<li><strong>${days[i+1]} · ${date}</strong> ${meetings.length ? meetings.map(m=>esc(`${m.start_time}–${m.end_time} ${m.label} · ${m.teachers || "Unassigned teacher"} · ${m.mode || [m.building,m.room].filter(Boolean).join(", ")}`)).join("<br>") : "No classes"}</li>`;
    }
    return "<ul>"+result+"</ul>";
}

function switchWindow(data, params, source) {
    const start = params.get("start") || params.get("date") || campusToday();
    weekday(start);
    const term = data.terms.find(t=>source.semester_id===t.id && active(t,start));
    const end = params.get("end") || term?.end_date;
    if (!end) fail(400,"Choose an end date for a class without a published semester.");
    weekday(end);
    if (end < start) fail(400,"Choose an end date on or after the start.");
    return {start,end};
}
function alternatives(data, source) {
    return data.offerings.filter(o=>o.id !== source.id && o.sections && o.name.toLowerCase()===source.name.toLowerCase()
        && o.semester_id===source.semester_id);
}
function requestDetails(data, from, to, start, end) {
    const source = data.offerings.find(o=>o.id===from && data.base.has(from));
    const dest = source && alternatives(data,source).find(o=>o.id===to);
    if (!dest) fail(400,"Choose another published offering of the same subject.");
    if (data.switches.some(s=>s.student_id===data.student.id && s.start_date<=end && s.end_date>=start &&
        [s.from_offering_id,s.to_offering_id].some(i=>i===from || i===to))) {
        fail(409,"An individual switch already covers these dates.");
    }
    const {problems} = evaluate(data,source,dest,start,end);
    if (problems.length) fail(409,problems.join(" "));
    return {source,dest};
}

async function confirm(db, user, token) {
    const preview = await stmt(db,"SELECT * FROM switch_previews WHERE token=? AND adviser_id=? AND expires>?",token,user.id,Date.now()).first();
    if (!preview) fail(409,"Reopen the switch preview.");
    const data = await snapshot(db,user.id,preview.student_id);
    const {source,dest} = requestDetails(data,preview.from_offering_id,preview.to_offering_id,preview.start_date,preview.end_date);
    if (data.revision!==preview.revision) fail(409,"The timetable changed. Review a fresh preview.");
    const message = `${data.student.login} will attend ${label(dest)} in place of ${label(source)} from ${preview.start_date} through ${preview.end_date}.`;
    try {
        await db.batch([
            stmt(db,`INSERT INTO semester_edit_checks(valid) SELECT EXISTS(SELECT 1 FROM switch_previews p
                JOIN scheduling_revision r ON r.id=1 AND r.version=p.revision
                JOIN accounts student ON student.id=p.student_id AND student.role='student' AND student.archived=0
                JOIN section_advisers sa ON sa.section_id=student.section_id AND sa.teacher_id=p.adviser_id
                JOIN accounts staff ON staff.id=sa.teacher_id AND staff.role='teacher' AND staff.archived=0
                WHERE p.token=? AND p.adviser_id=? AND p.expires>?)`,token,user.id,Date.now()),
            stmt(db,`INSERT INTO enrollment_switches(student_id,from_offering_id,to_offering_id,start_date,end_date,adviser_id)
                SELECT student_id,from_offering_id,to_offering_id,start_date,end_date,adviser_id FROM switch_previews WHERE token=?`,token),
            stmt(db,`INSERT INTO schedule_notifications(account_id,message) SELECT ?,? UNION SELECT t.teacher_id,?
                FROM teaching_assignments t JOIN accounts a ON a.id=t.teacher_id AND a.archived=0 WHERE t.offering_id=?`,data.student.id,message,message,dest.id),
            stmt(db,"INSERT INTO schedule_history(actor,offering_id,student_id,message) VALUES(?,?,?,?)",user.login || String(user.id),dest.id,data.student.id,message),
            stmt(db,"DELETE FROM switch_previews WHERE token=?",token)
        ]);
    } catch (error) {
        if ([error.message,error.cause?.message].some(message => message?.includes("Semester settings changed"))) {
            fail(409,"The timetable changed. Review a fresh preview.");
        }
        throw error;
    }
    return `<p role="status">${esc(message)}</p><a href="${href({student:data.student.id,date:preview.start_date})}">View student timetable</a>`;
}

export async function handleEnrollment({db,user,url,form,csrf}) {
    if (user.role !== "teacher") fail(403,"Staff access required.");
    if (form && (!csrf || form.get("csrf") !== csrf)) fail(403,"Reopen the form.");
    const params = form || url.searchParams;
    if (form?.get("action")==="confirm") return confirm(db,user,form.get("token") || "");
    if (form && form.get("action")!=="preview") fail(400,"Choose a switch action.");
    if (!params.has("student") && !form) return landing(db,user.id,params);
    const studentId = id(params.get("student"));
    const data = await snapshot(db,user.id,studentId);
    if (form) {
        const from = id(params.get("from")), to = id(params.get("to"));
        const source = data.offerings.find(o=>o.id===from);
        if (!source) fail(400,"Choose a current subject.");
        const {start,end} = switchWindow(data,params,source);
        const {dest} = requestDetails(data,from,to,start,end);
        const token = randomUUID();
        await db.batch([
            stmt(db,"DELETE FROM switch_previews WHERE expires<=?",Date.now()),
            stmt(db,`INSERT INTO switch_previews(token,adviser_id,student_id,from_offering_id,to_offering_id,start_date,end_date,revision,expires)
                VALUES(?,?,?,?,?,?,?,?,?)`,token,user.id,studentId,from,to,start,end,data.revision,Date.now()+15*60_000)
        ]);
        const after = shiftDate(end,1);
        const next = after ? data.offerings.filter(o=>attends(data,o,after)).map(o=>esc(label(o))).join(", ") : "";
        return `<h2>Preview switch for ${esc(data.student.login)}</h2><p>${esc(label(source))} → ${esc(label(dest))} · ${start} through ${end}</p>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:1rem">
            <section><h3>Current week</h3>${week(data,start)}</section>
            <section><h3>Proposed week</h3>${week(data,start,{from_offering_id:from,to_offering_id:to,start_date:start,end_date:end})}</section></div>
            <h3>After the switch ends</h3><p>${esc(after || "")} · ${next || "No published classes"}</p>
            <p>Confirming updates both rosters and notifies the student and receiving teacher.</p>
            <form method="post" action="${path}">${hidden("action","confirm")}${hidden("token",token)}${hidden("csrf",csrf)}<button>Confirm switch</button></form>`;
    }
    const date = params.get("start") || params.get("date") || campusToday();
    weekday(date);
    const sources = data.offerings.filter(o=>data.base.has(o.id) && published(data,o,date));
    const source = sources.find(o=>o.id===Number(params.get("from")));
    const studentSwitches = data.switches.filter(s=>s.student_id===studentId);
    const name = i => { const o = data.offerings.find(o=>o.id===i); return o ? label(o) : "Offering #"+i; };
    const fieldId = hidden("student",studentId);
    let results = "";
    if (params.has("from")) {
        if (!source) fail(400,"Choose a subject available on the start date.");
        const {start,end} = switchWindow(data,params,source);
        results = `<h3>Other sections for ${esc(source.name)}</h3>`+list(alternatives(data,source).map(dest=>{
            const {seats,problems} = evaluate(data,source,dest,start,end);
            return `<strong>${esc(label(dest))}</strong> · ${esc(dest.teachers || "Unassigned teacher")} · ${esc(slots(data,dest,start))}
                · ${seats==null ? "Unlimited seats" : Math.max(0,seats)+" seats available"}
                ${problems.length ? "<p>"+problems.map(esc).join(" ")+"</p>" :
                    `<form action="${path}" method="post">${fieldId}${hidden("from",source.id)}${hidden("to",dest.id)}${hidden("start",start)}${hidden("end",end)}${hidden("csrf",csrf)}${hidden("action","preview")}<button>Preview switch</button></form>`}`;
        }));
    }
    return `<a href="${path}">All rosters</a><h2>${esc(data.student.login)} · ${esc(data.student.section)}</h2>
        <form method="get">${fieldId}<label>Week containing <input type="date" name="date" value="${date}" required></label><button>View week</button></form>
        <h3>Section timetable</h3>${list(data.offerings.filter(o=>data.defaults.has(o.id) && published(data,o,date)).map(o=>esc(label(o)+" · "+slots(data,o,date))))}
        <h3>Individual changes</h3>${list([...data.adjustments.map(a=>esc(a.mode+" · "+name(a.offering_id))),...studentSwitches.map(s=>esc(`${name(s.from_offering_id)} → ${name(s.to_offering_id)} · ${s.start_date} through ${s.end_date}`))])}
        <h3>Student timetable</h3>${week(data,date)}
        <h3>Find another section</h3><form method="get">${fieldId}<label>Subject <select name="from" required>${sources.map(o=>`<option value="${o.id}" ${o.id===source?.id?"selected":""}>${esc(label(o))}</option>`).join("")}</select></label>
        <label>Start date <input type="date" name="start" value="${date}" required></label>
        <label>End date (leave blank for the rest of a published semester) <input type="date" name="end" value="${esc(params.get("end"))}"></label>
        <button>Find offerings</button></form>${results}`;
}
