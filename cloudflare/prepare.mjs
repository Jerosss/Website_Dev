import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "cloudflare", "build");
// Login and schedule HTML are server-rendered and must go through the Worker.
const publicFiles = [
    "about.html", "contact.html", "indext.html",
    "Images/Logo.png", "Images/Logo-Icon.ico",
    "CSS-File/about.css", "CSS-File/contact.css", "CSS-File/indext.css",
    "CSS-File/site.css", "CSS-File/login.css", "CSS-File/schedule.css",
    "js/contact.js", "js/schedule.js",
];

for (const file of publicFiles) {
    const target = join(output, "public", file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(root, file), target);
}

const schema = await readFile(join(root, "server", "schema.sql"), "utf8");
const migrations = join(output, "migrations");
await mkdir(migrations, { recursive: true });
// Wrangler tracks applied migrations in its own table.
await writeFile(join(migrations, "0001_campus.sql"),
    schema.replace(/^PRAGMA user_version = 1;\s*$/m, ""));
await copyFile(join(root, "indext.html"), join(output, "public", "index.html"));
