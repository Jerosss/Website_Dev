import { esc, fail, intField } from "./timetable-view.mjs";

function message(form, field) {
    const value = String(form.get(field) || "").trim();
    if (!value || value.length > 2000) fail(400,"Enter a message of up to 2,000 characters.");
    return value;
}
export async function historyList(db, teacherId = null) {
    const scope = teacherId === null ? "" : `WHERE EXISTS (SELECT 1 FROM teaching_assignments ta
        WHERE ta.teacher_id=? AND ta.offering_id=h.offering_id) OR EXISTS (
        SELECT 1 FROM accounts s JOIN section_advisers a ON a.section_id=s.section_id
        WHERE s.id=h.student_id AND a.teacher_id=?)`;
    const query = db.prepare(`SELECT h.*,s.login student,o.name offering FROM schedule_history h
        LEFT JOIN accounts s ON s.id=h.student_id LEFT JOIN offerings o ON o.id=h.offering_id
        ${scope} ORDER BY h.id DESC`);
    const {results} = await (teacherId===null ? query : query.bind(teacherId,teacherId)).all();
    return '<section class="panel"><h2>Schedule change history</h2>'+ (results.length ? '<ul>'+results.map(h =>
        `<li>${esc(h.created_at)} UTC · ${esc(h.actor)} · ${esc([h.offering,h.student].filter(Boolean).join(" / "))} ${esc(h.message)}</li>`).join("")+'</ul>' : '<p>No changes recorded.</p>')+'</section>';
}
export async function handleSupport({db,user,form,csrf}) {
    const student = user.role === "student";
    if (!student && user.role !== "teacher") fail(403,"Campus account required.");
    if (form) {
        if (student && form.get("action") === "report") {
            const description = message(form,"description");
            const [result] = await db.batch([
                db.prepare(`INSERT INTO timetable_issues(student_id,section_id,description)
                    SELECT s.id,s.section_id,? FROM accounts s JOIN section_advisers a ON a.section_id=s.section_id
                    JOIN accounts teacher ON teacher.id=a.teacher_id AND teacher.archived=0 AND teacher.role='teacher'
                    WHERE s.id=? AND s.archived=0 AND s.role='student'`).bind(description,user.id),
                db.prepare(`INSERT INTO schedule_notifications(account_id,message)
                    SELECT a.teacher_id,'New timetable report from '||s.login||': '||? FROM accounts s
                    JOIN section_advisers a ON a.section_id=s.section_id WHERE s.id=? AND changes()=1`).bind(description,user.id)
            ]);
            if (!result.meta.changes) fail(409,"Your section needs an active adviser before a report can be sent.");
        } else if (!student && form.get("action") === "respond") {
            const id = intField(form.get("issue_id"),1,"Choose a report.");
            const version = intField(form.get("version"),0,"Reopen the report.");
            const status = form.get("status");
            if (!["In progress","Resolved"].includes(status)) fail(400,"Choose a report status.");
            const response = message(form,"response");
            const scope = "section_id IN (SELECT section_id FROM section_advisers WHERE teacher_id=?)";
            const [result] = await db.batch([
                db.prepare(`UPDATE timetable_issues SET response=?,status=?,responded_by=?,version=version+1
                  WHERE id=? AND version=? AND ${scope}`).bind(response,status,user.id,id,version,user.id),
                db.prepare(`INSERT INTO schedule_notifications(account_id,message) SELECT student_id,
                    'Timetable report #'||id||' ('||status||'): '||response FROM timetable_issues WHERE id=? AND changes()=1`).bind(id)
            ]);
            if (!result.meta.changes) {
                if (!await db.prepare("SELECT id FROM timetable_issues WHERE id=? AND "+scope).bind(id,user.id).first())
                    fail(403,"Only the section adviser can respond.");
                fail(409,"Another response was saved. Reopen the report.");
            }
        } else fail(403,"This account cannot perform that action.");
    }
    const [updates,issues] = await db.batch([
        db.prepare("SELECT message,created_at FROM schedule_notifications WHERE account_id=? ORDER BY id DESC").bind(user.id),
        db.prepare(`SELECT i.*,s.login FROM timetable_issues i JOIN accounts s ON s.id=i.student_id
          WHERE ${student ? 'i.student_id=?' : 'i.section_id IN (SELECT section_id FROM section_advisers WHERE teacher_id=?)'} ORDER BY i.id DESC`).bind(user.id)
    ]);
    const token = `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
    const report = `<form method="post" class="change-form">${token}<input type="hidden" name="action" value="report">
        <label>Describe the timetable issue<textarea name="description" required maxlength="2000"></textarea></label>
        <button class="button">Send to section adviser</button></form>`;
    const items = issues.results.map(i=>`<article><h3>Report #${i.id} · ${esc(i.status)}</h3>
        <p>${esc(i.login)} · ${esc(i.created_at)} UTC</p><p>${esc(i.description)}</p>${i.response ? '<p>Adviser response · '+esc(i.response)+'</p>' : ''}
        ${student ? '' : `<form method="post" class="change-form">${token}<input type="hidden" name="action" value="respond">
          <input type="hidden" name="issue_id" value="${i.id}"><input type="hidden" name="version" value="${i.version}">
          <label>Status<select name="status"><option>In progress</option><option>Resolved</option></select></label>
          <label>Response<textarea name="response" required maxlength="2000"></textarea></label><button class="button">Send response</button></form>`}</article>`);
    return `<section class="panel"><h2>Schedule updates</h2>${updates.results.length ?
        '<ul>'+updates.results.map(n=>`<li>${esc(n.created_at)} UTC · ${esc(n.message)}</li>`).join('')+'</ul>' : '<p>No updates.</p>'}</section>
        <section class="panel"><h2>Timetable reports</h2>${student ? report : ''}${items.join('') || '<p>No reports.</p>'}</section>
        ${student ? '' : await historyList(db,user.id)}`;
}
