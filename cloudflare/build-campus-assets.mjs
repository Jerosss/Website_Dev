import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "cloudflare", "build");
const publicDirectory = join(output, "public");
// Login and schedule HTML are server-rendered and must go through the Worker.
const publicFiles = [
    "about.html", "contact.html", "home.html", "login.html",
    "Images/Logo.png", "Images/Logo-Icon.ico",
    "CSS-File/about.css", "CSS-File/contact.css", "CSS-File/home.css",
    "CSS-File/site.css", "CSS-File/login.css", "CSS-File/schedule.css",
    "js/contact.js", "js/schedule.js", "js/theme.js","js/room-picker.js","js/entrance-map.js","js/vendor/leaflet/leaflet.js","js/vendor/leaflet/leaflet.css","js/vendor/leaflet/LICENSE",
];

// Wrangler uploads this whole directory, including leftovers from earlier builds.
await rm(publicDirectory, { recursive: true, force: true });
for (const file of publicFiles) {
    const target = join(publicDirectory, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(root, file), target);
}

const schema = await readFile(join(root, "server", "campus-schema.sql"), "utf8");
const migrations = join(output, "migrations");
await mkdir(migrations, { recursive: true });
// Wrangler tracks applied migrations in its own table.
await writeFile(join(migrations, "0001_campus.sql"),
    schema.replace(/^PRAGMA user_version = 1;\s*$/m, ""));
await copyFile(join(root, "home.html"), join(publicDirectory, "index.html"));
