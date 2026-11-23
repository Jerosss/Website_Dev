import assert from "node:assert/strict";
import test from "node:test";
import {createTestD1} from "../cloudflare/testing/d1-test-database.mjs";
import {handleSemesterAdmin,handleMakeup} from "./semester-admin.mjs";
import {studentWeek} from "./student-week.mjs";

function setup(t) {
    const {sqlite,db}=createTestD1();
    t.after(()=>sqlite.close());
    sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash,tailscale_login) VALUES(1,'admin','admin','x','test');
        INSERT INTO accounts(id,login,role,password_hash) VALUES(2,'river','teacher','x'),(3,'other','teacher','x');
        INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES(4,'student','student','x',1)`);
    const ctx={db,user:{id:1,role:'admin',login:'admin'},url:new URL('https://school.example/semester-settings'),csrf:'secret'};
    const run=(fields,actor=ctx.user,handler=handleSemesterAdmin)=>handler({...ctx,user:actor,form:fields ? new URLSearchParams({csrf:ctx.csrf,...fields}) : null});
    const preview=async(fields,actor,handler)=>{
        const html=await run(fields,actor,handler);
        const token=html.match(/name="confirmation" value="([a-f\d]+)"/)?.[1];
        assert.ok(token,html);
        return {...fields,confirmation:token};
    };
    return {sqlite,db,run,preview};
}
test('prepare a separate semester, publish it, and deliver closure and makeup updates to the correct week',async t=>{
    const {sqlite,db,run,preview}=setup(t);
    assert.match(await run(),/Section advisers/);
    await run({action:'draft',name:'Spring',start_date:'2030-01-07',end_date:'2030-03-15'});
    await run({action:'draft-offering',semester_id:'1',section_id:'1',name:'Math seminar'});
    const offering=sqlite.prepare("SELECT id FROM offerings WHERE semester_id=1").get().id;
    sqlite.prepare("INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES(?,1,'11:00','12:00','West','110')").run(offering);
    await run(await preview({action:'assignment',offering_id:offering,teacher_id:'2',capacity:'5'}));
    await run({action:'adviser',section_id:'1',teacher_id:'2'});
    assert.equal(sqlite.prepare('SELECT teacher_id FROM section_advisers').get().teacher_id,2);
    assert.equal((await studentWeek(db,4,'2030-01-07')).length,5);
    await run(await preview({action:'publish',semester_id:1}));
    assert.deepEqual((await studentWeek(db,4,'2030-01-07')).map(r=>[r.name,r.teachers]),[['Math seminar','river']]);
    assert.equal((await studentWeek(db,4,'2029-12-31')).length,5);
    await run(await preview({action:'closure',date:'2030-01-07',reason:'Holiday'}));
    const fields={action:'makeup',offering_id:offering,date:'2030-01-08',start_time:'11:00',end_time:'12:00',building:'West',room:'201'};
    const teacher={id:2,role:'teacher',login:'river'};
    await run(await preview(fields,teacher,handleMakeup),teacher,handleMakeup);
    const after=await studentWeek(db,4,'2030-01-07');
    assert.deepEqual(after.map(r=>[r.kind,r.date,r.room]),[['makeup','2030-01-08','201']]);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM schedule_notifications WHERE account_id=4").get().n,3);
    assert.equal(sqlite.prepare("SELECT actor FROM schedule_history WHERE message LIKE '%makeup%'").get().actor,'river');
});
test('assigned teacher, confirmation checks, and makeup conflict details',async t=>{
    const {run,sqlite,preview}=setup(t);
    sqlite.exec('INSERT INTO teaching_assignments VALUES(2,1),(2,2)');
    const fields={action:'makeup',offering_id:'1',date:'2030-01-08',start_time:'10:00',end_time:'11:00',building:'North Hall',room:'Room 105'};
    await assert.rejects(run(fields,{id:3,role:'teacher'},handleMakeup),{status:403});
    await assert.rejects(run(fields,{id:2,role:'teacher'}),{status:403});
    await assert.rejects(run({...fields,csrf:'wrong'}),{status:403});
    const html=await run(fields);
    for(const kind of ['room','student','teacher']) assert.match(html,new RegExp(kind+' conflict with Mathematics on 2030-01-08'));
    assert.doesNotMatch(html,/name="confirmation"/);
    const clean=await preview({...fields,date:'2030-01-09'});
    sqlite.exec("INSERT INTO school_closures VALUES('2030-01-09','Closed')");
    await assert.rejects(run(clean),{status:409});
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM makeup_meetings').get().n,0);
});
test('semester publication checks draft conflicts even when its students still see legacy classes',async t=>{
    const {run,sqlite}=setup(t);
    sqlite.exec(`INSERT INTO semesters VALUES(1,'Term','2030-01-07','2030-01-20','draft');
        INSERT INTO offerings(id,name,semester_id) VALUES(6,'Math A',1),(7,'Science',1);
        INSERT INTO section_offerings VALUES(1,6),(1,7);
        INSERT INTO teaching_assignments VALUES(2,6),(2,7);
        INSERT INTO meetings(offering_id,weekday,start_time,end_time,building,room) VALUES
        (6,1,'11:00','12:00','West','110'),(7,1,'11:30','12:30','West','110')`);
    const html=await run({action:'publish',semester_id:'1'});
    assert.match(html,/Room, Teacher, Student conflict: Math A and Science on 2030-01-07/);
    assert.doesNotMatch(html,/name="confirmation"/);
});
