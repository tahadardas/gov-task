// Read-only audit of the dedicated performance database. Never reads private keys.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const db = process.env.PERF_PGDATABASE;
assert(db?.startsWith('gov_task_perf_'));
const query = `SELECT json_build_object(
 'authority',(SELECT replace(encode(public_key,'base64'),E'\\n','') FROM auth.organisation WHERE id),
 'devices',(SELECT json_agg(json_build_object('device_id',d.id,'user_id',d.user_id,'username',u.user_name,
   'role',u.role,'managed',d.managed,'admin',d.mls_admin,'approved',d.approved_at IS NOT NULL,
   'live',d.revoked_at IS NULL AND d.mls_expires_at>now(),
   'credential',replace(encode(d.mls_credential,'base64'),E'\\n',''),
   'auth_key',replace(encode(d.credential,'base64'),E'\\n',''),
   'mls_key',replace(encode(d.requested_mls_public_key,'base64'),E'\\n',''),
   'expires_at',extract(epoch FROM d.mls_expires_at)::bigint)) FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id),
 'live_sessions',(SELECT count(*) FROM auth.session WHERE revoked_at IS NULL AND expires_at>now()),
 'functions',json_build_object('has_permission',pg_get_functiondef('auth.has_permission(text)'::regprocedure),
   'crypto_device_valid',pg_get_functiondef('auth.crypto_device_valid()'::regprocedure)),
 'counts_after_rollback',json_build_object('tasks',(SELECT count(*) FROM core.task),
   'members',(SELECT count(*) FROM core.task_member),'reminders',(SELECT count(*) FROM jobs.reminder),
   'packets',(SELECT count(*) FROM core.packet),'outbox',(SELECT count(*) FROM jobs.outbox),
   'occurrences',(SELECT count(*) FROM jobs.reminder_occurrence),
   'completed_reminders',(SELECT count(*) FROM jobs.reminder WHERE completed_at IS NOT NULL)))::text;`;
const child = spawnSync('psql', ['-X','-At','-v','ON_ERROR_STOP=1','-h',process.env.PERF_PGHOST,
  '-p',process.env.PERF_PGPORT ?? '55439','-U',process.env.PERF_PGADMIN,'-d',db],
  { input: query, encoding: 'utf8', maxBuffer: 1024*1024 });
assert.equal(child.status, 0, 'Read-only performance fixture audit failed');
const snapshot = JSON.parse(child.stdout.trim());
assert.equal(Buffer.from(snapshot.authority, 'base64').length, 32);
assert.equal(snapshot.devices.length, 11);
assert.equal(snapshot.live_sessions, 11);
const wasm = createRequire(import.meta.url)(path.join(root, 'src/Crypto/target/wasm-bindgen-node/tm_crypto.js'));
for (const d of snapshot.devices) {
  const verified = JSON.parse(wasm.cryptoCall(JSON.stringify({ op: 'cert.verify', authority: snapshot.authority, credential: d.credential })));
  assert.equal(verified.ok, true, 'Stored public certificate signature verification failed');
  const cert = verified.cert;
  for (const key of ['device_id','user_id','username','managed','auth_key','mls_key','expires_at'])
    assert.deepEqual(cert[key], d[key], `Stored public certificate ${key} mismatch`);
  assert.equal(cert.admin, d.admin);
  assert.equal(cert.admin, d.role === 'principal');
  assert(d.approved && d.live);
}
assert.deepEqual(snapshot.counts_after_rollback, {
  tasks:10000, members:20000, reminders:60000, packets:100000, outbox:0, occurrences:0, completed_reminders:0 });
const hash = data => createHash('sha256').update(data).digest('hex');
const migrationDir = 'src/Server/TaskManagement.Api/Database/Migrations';
const sourceFiles = ['tests/Performance/Program.cs', 'tests/Performance/seed-020.mjs', 'tests/Performance/seed-020.sql',
  'src/Server/TaskManagement.Api/Features/Tasks/TaskRepository.cs', 'src/Server/TaskManagement.Api/TaskManagement.Api.csproj',
  ...readdirSync(path.join(root,migrationDir)).filter(f=>f.endsWith('.sql')).sort().map(f=>`${migrationDir}/${f}`)];
const benchmark = JSON.parse(readFileSync(path.join(process.argv[2], 'benchmark.json'), 'utf8'));
assert.equal(benchmark.database, db);
const repository = readFileSync(path.join(root, 'src/Server/TaskManagement.Api/Features/Tasks/TaskRepository.cs'), 'utf8');
for (const c of benchmark.cases.filter(c=>!c.name.includes('worker'))) {
  const projection = c.sql.split(' FROM ')[0];
  assert(repository.includes(projection + ' FROM '), 'Measured projection differs from current API repository');
}
writeFileSync(path.join(process.argv[2], 'fixture-verification.json'), JSON.stringify({
  recordedAtUtc: new Date().toISOString(), database: db, verifiedStoredCertificates: 11,
  liveSessions: snapshot.live_sessions, authorityPublicSha256: hash(Buffer.from(snapshot.authority,'base64')),
  exactStoredCertificateFieldsMatch: true, adminRoleMatch: true,
  countsAfterRollback: snapshot.counts_after_rollback, permissionAndCryptoFunctions: snapshot.functions,
  currentApiProjectionsMatch: true,
  sourceSha256: Object.fromEntries(sourceFiles.map(f=>[f,hash(readFileSync(path.join(root,f)))])),
  limitations: 'Read-only audit after measured run. SQL admin fixtures are not API login/enrollment proof. No private keys accessed or persisted.'
}, null, 2));
console.log('PASS: 11 stored certificate signatures/fields, live sessions, current API projections, unchanged counts after all rollbacks');
