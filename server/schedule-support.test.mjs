import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./database.mjs";
import { localDb } from "./local-db.mjs";
import { handleSupport } from "./schedule-support.mjs";

test("a student tracks their report and only their adviser can respond", async t => {
    const sqlite = openDatabase(":memory:");
    t.after(() => sqlite.close());
    sqlite.exec(`INSERT INTO accounts(id,login,role,password_hash,section_id) VALUES
        (1,'Ana','student','x',1),(2,'Adviser','teacher','x',NULL),(3,'Other','teacher','x',NULL),
        (4,'Ben','student','x',1);
        INSERT INTO section_advisers(section_id,teacher_id) VALUES(1,2)`);
    const visit = (id,params) => handleSupport({db:localDb(sqlite),user:{id,role:id===1||id===4?'student':'teacher'},
        csrf:'test',form:params ? new URLSearchParams(params) : null});
    assert.match(await visit(1,{action:'report',description:'Missing Math'}),/Missing Math/);
    assert.doesNotMatch(await visit(4), /Missing Math/);
    assert.match(await visit(2), /Missing Math/);
    const answer={action:'respond',issue_id:'1',version:'0',status:'Resolved',response:'Math is restored.'};
    await assert.rejects(visit(3,answer),{status:403});
    await visit(2,answer);
    await assert.rejects(visit(2,answer),{status:409});
    assert.match(await visit(1), /Math is restored/);
});
