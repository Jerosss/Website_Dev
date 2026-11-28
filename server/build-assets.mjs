import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = join(root, '.wrangler', 'assets');
const folders = {
    'CSS-File': '.css',
    JavaScript: '.js'
};

await mkdir(target, { recursive: true });
for (const page of ['index.html', 'about.html', 'contact.html']) {
    await copyFile(join(root, page), join(target, page));
}
for (const [folder, extension] of Object.entries(folders)) {
    await mkdir(join(target, folder), { recursive: true });
    const files = await readdir(join(root, folder), { withFileTypes: true });
    for (const file of files) {
        if (file.isFile() && file.name.endsWith(extension)) {
            await copyFile(join(root, folder, file.name), join(target, folder, file.name));
        }
    }
}
await mkdir(join(target, 'Images'), { recursive: true });
for (const file of ['Logo.png', 'Logo-Icon.ico']) {
    await copyFile(join(root, 'Images', file), join(target, 'Images', file));
}

await writeFile(join(target, '_headers'), `/*
  Content-Security-Policy: default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; upgrade-insecure-requests
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
`);
