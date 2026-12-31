// PERFORMANCE ONLY: administrator-created non-login users/sessions; not API authentication.
// Authority, P-256 private keys and encrypted MLS identities exist in Node/WASM memory only.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const db = process.env.PERF_PGDATABASE;
assert(db?.startsWith('gov_task_perf_'));
const wasm = createRequire(import.meta.url)(path.join(root, 'src/Crypto/target/wasm-bindgen-node/tm_crypto.js'));
function crypto(request) {
  const result = JSON.parse(wasm.cryptoCall(JSON.stringify(request)));
  // Never include requests or returned key material in an exception/log.
  assert.equal(result.ok, true, 'WASM certificate fixture operation failed');
  return result;
}
function id(prefix, n) {
  const h = createHash('md5').update(prefix + n).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
const literal = s => `'${s.replaceAll("'", "''")}'`;
const bytea = s => `decode(${literal(s)},'base64')`;
const trust = crypto({ op: 'authority.generate' });
const issued = Math.floor(Date.now() / 1000) - 1;
const expires = issued + 86400;
const statements = ["BEGIN;", `UPDATE auth.organisation SET public_key=${bytea(trust.public)} WHERE id=true;`];
const certificateHashes = [];
for (let n = 0; n <= 10; n++) {
  const user = id('perf-user-', n), device = id('perf-device-', n), session = id('perf-session-', n);
  const username = `perf-only-${n}`, admin = n === 0;
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const localKey = randomBytes(32).toString('base64');
  const identity = crypto({ op: 'identity.create', key: localKey });
  assert.equal(Buffer.from(identity.mls_key, 'base64').length, 32);
  const cert = { device_id: device, user_id: user, username, admin, managed: true,
    mls_key: identity.mls_key, auth_key: spki, issued_at: issued, expires_at: expires };
  const signed = crypto({ op: 'authority.sign_cert', secret: trust.secret, cert }).credential;
  assert.deepEqual(crypto({ op: 'cert.verify', authority: trust.public, credential: signed }).cert, cert);
  certificateHashes.push(createHash('sha256').update(Buffer.from(signed, 'base64')).digest('hex'));
  statements.push(`INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role)
    VALUES('${user}',${literal(username)},'Synthetic schema020 user ${n}',
    'PERFORMANCE_ONLY_INVALID_HASH','PERFORMANCE_ONLY_INVALID_TOTP','${admin ? 'principal' : 'employee'}');`);
  statements.push(`INSERT INTO auth.device(id,user_id,credential,approved_at,approved_by,managed,
    mls_credential,requested_mls_public_key,mls_expires_at,mls_admin)
    VALUES('${device}','${user}',${bytea(spki)},now(),'${id('perf-user-',0)}',true,
    ${bytea(signed)},${bytea(identity.mls_key)},to_timestamp(${expires}),${admin});`);
  statements.push(`INSERT INTO auth.session(id,user_id,device_id,expires_at)
    VALUES('${session}','${user}','${device}',now()+interval '1 hour');`);
}
statements.push('COMMIT;');
const child = spawnSync('psql', ['-X','-v','ON_ERROR_STOP=1','-h',process.env.PERF_PGHOST,
  '-p',process.env.PERF_PGPORT ?? '55439','-U',process.env.PERF_PGADMIN,'-d',db],
  { input: statements.join('\n'), encoding: 'utf8', maxBuffer: 1024 * 1024 });
assert.equal(child.status, 0, 'Administrator-only public certificate fixture insertion failed');
writeFileSync(path.join(process.argv[2], 'certificate-fixture.json'), JSON.stringify({
  database: db, verifiedCertificates: 11, authorityPublicSha256: createHash('sha256')
    .update(Buffer.from(trust.public,'base64')).digest('hex'), certificateSha256: certificateHashes,
  issuedAtUtc: new Date(issued*1000).toISOString(), expiresAtUtc: new Date(expires*1000).toISOString(),
  checks: ['actual WASM authority.generate/sign_cert/cert.verify', '11 exact certificate field matches',
    'P-256 SPKI, requested MLS public key, expiry, managed flag and admin/role match',
    'Only public authority and signed public credentials persisted in database'],
  limitations: 'Administrator-created performance-only SQL sessions, not login or server enrollment verification. No MLS groups or cryptographic packet workload.'
}, null, 2));
console.log('PASS: 11 actual WASM-signed and verified public device certificate fixtures; no private key persisted');
