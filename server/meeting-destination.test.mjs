import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "./database.mjs";
import { publishChange } from "./timetable.mjs";
import { createTestD1 } from "../cloudflare/testing/d1-test-database.mjs";
import { editMeeting } from "../cloudflare/meeting-edits.mjs";

for (const runtime of ["SQLite", "D1"]) {
    test(runtime + " rejects a move that students cannot attend on the destination date", async t => {
        const {sqlite, db} = runtime === "D1" ? createTestD1() : {sqlite: openDatabase(":memory:")};
        t.after(() => sqlite.close());
        sqlite.exec(`INSERT INTO accounts (id,login,role,password_hash) VALUES (100,'Teacher','teacher','x');
            INSERT INTO teaching_assignments VALUES (100,1)`);
        const teacher = {id:100,role:"teacher",login:"Teacher"};
        const fields = new URLSearchParams({meeting_id:"1",original_date:"2027-01-04",new_date:"2027-01-05",
            status:"moved",version:"0",recurring_version:"1"});
        const submit = async () => runtime === "D1" ? editMeeting(db,teacher,fields,"/changes") : publishChange(sqlite,teacher,fields);
        fields.set("preview","1");
        assert.match(await submit(), />Publish change</);
        sqlite.exec("INSERT INTO school_closures VALUES('2027-01-05','Campus closed')");
        async function rejected(reason) {
            fields.set("preview","1");
            const html = await submit();
            assert.match(html,reason);
            assert.doesNotMatch(html,/>Publish change</);
            fields.delete("preview");
            await assert.rejects(submit(),error => error.status===409 && reason.test(error.message));
            for (const table of ["meeting_changes","schedule_history","schedule_notifications"]) {
                assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM "+table).get().n,0);
            }
        }
        await rejected(/closed/i);
        sqlite.exec("INSERT INTO semesters(id,name,start_date,end_date,status) VALUES(1,'Spring','2027-01-07','2027-02-01','published')");
        fields.set("new_date","2027-01-07");
        await rejected(/semester/i);
        sqlite.exec("UPDATE offerings SET semester_id=1 WHERE id=1");
        fields.set("original_date","2027-01-11");
        fields.set("new_date","2027-02-02");
        await rejected(/semester/i);
        fields.set("original_date","2027-01-04");
        fields.set("new_date","2027-01-08");
        await rejected(/original.*semester/i);
    });
}
