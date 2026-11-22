import { pathToFileURL } from 'node:url';
import { normalizeEmail } from './admin-access.mjs';

export function bootstrapSql(value) {
    const email = normalizeEmail(value);
    if (!email) throw new Error('Supply the verified email address of the first owner.');
    // A repeated bootstrap fails the constraint, including when different operators race.
    return `INSERT INTO admin_identities(email,role,state)
VALUES ('${email.replaceAll("'", "''")}', 'owner',
        CASE WHEN EXISTS(SELECT 1 FROM admin_identities WHERE role='owner')
             THEN 'bootstrap-already-complete' ELSE 'active' END);`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv.length !== 3) throw new Error('Usage: node cloudflare/provision-admin-owner.mjs <verified-owner-email>');
    process.stdout.write(bootstrapSql(process.argv[2]) + '\n');
}
