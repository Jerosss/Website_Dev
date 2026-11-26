import { esc, fail, intField } from "./timetable-view.mjs";
import { roomGuide, walkingUrl, directoryQuery } from "./room-guide.mjs";
import { guardAdminWrite } from "../cloudflare/admin-access.mjs";

const path = "/admin/rooms";
const hidden = (name,value)=>`<input type="hidden" name="${name}" value="${esc(value)}">`;
const field = (name,label,value="",type="text",extra="")=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" required ${extra}></label>`;
const notes = (name,label,value)=>`<label>${label}<textarea required maxlength="2000" name="${name}">${esc(value)}</textarea></label>`;
function coord(name,label,value,limit) {
    return field(name,label,value,"number",`step="any" min="-${limit}" max="${limit}"`);
}
function walkingReview(csrf,building) {
    const action = building.walking_verified ? "hide-walk" : "verify-walk";
    return `<details><summary>Review walking link</summary>
        <p><a href="${esc(walkingUrl(building))}" target="_blank" rel="noreferrer">Open the walk from ${esc(building.gate)} to ${esc(building.entrance)} in Google Maps</a></p>
        <form method="post" action="${path}">
        ${hidden("csrf",csrf)}${hidden("action",action)}${hidden("id",building.id)}${hidden("version",building.version)}
        ${building.walking_verified ? "<p>Students can open this route.</p>" : '<label><input required type="checkbox" name="walked" value="1"> I walked this route and confirmed that it reaches the student entrance.</label>'}
        <button>${building.walking_verified ? "Hide walking link" : "Show verified link to students"}</button></form></details>`;
}
function buildingForm(csrf,b={}) {
    return `<details class="panel pin-editor"><summary>${esc(b.name || "Add building")}</summary><form method="post" action="${path}">
        ${hidden("csrf",csrf)}${hidden("action","building")}${hidden("id",b.id)}${hidden("version",b.version)}
        ${b.id ? "" : field("name","Building name",b.name)}
        ${field("gate","Starting gate",b.gate)}
        ${coord("gate_lat","Gate latitude",b.gate_lat,90)}${coord("gate_lng","Gate longitude",b.gate_lng,180)}
        ${field("entrance","Entrance name or landmark",b.entrance)}
        <p>Tap the student entrance on the map, or enter its coordinates below.</p>
        <div class="entrance-map" data-editor="true"></div>
        ${coord("latitude","Entrance latitude",b.latitude,90)}${coord("longitude","Entrance longitude",b.longitude,180)}
        ${notes("approach","Walking instructions from the gate to this entrance",b.approach)}
        <button>Save entrance</button></form></details>`;
}
function roomForm(csrf,building,r={}) {
    return `<details><summary>${esc(r.room || "Add room")}</summary><form method="post" action="${path}">
        ${hidden("csrf",csrf)}${hidden("action","room")}${hidden("building_id",building.id)}${hidden("id",r.id)}${hidden("version",r.room_version)}
        ${r.id ? "" : field("label","Room number or name")}
        ${field("floor","Floor on the signs",r.floor)}${notes("directions","Directions from the entrance to the room door",r.directions)}
        <button>Save room</button></form>${r.id ? '<details class="find-room"><summary>Preview student directions</summary>'+roomGuide(r)+'</details>' : ""}</details>`;
}
export async function roomAdmin({db,user,csrf,form}) {
    if (!["admin","owner"].includes(user.role)) fail(403,"Administrator access required.");
    if (!form) {
        const [buildings,rooms] = await db.batch([db.prepare("SELECT * FROM campus_buildings ORDER BY name"),db.prepare(directoryQuery)]);
        return '<script defer src="/js/entrance-map.js"></script>'+buildingForm(csrf)+buildings.results.map(b=>
            `<section class="panel"><h2>${esc(b.name)}</h2>${buildingForm(csrf,b)}${walkingReview(csrf,b)}${rooms.results.filter(r=>r.building_id===b.id).map(r=>roomForm(csrf,b,r)).join("")}${roomForm(csrf,b)}</section>`
        ).join("");
    }
    if (!csrf || csrf!==form.get("csrf")) fail(403,"Reopen the room editor.");
    const number = key=>intField(form.get(key),1,"Choose a valid record.");
    const text = (key,max=200)=>{
        const value = form.get(key)?.trim();
        if (!value || value.length>max) fail(400,"Check the "+key.replaceAll("_"," ")+" field.");
        return value;
    };
    const position = (key,limit)=>{
        const value = Number(text(key));
        if (!Number.isFinite(value) || Math.abs(value)>limit) fail(400,"Check the pin coordinates.");
        return value;
    };
    const edit = Boolean(form.get("id"));
    let write;
    if (form.get("action")==="building") {
        const values = [text("entrance"),position("latitude",90),position("longitude",180),text("gate"),position("gate_lat",90),position("gate_lng",180),text("approach",2000)];
        write = edit ? db.prepare("UPDATE campus_buildings SET entrance=?,latitude=?,longitude=?,gate=?,gate_lat=?,gate_lng=?,approach=?,walking_verified=CASE WHEN latitude=?2 AND longitude=?3 AND gate_lat=?5 AND gate_lng=?6 THEN walking_verified ELSE 0 END,version=version+1 WHERE id=? AND version=?").bind(...values,number("id"),number("version"))
            : db.prepare("INSERT INTO campus_buildings(entrance,latitude,longitude,gate,gate_lat,gate_lng,approach,name) VALUES(?,?,?,?,?,?,?,?)").bind(...values,text("name"));
    } else if (["verify-walk","hide-walk"].includes(form.get("action"))) {
        const verify = form.get("action")==="verify-walk";
        if (verify && form.get("walked")!=="1") fail(400,"Confirm the walked route before showing the link.");
        write = db.prepare("UPDATE campus_buildings SET walking_verified=?,version=version+1 WHERE id=? AND version=?")
            .bind(Number(verify),number("id"),number("version"));
    } else if (form.get("action")==="room") {
        const values = [text("floor"),text("directions",2000),number("building_id")];
        write = edit ? db.prepare("UPDATE campus_rooms SET floor=?,directions=?,version=version+1 WHERE building_id=? AND id=? AND version=?").bind(...values,number("id"),number("version"))
            : db.prepare("INSERT INTO campus_rooms(floor,directions,building_id,label) VALUES(?,?,?,?)").bind(...values,text("label"));
    } else fail(400,"Unknown room action.");
    const guard = user.accountId ? guardAdminWrite(db,user) : db.prepare("INSERT INTO semester_edit_checks(valid) SELECT EXISTS(SELECT 1 FROM accounts WHERE id=? AND role='admin' AND archived=0)").bind(user.id);
    try {
        const [,result] = await db.batch([guard,write]);
        if (!result.meta.changes) fail(409,"Another editor changed this record. Reopen it.");
    } catch(error) {
        if (/UNIQUE|FOREIGN KEY/i.test(String(error.cause?.message || error.message))) fail(409,"Check the building and choose a unique name within it.");
        throw error;
    }
    return {redirect:path};
}
