import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { esc } from '../server/timetable-view.mjs';

function fail(status, message) {
    throw Object.assign(new Error(message), {status});
}

export function normalizeEmail(value) {
    if (typeof value !== 'string') return '';
    const email = value.trim().toLowerCase();
    return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) ? email : '';
}

function deny() {
    fail(403, 'A verified private administrator identity is required.');
}

const membership = `FROM admin_identities i JOIN accounts a ON a.id=i.account_id
    WHERE i.email=? AND i.state='active' AND a.role='admin'`;

export function guardAdminWrite(db, actor, ownerOnly = false) {
    return db.prepare(`INSERT INTO admin_write_checks(authorized)
        SELECT EXISTS(SELECT 1 ${membership} AND a.id=? AND i.role=? AND (?=0 OR i.role='owner'))`)
        .bind(actor.email, actor.accountId, actor.role, ownerOnly ? 1 : 0);
}

async function accessIdentity(request, env) {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token || token.length > 32768 || !env.POLICY_AUD ||
        !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.TEAM_DOMAIN)) deny();
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) deny();
    let header, claims;
    try {
        [header, claims] = parts.slice(0,2).map(part => JSON.parse(Buffer.from(part,'base64url').toString('utf8')));
    } catch { deny(); }
    const now = Date.now() / 1000;
    const email = normalizeEmail(claims?.email);
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.crit ||
        !email || claims.type !== 'app' || typeof claims.sub !== 'string' || !claims.sub ||
        claims.iss !== env.TEAM_DOMAIN || !Array.isArray(claims.aud) || !claims.aud.includes(env.POLICY_AUD) ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))) deny();

    const certs = await fetch(env.TEAM_DOMAIN + '/cdn-cgi/access/certs', {
        redirect: 'manual', cf: { cacheEverything: true, cacheTtl: 300 }
    });
    if (!certs.ok) fail(503, 'Identity verification is temporarily unavailable.');
    const { keys } = await certs.json();
    const jwk = keys.find(key => key.kid === header.kid && key.kty === 'RSA' &&
        (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig'));
    if (!jwk) deny();
    const key = await crypto.subtle.importKey('jwk',jwk,
        {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    const verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,
        Buffer.from(parts[2],'base64url'),Buffer.from(parts[0]+'.'+parts[1]));
    if (!verified) deny();
    return {email, csrf: createHash('sha256').update('aeros/admin/csrf/v1\0').update(token).digest('hex')};
}

export async function authorizeAdmin(request, env) {
    const identity = await accessIdentity(request, env);
    const db = env.DB;
    const lookup = db.prepare(`SELECT a.id AS accountId, i.role ${membership}`).bind(identity.email);
    let actor = await lookup.first();
    if (!actor) {
        await db.prepare(`UPDATE admin_identities SET state='active' WHERE email=? AND state='invited'
            AND EXISTS(SELECT 1 FROM accounts WHERE id=admin_identities.account_id AND role='admin')`)
            .bind(identity.email).run();
        actor = await lookup.first();
    }
    if (!actor) deny();
    return {...identity, ...actor};
}

export async function staffPage(db, actor) {
    if (actor.role !== 'owner') deny();
    const {results} = await db.prepare('SELECT email, role, state FROM admin_identities ORDER BY email').all();
    const csrf = `<input type="hidden" name="csrf" value="${esc(actor.csrf)}">`;
    const rows = results.map(person => `<tr><td>${esc(person.email)}</td><td>${esc(person.role)}</td>
        <td>${esc(person.state)}</td><td>${person.state === 'revoked' ? '' : `<form method="post">
        ${csrf}<input type="hidden" name="email" value="${esc(person.email)}">
        <button name="action" value="revoke">Revoke</button></form>`}</td></tr>`);
    return `<form method="post">${csrf}
        <label>Email <input type="email" name="email" required maxlength="254"></label>
        <button name="action" value="invite">Invite administrator</button></form>
        <table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table>`;
}

export async function staffAction(db, actor, form) {
    if (actor.role !== 'owner') deny();
    const email = normalizeEmail(form.get('email'));
    if (!email) fail(400, 'Enter a valid email address.');
    let mutation;
    switch (form.get('action')) {
        case 'invite':
            mutation = db.prepare(`INSERT INTO admin_identities(email,role,state) VALUES (?,'admin','invited')
                ON CONFLICT(email) DO UPDATE SET state='invited',role='admin' WHERE state='revoked'`);
            break;
        case 'revoke':
            mutation = db.prepare("UPDATE admin_identities SET state='revoked' WHERE email=? AND state<>'revoked'");
            break;
        default: fail(400, 'Unknown administrator action.');
    }
    try {
        const [,result] = await db.batch([guardAdminWrite(db,actor,true), mutation.bind(email)]);
        if (result.meta.changes === 0) fail(409,'The administrator already has that status or could not be found.');
    } catch (error) {
        if (/last active owner/.test(error.message)) fail(409,'At least one owner must remain active.');
        if (/admin_write_authorized/.test(error.message)) deny();
        throw error;
    }
}
