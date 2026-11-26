import { esc, fail } from "./timetable-view.mjs";

export const directoryQuery = "SELECT * FROM room_directory ORDER BY building,room";
export function roomInput(label, room, id, required = true) {
    return `<label>${esc(label)}<input type="text" name="room" value="${esc(room)}" data-room-id="${esc(id)}" maxlength="200"${required ? " required" : ""}></label>`;
}
export function pickerAssets(rooms) {
    if (!rooms.length) return "";
    return `<template id="room-options">${rooms.map(r=>`<option value="${r.id}" data-building="${esc(r.building)}" data-floor="${esc(r.floor)}" data-directions="${esc(r.directions)}">${esc(r.room)}</option>`).join("")}</template><script defer src="/js/room-picker.js"></script>`;
}
export function applyRoom(fields, room) {
    fields.delete("guide_preview");
    if (!fields.get("room_id")) return;
    if (!room) fail(400,"Choose a room from the directory.");
    fields.set("guide_preview",[room.entrance,room.floor,room.directions].join(" · "));
    fields.set("building",room.building);
    fields.set("room",room.room);
}
export function walkingUrl(row) {
    const point = (lat,lng)=>lat+","+lng;
    const link = new URL("https://www.google.com/maps/dir/");
    link.search = new URLSearchParams({api:"1",origin:point(row.gate_lat,row.gate_lng),destination:point(row.latitude,row.longitude),travelmode:"walking"});
    return link.href;
}
export function roomGuide(row) {
    return `<article class="room-guide"><h3>${esc(row.building)} · ${esc(row.room)}</h3>
        <h4>From ${esc(row.gate)} to ${esc(row.entrance)}</h4><p>${esc(row.approach)}</p>
        <h4>Inside · ${esc(row.floor)}</h4><p>${esc(row.directions)}</p>
        <div class="entrance-map" role="region" aria-label="Entrance map" data-lat="${esc(row.latitude)}" data-lng="${esc(row.longitude)}" data-label="${esc(row.entrance)}"></div>
        ${row.walking_verified ? `<a href="${esc(walkingUrl(row))}" rel="noreferrer">Walking directions from ${esc(row.gate)} in Google Maps</a>` : ""}
        </article>`;
}
