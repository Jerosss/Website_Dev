import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createTestD1 } from './testing/d1-test-database.mjs';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { authorizeAdmin, guardAdminWrite, staffAction } from './admin-access.mjs';
import { bootstrapSql } from './provision-admin-owner.mjs';

test('Access identity, staff invitations, last owner and immediate revocation', async t => {
    const {sqlite:sql,db} = createTestD1();
    t.after(() => sql.close());
    sql.exec("INSERT INTO accounts(login,role,password_hash,tailscale_login) VALUES ('SCL-ADMIN','admin','disabled','admin@example.org')");
    sql.exec(bootstrapSql('owner@school.edu'));
    assert.throws(() => sql.exec(bootstrapSql('other@school.edu')));
    const {privateKey,publicKey} = generateKeyPairSync('rsa',{modulusLength:2048});
    const jwk = {...publicKey.export({format:'jwk'}),kid:'signing-key',alg:'RS256'};
    t.mock.method(globalThis,'fetch',async (url, options) => { assert.equal(options.redirect, 'manual'); return Response.json({keys:[jwk]}); });
    const env = {DB:db,TEAM_DOMAIN:'https://campus.cloudflareaccess.com',POLICY_AUD:'private-app'};
    function request(email, claims = {}) {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
        const body = encode({kid:jwk.kid,alg:'RS256'}) + '.' + encode({
            email,sub:'user-'+email,type:'app',iss:env.TEAM_DOMAIN,aud:[env.POLICY_AUD],
            exp:Math.floor(Date.now()/1000)+500,...claims
        });
        const sig = createSign('RSA-SHA256').update(body).sign(privateKey,'base64url');
        return new Request('https://admin.example',{headers:{'Cf-Access-Jwt-Assertion':body+'.'+sig}});
    }
    await assert.rejects(authorizeAdmin(new Request('https://admin.example'),env), {status:403});
    await assert.rejects(authorizeAdmin(request('admin@example.org'),env), {status:403});
    const invalid = request('owner@school.edu');
    const parts = invalid.headers.get('Cf-Access-Jwt-Assertion').split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    invalid.headers.set('Cf-Access-Jwt-Assertion',parts.join('.'));
    await assert.rejects(authorizeAdmin(invalid,env), {status:403});
    const owner = await authorizeAdmin(request('Owner@school.edu'),env);
    assert.equal(owner.role,'owner');
    for (const claims of [{exp:0},{aud:['campus']},{iss:'https://untrusted.example'},{nbf:2e10}])
        await assert.rejects(authorizeAdmin(request(owner.email,claims),env), {status:403});
    const form = (action,email) => new URLSearchParams({action,email});
    await assert.rejects(staffAction(db,owner,form('revoke',owner.email)),{status:409});
    const invite = form('invite','teacher@school.edu');
    invite.set('role','owner');
    await staffAction(db,owner,invite);
    await assert.rejects(staffAction(db,owner,invite), {status:409});
    await assert.rejects(authorizeAdmin(request('wrong@school.edu'),env), {status:403});
    const teacher = await authorizeAdmin(request('Teacher@school.edu'),env);
    assert.equal(teacher.role,'admin');
    assert.notEqual(teacher.accountId,owner.accountId);
    await assert.rejects(staffAction(db,teacher,form('invite','second@school.edu')), {status:403});
    await staffAction(db,owner,form('revoke',teacher.email));
    await assert.rejects(authorizeAdmin(request(teacher.email),env), {status:403});
    await assert.rejects(db.batch([guardAdminWrite(db,teacher),
        db.prepare("INSERT INTO sections(name) VALUES ('Unauthorized')")]),/admin_write_authorized/);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM sections WHERE name='Unauthorized'").get().n,0);
    await assert.rejects(staffAction(db,owner,form('revoke',teacher.email)), {status:409});
});

test('parallel bootstrap commands can provision only one owner', async t => {
    const dir = mkdtempSync(join(tmpdir(),'aeros-owner-'));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,'admin.sqlite');
    const sqlite = new DatabaseSync(file);
    try {
        for (const path of ['../server/campus-schema.sql','0003_admin_access.sql'])
            sqlite.exec(readFileSync(new URL(path,import.meta.url),'utf8'));
        const code = `const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
            db.exec('PRAGMA busy_timeout=5000'); db.exec(process.argv[2]); db.close();`;
        const attempts = ['one@school.edu','two@school.edu'].map(email =>
            promisify(execFile)(process.execPath,['-e',code,file,bootstrapSql(email)]));
        const results = await Promise.allSettled(attempts);
        assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
        assert.match(results.find(result => result.status === 'rejected').reason.stderr,/CHECK constraint/);
        assert.equal(sqlite.prepare('SELECT count(*) AS n FROM admin_identities').get().n,1);
    } finally { sqlite.close(); }
});

