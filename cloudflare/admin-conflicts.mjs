import { esc } from "../server/timetable-view.mjs";
import { describeOffering } from "../server/offering-catalog.mjs";

import { recurringConflicts } from "../server/recurring-conflicts.mjs";

const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export async function conflictsPage(db, actor, query = new URLSearchParams()) {
    const {results} = await db.prepare(recurringConflicts).all();
    if (!results.length) return '<p>No recurring meeting conflicts.</p>';
    const meeting = (row,suffix) => {
        const label = describeOffering({id:row["oid_"+suffix],name:row["name_"+suffix],
            sections:row["sections_"+suffix],term_name:row["term_"+suffix]});
        return `<a href="/schedules?meeting_id=${row["meeting_"+suffix]}#meeting-editor">${esc(label)}</a> ${esc(row["start_"+suffix])}–${esc(row["end_"+suffix])}`;
    };
    return '<div class="panels">' + results.map(r => `<section class="panel"><h2>${days[r.weekday]}</h2><p>${meeting(r,"a")} overlaps ${meeting(r,"b")}.</p>
${[["Room",r.shared_room],["Teachers",r.teachers],["Sections",r.sections],["Students",r.students]].filter(([,value]) => value).map(([label,value]) => `<p><strong>${label}</strong> · ${esc(value)}</p>`).join("")}</section>`).join("") + "</div>";
}

export async function conflictsAction() {
    return null;
}
