import { copyFile, mkdir } from "node:fs/promises";
const root = new URL("../",import.meta.url);
const assets = new URL("./build/admin-assets/",import.meta.url);
for (const name of ["CSS-File/site.css","CSS-File/admin.css","CSS-File/schedule.css","Images/Logo.png","Images/Logo-Icon.ico","js/theme.js","js/room-picker.js","js/entrance-map.js","js/vendor/leaflet/leaflet.js","js/vendor/leaflet/leaflet.css","js/vendor/leaflet/LICENSE"]) {
    const target = new URL(name,assets);
    await mkdir(new URL(".",target),{recursive:true});
    await copyFile(new URL(name,root),target);
}
