import { guardAdminWrite } from "../cloudflare/admin-access.mjs";
import { campusToday, esc, fail, intField, weekday } from "./timetable-view.mjs";
import { effectiveEnrollment } from "./student-week.mjs";
import { meetingImpact } from "./meeting-impact.mjs";

const hidden = (key,value) => '<input type="hidden" name="'+esc(key)+'" value="'+esc(value)+'">';
const input = (label,key,type="text",value="",required=true) => '<label>'+esc(label)+'<input '+(required?"required ":"")+'name="'+key+'" type="'+type+'" value="'+esc(value)+'"></label>';
const select = (label,key,rows,current) => '<label>'+label+'<select required name="'+key+'">'+rows.map(row => '<option value="'+row.id+'"'+(row.id===current?' selected':'')+'>'+esc(row.name ?? row.login)+'</option>').join('')+'</select></label>';
const post = (ctx,action,fields,label) => '<form method="post" action="'+esc(ctx.url.pathname)+'">'+hidden('csrf',ctx.csrf)+hidden('action',action)+fields+'<button>'+esc(label)+'</button></form>';
const list = (rows,format) => '<ul>'+rows.map(row => '<li>'+format(row)+'</li>').join('')+'</ul>';
const stmt = (db,sql,...args) => db.prepare(sql).bind(...args);
const guard = (db,test,...args) => stmt(db,'INSERT INTO semester_edit_checks(valid) SELECT ('+test+')',...args);
const id = (form,key) => intField(form.get(key),1,'Choose a valid '+key.replaceAll('_',' ')+'.');
function word(form,key) {
    const value = form.get(key)?.trim();
    if (!value || value.length>200 || /[\x00-\x1f\x7f]/.test(value)) fail(400,'Enter a valid '+key.replaceAll('_',' ')+'.');
    return value;
}
function day(form,key) {
    const value = form.get(key);
    weekday(value);
    return value;
}
function teacherOnly(ctx) { return ctx.user.role==='teacher'; }
function actorId(ctx) { return ctx.user.accountId ?? ctx.user.id; }
async function commit(ctx,...steps) {
    const {db,user} = ctx;
    const check = user.email && user.accountId ? guardAdminWrite(db,user) :
        guard(db,'EXISTS(SELECT 1 FROM accounts WHERE id=? AND role=? AND archived=0)',actorId(ctx),user.role);
    try { await db.batch([check,...steps]); }
    catch (error) {
        const message = String(error.cause?.message ?? error.message);
        if (/admin_write_authorized/.test(message)) fail(403,'Administrator access required.');
        if (/Semester settings changed|Published semesters overlap|UNIQUE constraint|FOREIGN KEY/.test(message))
            fail(409,'This schedule changed or overlaps an existing record. Reopen the form.');
        throw error;
    }
}
function history(ctx,message,offering=null) {
    return stmt(ctx.db,'INSERT INTO schedule_history(actor,offering_id,message) VALUES(?,?,?)',ctx.user.email ?? ctx.user.login ?? String(actorId(ctx)),offering,message);
}
function verify(ctx,teacher=false) {
    if (!ctx.user || !(teacher ? teacherOnly(ctx) : ['admin','owner'].includes(ctx.user.role))) fail(403,'Staff assignment required.');
    if (ctx.form && (!ctx.csrf || ctx.form.get('csrf')!==ctx.csrf)) fail(403,'Reopen the form and try again.');
}
async function review(ctx,summary,details,conflicts,snapshot) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([summary,details,snapshot])));
    const token = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    if (ctx.form.has('confirmation')) {
        if (ctx.form.get('confirmation')!==token || conflicts.length) fail(409,'The schedule or its attendees changed. Preview again.');
        return null;
    }
    const fields = [...ctx.form].filter(([key])=>!['csrf','action','confirmation'].includes(key)).map(([k,v])=>hidden(k,v)).join('');
    return '<section class="panel"><h2>Review schedule change</h2><p>'+esc(summary)+'</p>'+details+
        (conflicts.length ? '<h3>Resolve conflicts before publishing</h3>'+list(conflicts,esc) :
            post(ctx,ctx.form.get('action'),fields+hidden('confirmation',token),'Confirm change'))+'</section>';
}

const semesterMeetings = `WITH RECURSIVE term AS (SELECT * FROM semesters WHERE id=?),
days(date) AS (SELECT start_date FROM term UNION ALL SELECT date(days.date,'+1 day') FROM days,term WHERE days.date<term.end_date),
slots AS (
 SELECT m.id AS slot,o.id AS offering,d.date,m.start_time,m.end_time,
    CASE WHEN c.status='online' THEN '' ELSE m.building END AS building,
    CASE WHEN c.status='online' THEN '' ELSE m.room END AS room
 FROM days d JOIN meetings m ON m.weekday=(CAST(strftime('%w',d.date) AS INTEGER)+6)%7+1
 JOIN offerings o ON o.id=m.offering_id JOIN term ON term.id=o.semester_id
 LEFT JOIN meeting_changes c ON c.meeting_id=m.id AND c.original_date=d.date
 WHERE coalesce(c.status,'normal') IN ('normal','online')
 UNION ALL SELECT m.id,o.id,c.new_date,c.start_time,c.end_time,c.building,c.room
 FROM meeting_changes c JOIN meetings m ON m.id=c.meeting_id JOIN offerings o ON o.id=m.offering_id
 JOIN term ON term.id=o.semester_id WHERE c.status='moved' AND c.new_date BETWEEN term.start_date AND term.end_date
 UNION ALL SELECT -k.id,o.id,k.date,k.start_time,k.end_time,k.building,k.room FROM makeup_meetings k
 JOIN offerings o ON o.id=k.offering_id JOIN term ON term.id=o.semester_id WHERE k.date BETWEEN term.start_date AND term.end_date
), live AS (SELECT * FROM slots WHERE date NOT IN (SELECT date FROM school_closures)),
pairs AS (SELECT a.offering AS a,b.offering AS b,a.date,a.start_time,
 a.room<>'' AND lower(trim(a.room))=lower(trim(b.room)) AND lower(trim(a.building))=lower(trim(b.building)) AS room,
 EXISTS(SELECT 1 FROM teaching_assignments t JOIN teaching_assignments u USING(teacher_id)
        WHERE t.offering_id=a.offering AND u.offering_id=b.offering) AS teacher,
 EXISTS(SELECT 1 FROM student_offerings s JOIN student_offerings u USING(student_id)
        WHERE s.offering_id=a.offering AND u.offering_id=b.offering) AS student
 FROM live a JOIN live b ON a.slot<b.slot AND a.date=b.date AND a.start_time<b.end_time AND b.start_time<a.end_time)
SELECT o.name AS first,p.name AS second,pairs.* FROM pairs JOIN offerings o ON o.id=a JOIN offerings p ON p.id=b
WHERE room OR teacher OR student ORDER BY date,start_time,a,b`;

async function publish(ctx) {
    const {db,form} = ctx, semester=id(form,'semester_id');
    const term = await stmt(db,"SELECT * FROM semesters WHERE id=? AND status='draft'",semester).first();
    if (!term) fail(409,'Choose a draft semester.');
    const config = `SELECT o.id,o.name,o.capacity,
        (SELECT count(*) FROM meetings m WHERE m.offering_id=o.id) AS meetings,
        (SELECT count(*) FROM teaching_assignments t JOIN accounts a ON a.id=t.teacher_id AND a.archived=0 WHERE t.offering_id=o.id) AS teachers,
        (SELECT count(*) FROM student_offerings s WHERE s.offering_id=o.id) AS enrolled FROM offerings o WHERE o.semester_id=? ORDER BY o.id`;
    const audience = `SELECT DISTINCT a.id,a.login FROM accounts a JOIN student_offerings e ON e.student_id=a.id
        JOIN offerings o ON e.offering_id=o.id WHERE a.archived=0 AND (o.semester_id=? OR o.semester_id IS NULL) ORDER BY a.id`;
    const [catalog,overlaps,people,clashes] = await db.batch([
        stmt(db,config,semester),stmt(db,"SELECT name FROM semesters WHERE status='published' AND start_date<=? AND end_date>=?",term.end_date,term.start_date),
        stmt(db,audience,semester),stmt(db,semesterMeetings,semester)]);
    const conflicts = overlaps.results.map(r=>'Overlaps published semester '+r.name+'.');
    if (!catalog.results.length) conflicts.push('Add an offering before publication.');
    for (const r of catalog.results) {
        if (!r.meetings || !r.teachers) conflicts.push(r.name+' requires a recurring meeting and an active teacher.');
        if (r.capacity && r.enrolled>r.capacity) conflicts.push(r.name+' has more students than seats.');
    }
    for (const r of clashes.results.slice(0,40)) conflicts.push([r.room?'Room':'',r.teacher?'Teacher':'',r.student?'Student':''].filter(Boolean).join(', ')+' conflict: '+r.first+' and '+r.second+' on '+r.date+' at '+r.start_time+'.');
    const message=term.name+' timetable published for '+term.start_date+' through '+term.end_date+'.';
    const result=await review(ctx,message,'<p>Weekly timetable for '+people.results.length+' students.</p>'+list(catalog.results,r=>esc(r.name)+' · '+r.enrolled+' students'),conflicts,[catalog.results,people.results]);
    if (result) return result;
    await commit(ctx,guard(db,"EXISTS(SELECT 1 FROM semesters WHERE id=? AND status='draft')",semester),
        guard(db,'NOT EXISTS('+semesterMeetings+')',semester),
        guard(db,'EXISTS(SELECT 1 FROM ('+config+')) AND NOT EXISTS(SELECT 1 FROM ('+config+') WHERE teachers=0 OR meetings=0 OR enrolled>capacity)',semester,semester),
        stmt(db,"UPDATE semesters SET status='published' WHERE id=?",semester),
        stmt(db,'INSERT INTO schedule_notifications(account_id,message) SELECT id,? FROM ('+audience+')',message,semester),history(ctx,message));
    return '<p role="status">'+esc(message)+'</p>';
}
const offeringCatalog = `SELECT o.*,s.status,s.start_date,s.end_date,s.name AS term_name,
    (SELECT group_concat(x.name,', ') FROM sections x JOIN section_offerings so ON so.section_id=x.id WHERE so.offering_id=o.id) AS sections,
    (SELECT group_concat(a.login,', ') FROM accounts a JOIN teaching_assignments t ON t.teacher_id=a.id WHERE t.offering_id=o.id) AS teachers
    FROM offerings o LEFT JOIN semesters s ON s.id=o.semester_id`;
const describe = o => o.name+' · '+(o.sections || 'Individual enrollment')+' · '+(o.term_name || 'Existing timetable')+' (#'+o.id+')';
function makeupFields(ctx,offerings) {
    if (!offerings.length) return '<p>No assigned offerings.</p>';
    return post(ctx,'makeup',select('Offering','offering_id',offerings.map(o=>({...o,name:describe(o)})))+
        input('Makeup date','date','date')+input('Starts','start_time','time')+input('Ends','end_time','time')+
        input('Building','building')+input('Room','room'),'Preview makeup');
}
async function makeup(ctx) {
    const {db,form}=ctx, offering=id(form,'offering_id'), date=day(form,'date');
    const access=teacherOnly(ctx) ? ' AND EXISTS(SELECT 1 FROM teaching_assignments WHERE offering_id=o.id AND teacher_id=?)' : '';
    const args=teacherOnly(ctx) ? [offering,actorId(ctx)] : [offering];
    const query=offeringCatalog+' WHERE o.id=?'+access;
    const o=await stmt(db,query,...args).first();
    if (!o) fail(403,'This offering is unavailable.');
    const start=form.get('start_time'),end=form.get('end_time');
    const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(start)||!time.test(end)||end<=start) fail(400,'Enter a valid meeting time.');
    const building=word(form,'building'),room=word(form,'room');
    const impact=meetingImpact({offeringId:offering,date,start,end,building,room});
    const available=`NOT EXISTS(SELECT 1 FROM school_closures WHERE date=?) AND
        EXISTS(SELECT 1 FROM offerings o LEFT JOIN semesters s ON s.id=o.semester_id WHERE o.id=? AND
        (o.semester_id IS NULL AND NOT EXISTS(SELECT 1 FROM semesters z WHERE z.status='published' AND ? BETWEEN z.start_date AND z.end_date)
        OR ? BETWEEN s.start_date AND s.end_date))`;
    const dates=[date,offering,date,date];
    if (!(await stmt(db,'SELECT '+available+' AS allowed',...dates).first()).allowed) fail(409,'Choose an open date within this offering’s timetable.');
    const rows=(await stmt(db,impact.sql,...impact.args).all()).results;
    const conflicts=rows.filter(r=>r.kind!=='affected').map(r=>r.kind+' conflict with '+r.name+' on '+r.date+' at '+r.start_time+'–'+r.end_time);
    const attendees=rows.filter(r=>r.kind==='affected');
    const message=o.name+' makeup on '+date+' from '+start+' to '+end+' in '+building+', '+room+'.';
    const result=await review(ctx,message,'<p>One occurrence · '+esc(describe(o))+' · '+esc(o.teachers || 'No teacher assigned')+'</p><p>Affected students: '+(attendees.map(r=>esc(r.name)).join(', ') || 'None')+'</p>',conflicts,rows);
    if (result) return result;
    await commit(ctx,guard(db,'EXISTS('+query+')',...args),guard(db,available,...dates),
        guard(db,"NOT EXISTS(SELECT 1 FROM ("+impact.sql+") WHERE kind<>'affected')",...impact.args),
        stmt(db,'INSERT INTO schedule_notifications(account_id,message) SELECT student_id,? FROM ('+impact.sql+") WHERE kind='affected'",message,...impact.args),
        stmt(db,'INSERT INTO makeup_meetings(offering_id,date,start_time,end_time,building,room) VALUES(?,?,?,?,?,?)',offering,date,start,end,building,room),
        history(ctx,message,offering));
    return '<p role="status">'+esc(message)+'</p>';
}
async function closure(ctx) {
    const {db,form}=ctx,date=day(form,'date'),reason=word(form,'reason');
    const people=`WITH d(date) AS (VALUES(?)), cancelled_slots AS (
        SELECT DISTINCT o.id,o.name FROM d JOIN meetings m ON m.weekday=1+(CAST(strftime('%w',d.date) AS INTEGER)+6)%7
        JOIN offerings o ON o.id=m.offering_id LEFT JOIN meeting_changes c ON c.meeting_id=m.id AND c.original_date=d.date
        WHERE coalesce(c.status,'normal') IN ('normal','online')
        UNION SELECT o.id,o.name FROM d JOIN meeting_changes c ON c.new_date=d.date AND c.status='moved'
        JOIN meetings m ON m.id=c.meeting_id JOIN offerings o ON o.id=m.offering_id)
        SELECT slots.name,a.id,a.login FROM cancelled_slots slots,d JOIN accounts a ON
        EXISTS(SELECT 1 FROM (${effectiveEnrollment('d.date')}) e WHERE e.offering_id=slots.id AND e.student_id=a.id)
        ORDER BY slots.name,a.id`;
    const rows=(await stmt(db,people,date).all()).results;
    const message='School closure on '+date+' · '+reason+'.';
    const result=await review(ctx,message,'<p>One date. Regular classes are suspended. Previously published makeup sessions remain on the calendar.</p>'+
        list(rows,r=>esc(r.name)+' · '+esc(r.login)),[],rows);
    if (result) return result;
    await commit(ctx,stmt(db,'INSERT INTO school_closures(date,reason) VALUES(?,?)',date,reason),
        stmt(db,"INSERT INTO schedule_notifications(account_id,message) SELECT DISTINCT id,name || ' · ' || ? FROM ("+people+')',message,date),history(ctx,message));
    return '<p role="status">'+esc(message)+'</p>';
}

async function assignment(ctx) {
    const {db,form}=ctx, offering=id(form,'offering_id'), teacher=id(form,'teacher_id');
    const capacity=form.get('capacity')?.trim() ? id(form,'capacity') : null;
    const o=await stmt(db,offeringCatalog+' WHERE o.id=?',offering).first();
    const account=await stmt(db,"SELECT login FROM accounts WHERE id=? AND role='teacher' AND archived=0",teacher).first();
    if (!o||!account) fail(400,'Choose an available offering and teacher.');
    const firstDate=o.start_date && o.start_date>campusToday() ? o.start_date : campusToday();
    const meetings=(await stmt(db,'SELECT * FROM meetings WHERE offering_id=? ORDER BY id',offering).all()).results;
    const checks=meetings.map(m=>meetingImpact({offeringId:offering,meetingId:m.id,teacherId:teacher,date:firstDate,weekday:m.weekday,
        start:m.start_time,end:m.end_time,building:m.building,room:m.room}));
    const rows=[];
    for (const q of checks) rows.push(...(await stmt(db,q.sql,...q.args).all()).results);
    const conflicts=rows.filter(r=>r.kind==='teacher').map(r=>'Teacher conflict with '+r.name+' on '+r.date+' at '+r.start_time+'.');
    const peakQuery=`WITH d(day) AS (VALUES(?) UNION SELECT start_date FROM enrollment_switches WHERE to_offering_id=?
        UNION SELECT date(end_date,'+1 day') FROM enrollment_switches WHERE from_offering_id=?)
        SELECT max((SELECT count(*) FROM (${effectiveEnrollment('d.day')}) e WHERE e.offering_id=?)) peak FROM d WHERE d.day>=?`;
    const peakArgs=[firstDate,offering,offering,offering,firstDate];
    const base=(await stmt(db,'SELECT count(*) AS n FROM student_offerings WHERE offering_id=?',offering).first()).n;
    const peak=(await stmt(db,peakQuery,...peakArgs).first()).peak;
    if (capacity!==null && capacity<Math.max(base,peak)) conflicts.push('Capacity is below the enrolled student count.');
    const names=[...new Set(rows.filter(r=>r.kind==='affected').map(r=>r.name))];
    const message=describe(o)+' · Teacher: '+account.login+' · Capacity: '+(capacity ?? 'unlimited')+'.';
    const result=await review(ctx,message,'<p>Recurring assignment · effective '+esc(firstDate)+'</p><p>Affected students: '+(names.map(esc).join(', ')||'None')+'</p>',conflicts,[o.teachers,o.capacity,rows,base,peak]);
    if (result) return result;
    const steps=[guard(db,'EXISTS(SELECT 1 FROM accounts WHERE id=? AND role=\'teacher\' AND archived=0)',teacher),
        guard(db,'EXISTS(SELECT 1 FROM ('+offeringCatalog+') WHERE id=? AND teachers IS ? AND capacity IS ?)',offering,o.teachers,o.capacity)];
    if (capacity!==null) steps.push(guard(db,'(SELECT count(*) FROM student_offerings WHERE offering_id=?)<=? AND coalesce(('+peakQuery+'),0)<=?',offering,capacity,...peakArgs,capacity));
    for (const q of checks) steps.push(guard(db,"NOT EXISTS(SELECT 1 FROM ("+q.sql+") WHERE kind='teacher')",...q.args));
    steps.push(stmt(db,'DELETE FROM teaching_assignments WHERE offering_id=?',offering),
        stmt(db,'INSERT INTO teaching_assignments(teacher_id,offering_id) VALUES(?,?)',teacher,offering),
        stmt(db,'UPDATE offerings SET capacity=? WHERE id=?',capacity,offering),
        history(ctx,message,offering));
    const affected=[...new Set(rows.filter(r=>r.kind==='affected').map(r=>r.student_id))];
    steps.push(stmt(db,'INSERT INTO schedule_notifications(account_id,message) SELECT value,? FROM json_each(?)',message+' Effective '+firstDate+'.',JSON.stringify(affected)));
    await commit(ctx,...steps);
    return '<p role="status">'+esc(message)+'</p>';
}
async function edit(ctx) {
    const {db,form}=ctx;
    switch(form.get('action')) {
        case 'draft': {
            const name=word(form,'name'),start=day(form,'start_date'),end=day(form,'end_date');
            if (end<start) fail(400,'Semester end must follow its start.');
            await commit(ctx,stmt(db,'INSERT INTO semesters(name,start_date,end_date) VALUES(?,?,?)',name,start,end),history(ctx,'Created draft '+name+' for '+start+' through '+end+'.'));
            return '<p role="status">Draft semester created.</p>';
        }
        case 'draft-offering': {
            const name=word(form,'name'),section=id(form,'section_id'),term=id(form,'semester_id');
            await commit(ctx,guard(db,"EXISTS(SELECT 1 FROM semesters WHERE id=? AND status='draft') AND EXISTS(SELECT 1 FROM sections WHERE id=? AND archived=0)",term,section),
                stmt(db,'INSERT INTO offerings(name,semester_id) VALUES(?,?)',name,term),
                stmt(db,'INSERT INTO section_offerings(section_id,offering_id) VALUES(?,last_insert_rowid())',section),
                history(ctx,'Added '+name+' to semester draft #'+term+' for section #'+section+'.'));
            return '<p role="status">Draft offering added. Assign its teacher and add its recurring meetings in Schedules.</p>';
        }
        case 'adviser': {
            const section=id(form,'section_id'),teacher=id(form,'teacher_id');
            const previous=form.get('previous') ? id(form,'previous') : null;
            await commit(ctx,guard(db,"EXISTS(SELECT 1 FROM accounts WHERE id=? AND archived=0 AND role='teacher') AND EXISTS(SELECT 1 FROM sections WHERE id=? AND archived=0) AND (SELECT teacher_id FROM section_advisers WHERE section_id=?) IS ?",teacher,section,section,previous),
                stmt(db,'INSERT INTO section_advisers(section_id,teacher_id) VALUES(?,?) ON CONFLICT(section_id) DO UPDATE SET teacher_id=excluded.teacher_id',section,teacher),
                history(ctx,'Assigned teacher #'+teacher+' as adviser for section #'+section+'.'));
            return '<p role="status">Section adviser assigned.</p>';
        }
        case 'publish': return publish(ctx);
        case 'closure': return closure(ctx);
        case 'makeup': return makeup(ctx);
        case 'assignment': return assignment(ctx);
        default: fail(400,'Unknown semester action.');
    }
}
export async function handleMakeup(ctx) {
    verify(ctx,true);
    if (ctx.form) {
        if (ctx.form.get('action')!=='makeup') fail(403,'Assigned makeup sessions only.');
        return makeup(ctx);
    }
    const offerings=(await stmt(ctx.db,offeringCatalog+' WHERE EXISTS(SELECT 1 FROM teaching_assignments WHERE offering_id=o.id AND teacher_id=?) ORDER BY o.name,o.id',actorId(ctx)).all()).results;
    return '<section class="panel"><h2>Makeup session</h2>'+makeupFields(ctx,offerings)+'</section>';
}
export async function handleSemesterAdmin(ctx) {
    verify(ctx);
    if (ctx.form) return edit(ctx);
    const {db}=ctx;
    const [terms,sections,teachers,offerings,closures,makeups,historyRows]=await db.batch([
        db.prepare('SELECT * FROM semesters ORDER BY start_date DESC,id'),
        db.prepare('SELECT s.id,s.name,a.teacher_id FROM sections s LEFT JOIN section_advisers a ON a.section_id=s.id WHERE archived=0 ORDER BY name'),
        db.prepare("SELECT id,login FROM accounts WHERE role='teacher' AND archived=0 ORDER BY login"),
        db.prepare(offeringCatalog+' ORDER BY o.name,o.id'),
        db.prepare('SELECT * FROM school_closures ORDER BY date DESC'),
        db.prepare('SELECT k.*,o.name FROM makeup_meetings k JOIN offerings o ON o.id=k.offering_id ORDER BY date DESC,start_time'),
        db.prepare('SELECT * FROM schedule_history ORDER BY id DESC LIMIT 100')]);
    const draftForm=post(ctx,'draft',input('Semester name','name')+input('First date','start_date','date')+input('Last date','end_date','date'),'Create draft');
    const semesters=terms.results.map(t=>'<article><h3>'+esc(t.name)+'</h3><p>'+esc(t.start_date)+' – '+esc(t.end_date)+' · '+esc(t.status)+'</p>'+
        list(offerings.results.filter(o=>o.semester_id===t.id),o=>esc(describe(o))+' · '+esc(o.teachers || 'Needs teacher'))+
        (t.status==='draft' ? post(ctx,'draft-offering',hidden('semester_id',t.id)+select('Section','section_id',sections.results)+input('Subject name','name'),'Add draft offering')+
        post(ctx,'publish',hidden('semester_id',t.id),'Preview publication') : '')+'</article>').join('');
    const advisers=sections.results.map(s=>'<h3>'+esc(s.name)+'</h3>'+
        post(ctx,'adviser',hidden('section_id',s.id)+hidden('previous',s.teacher_id)+select('Adviser','teacher_id',teachers.results,s.teacher_id),'Assign adviser')).join('');
    const assignments=offerings.results.map(o=>'<details><summary>'+esc(describe(o))+'</summary><p>Teacher: '+esc(o.teachers || 'Unassigned')+
        ' · Capacity: '+esc(o.capacity ?? 'Unlimited')+'</p>'+post(ctx,'assignment',hidden('offering_id',o.id)+select('Teacher','teacher_id',teachers.results,teachers.results.find(t=>t.login===o.teachers)?.id)+
        input('Seats (blank for unlimited)','capacity','number',o.capacity,false),'Preview assignment')+'</details>').join('');
    return '<section class="panel"><h2>Semesters</h2>'+semesters+draftForm+'</section>'+
        '<section class="panel"><h2>Section advisers</h2>'+advisers+'</section>'+
        '<section class="panel"><h2>Offering teachers and seats</h2>'+assignments+'</section>'+
        '<section class="panel"><h2>School calendar</h2>'+list(closures.results,r=>esc(r.date)+' · '+esc(r.reason))+
        post(ctx,'closure',input('Closure date','date','date')+input('Reason','reason'),'Preview closure')+
        '<h3>Makeup sessions</h3>'+list(makeups.results,r=>esc(r.name)+' · '+esc(r.date)+' '+esc(r.start_time)+'–'+esc(r.end_time)+' · '+esc(r.building)+' '+esc(r.room))+
        makeupFields(ctx,offerings.results)+'</section><section class="panel"><h2>Schedule change history</h2>'+
        list(historyRows.results,r=>esc(r.created_at)+' · '+esc(r.actor)+' · '+esc(r.message))+'</section>';
}
