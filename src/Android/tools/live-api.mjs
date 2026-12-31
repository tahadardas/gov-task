// Isolated real Production Kestrel/PostgreSQL + actual Android/native + Node/WASM peer.
// Public fixture CA is DEBUG-only. Private TLS/authority/password material never leaves private WORK.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, generateKeyPairSync, sign, createHmac, createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import net from 'node:net';
import { createRequire } from 'node:module';
import readline from 'node:readline';

const root = process.cwd(), temp = '/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode';
const work = mkdtempSync(path.join(temp, 'android-live-api-')); chmodSync(work, 0o700);
const employeeOnly = process.env.ANDROID_EMPLOYEE_ONLY === '1';
const recoveryOnly = process.env.ANDROID_RECOVERY_ONLY === '1';
const contentOnly = process.env.ANDROID_CONTENT_ONLY === '1';
const adb = path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'), serial = process.env.ANDROID_SERIAL ?? 'emulator-5554';
let pkg = recoveryOnly ? 'gov.taskmgmt.app.recovery' : employeeOnly ? 'gov.taskmgmt.app.employee' : 'gov.taskmgmt.app.debug';
const dotnet = process.env.DOTNET_BIN ?? '/opt/homebrew/opt/dotnet@10/bin/dotnet', psql = process.env.PSQL_BIN ?? '/opt/homebrew/opt/postgresql@18/bin/psql';
const socket = process.env.PG_TEST_SOCKET ?? path.join(os.tmpdir(), 'gov-task-security/pgsocket'), pgport = process.env.PG_TEST_PORT ?? '55439';
const suffix = randomBytes(6).toString('hex'), db = `android_live_${suffix}`;
const dll = path.join(root, 'src/Server/TaskManagement.Api/bin/Release/net10.0/TaskManagement.Api.dll');
const wasm = createRequire(import.meta.url)(path.join(root, 'src/Crypto/target/wasm-bindgen-node/tm_crypto.js'));
const b64 = x => Buffer.from(x).toString('base64');
const hash = x => createHash('sha256').update(x).digest('hex');
let server, dbCreated = false, assertions = 0;
const roles = [], records = [];
function check(value, message) { assert(value, message); assertions++; records.push(message); console.log(`PASS ${message}`); }
function cmd(args, options = {}) { const r = spawnSync(args[0], args.slice(1), { maxBuffer: 100 * 1024 * 1024, ...options }); assert.equal(r.status, 0, `${args[0]} failed: ${r.stderr?.toString().slice(-1200)}`); return r.stdout; }
function device(args, options) { return cmd([adb, '-s', serial, ...args], options); }
function sql(text, database = db) { return cmd([psql, '-h', socket, '-p', pgport, '-d', database, '-v', 'ON_ERROR_STOP=1', '-At'], { input: text }).toString().trim(); }
function crypto(request) { const out = JSON.parse(wasm.cryptoCall(JSON.stringify(request))); assert.equal(out.ok, true, `${request.op} rejected`); return out; }
function base32(bytes) { const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, value = 0, out = ''; for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; out += alphabet[(value >>> bits) & 31]; } } if (bits) out += alphabet[(value << (5 - bits)) & 31]; return out; }
function totp(seed) { let bits = 0, value = 0; const bytes = []; for (const c of seed) { value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c); bits += 5; if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); value &= (1 << bits) - 1; } } const counter = Buffer.alloc(8); counter.writeBigInt64BE(BigInt(Math.floor(Date.now() / 30000))); const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest(); const i = digest[19] & 15; return ((digest.readUInt32BE(i) & 0x7fffffff) % 1000000).toString().padStart(6, '0'); }
const port = await new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); });
const origin = `https://10.0.2.2:${port}`, nonce = randomUUID();
const authority = crypto({ op: 'authority.generate' });
const primaryPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const primary = { device: randomUUID(), pair: primaryPair, name: `primary-${suffix}`, seed: base32(randomBytes(20)), password: b64(randomBytes(24)), key: b64(randomBytes(32)), groups: {}, cursors: {}, own: {} };
primary.spki = b64(primaryPair.publicKey.export({ format: 'der', type: 'spki' }));
const primaryId = crypto({ op: 'identity.create', key: primary.key }); primary.identity = primaryId.identity; primary.mls = primaryId.mls_key;
const peerPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const peer = { device: randomUUID(), pair: peerPair, name: `peer-${suffix}`, seed: base32(randomBytes(20)), password: b64(randomBytes(24)), key: b64(randomBytes(32)), groups: {}, cursors: {}, own: {}, spki: b64(peerPair.publicKey.export({ format: 'der', type: 'spki' })) };
const peerIdentity = crypto({ op: 'identity.create', key: peer.key }); peer.identity = peerIdentity.identity; peer.mls = peerIdentity.mls_key;
let agent;
function request(method, url, body, token, binary = false) { return new Promise((resolve, reject) => { const data = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)); const req = https.request(`https://127.0.0.1:${port}${url}`, { method, agent, headers: { Host: `10.0.2.2:${port}`, ...(data ? { 'Content-Type': binary ? 'application/octet-stream' : 'application/json', 'Content-Length': data.length } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const bytes = Buffer.concat(chunks); resolve({ status: res.statusCode, body: bytes.length ? res.headers['content-type']?.includes('application/json') ? JSON.parse(bytes.toString()) : bytes : null }); }); }); req.on('error', reject); if (data) req.write(data); req.end(); }); }
async function api(method, url, body, token = primary.token, expected = 200) { const response = await request(method, url, body, token); assert.equal(response.status, expected, `${method} ${url}: HTTP ${response.status} ${JSON.stringify(response.body)}`); return response.body; }
async function login(person) { const c = await api('GET', `/api/v1/auth/challenge?deviceId=${person.device}`, undefined, undefined); const result = await api('POST', '/api/v1/auth/login', { userName: person.name, password: person.password, totp: totp(person.seed), deviceId: person.device, client: 'android', challengeId: c.id, deviceSignature: b64(sign('sha256', Buffer.from(c.challenge, 'base64'), person.pair.privateKey)) }, undefined); person.token = result.accessToken; const me = await api('GET', '/api/v1/auth/me', undefined, person.token); person.user = me.userId; return me; }
function certificate(device, user, name, mls, spki, admin) { return crypto({ op: 'authority.sign_cert', secret: authority.secret, cert: { device_id: device, user_id: user, username: name, admin, managed: false, mls_key: mls, auth_key: spki, issued_at: Math.floor(Date.now() / 1000) - 300, expires_at: Math.floor(Date.now() / 1000) + 86400 } }).credential; }
function peerCall(op, task, channel, extra = {}) { const out = crypto({ op, key: peer.key, identity: peer.identity, ...(task ? { group_id: `${task}:${channel}`, group: peer.groups[`${task}:${channel}`] } : {}), ...extra }); if (out.identity) peer.identity = out.identity; if (out.group && task) peer.groups[`${task}:${channel}`] = out.group; return out; }
async function join(task, channel) { const w = await api('GET', `/api/v1/tasks/${task}/channels/${channel}/welcome`, undefined, peer.token); peerCall('group.join', task, channel, { welcome: w.welcome }); peer.cursors[`${task}:${channel}`] = 0; return w.epoch; }
async function readPeer(task, channel) {
  const key = `${task}:${channel}`, out = [];
  const packets = (await api('GET', `/api/v1/tasks/${task}/packets?channel=${channel}&after=${peer.cursors[key] ?? 0}&limit=100`, undefined, peer.token)).items;
  for (const p of packets) {
    const epoch = peerCall('group.members', task, channel).epoch;
    if (p.epoch > epoch) for (const c of (await api('GET', `/api/v1/tasks/${task}/channels/${channel}/commits?afterEpoch=${epoch}`, undefined, peer.token)).items) { if (c.epoch > p.epoch) break; peerCall('group.process', task, channel, { message: c.commit }); }
    if (p.epoch === peerCall('group.members', task, channel).epoch && p.senderDevice !== peer.device) {
      const result = peerCall('group.process', task, channel, { message: p.ciphertextBase64, expected_aad: b64(Buffer.from(JSON.stringify([1, task, channel, p.messageId]))) });
      check(result.kind === 'application' && result.sender.device_id === p.senderDevice, 'actual peer authenticated packet sender/kind');
      out.push({ packet: p, payload: JSON.parse(Buffer.from(result.plaintext, 'base64')) });
    }
    peer.cursors[key] = p.sequence;
  }
  // Actual peer durable cache/state first, then encrypted delivery controls. No receipt-of-receipt.
  const snapshot = JSON.stringify({ testOnlyWrappingKey: peer.key, identity: peer.identity, groups: peer.groups, cursors: peer.cursors, messages: out });
  const pending = path.join(work, 'peer-state.json.new'); writeFileSync(pending, snapshot, { mode: 0o600 });
  const { renameSync, openSync, fsyncSync, closeSync } = await import('node:fs'); const fd = openSync(pending, 'r'); fsyncSync(fd); closeSync(fd); renameSync(pending, path.join(work, 'peer-state.json'));
  if (channel !== 'FINANCE') for (const record of out.filter(r => r.payload.type !== 'message.receipt')) {
    const id = randomUUID(), payload = { type: 'message.receipt', taskId: task, channel, messageId: id, targetMessageId: record.packet.messageId, targetSenderDevice: record.packet.senderDevice, recipientDevice: peer.device, recipientUser: peer.user };
    const encrypted = peerCall('group.encrypt', task, channel, { plaintext: b64(Buffer.from(JSON.stringify(payload))), aad: b64(Buffer.from(JSON.stringify([1, task, channel, id]))) });
    await api('POST', `/api/v1/tasks/${task}/packets`, { channel, kind: 'application', epoch: encrypted.epoch, sequence: 0, ciphertextBase64: encrypted.message, idempotencyKey: id }, peer.token);
    check(true, 'actual peer encrypted receipt sent after durable native/cache persistence');
  }
  return out;
}
function broadcast(stage) { device(['shell', 'am', 'broadcast', '-a', `gov.taskmgmt.fixture.${nonce}.${stage}`, '-p', pkg]); }
function readAndroid() { return JSON.parse(device(['exec-out', 'run-as', pkg, 'cat', 'files/live-api/out.json']).toString()); }
async function contentJourney(fixture, manager, oldDevice, task) {
  // Test owner key is held only in this host process, NEVER in fixture JSON/archive/device prefs/logs.
  const recoveryKey = randomBytes(32); let expected, archiveBytes;
  const signal = name => device(['shell', 'am', 'broadcast', '-a', `gov.taskmgmt.content.${nonce}.${name}`, '-p', pkg]);
  try {
    await instrument('actualBackupThenSyntheticLocalLossAndRevokedOldEpoch', async (stage, facts) => {
      if (stage === 'BACKUP') {
        expected = facts;
        archiveBytes = device(['exec-out', 'run-as', pkg, 'cat', `no_backup/content-recovery/${facts.archiveId}.tmcr`]);
        check(!archiveBytes.includes(recoveryKey) && !archiveBytes.includes(Buffer.from(b64(recoveryKey))), 'ciphertext archive contains no recovery key');
        const signed = crypto({ op: 'authority.sign_revocations', secret: authority.secret, seq: 1, revoked: [oldDevice.deviceId] }).signed;
        await api('POST', '/api/v1/auth/crypto/revocations', { signedRevocations: signed }, primary.token, 204);
        await readPeer(task, 'CHAT');
        peerCall('identity.revocations', undefined, undefined, { signed });
        const removal = peerCall('group.commit', task, 'CHAT', { add: [], remove: [oldDevice.deviceId] });
        peerCall('group.merge', task, 'CHAT');
        const id = randomUUID(); const encrypted = peerCall('group.encrypt', task, 'CHAT', { plaintext: b64(Buffer.from('New epoch after old-device removal')), aad: b64(Buffer.from(JSON.stringify([1, task, 'CHAT', id]))) });
        Object.assign(fixture, { task, signedRevocations: signed, removeCommit: removal.commit, newEpochMessage: encrypted.message });
        device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) }); signal('OLD_REVOKED');
      }
      if (stage === 'OLD_LOST') check(facts.oldScopeGone && facts.oldRevokedCannotDecryptNewEpoch, 'synthetic local loss after backup + real API revocation/native successor epoch refusal');
    }, ['-e', 'recoveryKey', b64(recoveryKey)]);
    const gradle = spawnSync('sh', ['./gradlew', ':app:assembleDebug', ':app:assembleDebugAndroidTest', '-PjavaToolchainVersion=21', '-PtestApplicationSuffix=.content', '--max-workers=2', '--console=plain'], { cwd: path.join(root, 'src/Android'), env: { ...process.env, ANDROID_HOME: path.join(os.homedir(), 'Library/Android/sdk') }, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    writeFileSync(path.join(work, 'content-debug-build.log'), gradle.stdout + gradle.stderr); assert.equal(gradle.status, 0);
    pkg = 'gov.taskmgmt.app.content'; device(['install', '-r', path.join(root, 'src/Android/app/build/outputs/apk/debug/app-debug.apk')]); device(['install', '-r', path.join(root, 'src/Android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk')]);
    device(['shell', 'pm', 'clear', pkg]); await instrument('publicDevice'); const newDevice = readAndroid();
    check(newDevice.deviceId !== oldDevice.deviceId && newDevice.publicKey !== oldDevice.publicKey, 'new APK UID generates a distinct actual device signing key; no old clone');
    await api('POST', '/api/v1/auth/devices/approve', { userId: manager.user, deviceId: newDevice.deviceId, devicePublicKey: newDevice.publicKey }, primary.token, 204);
    await new Promise(resolve => setTimeout(resolve, 65000));
    const next = { ...fixture, ...expected, sameUser: manager.user, oldDevice: oldDevice.deviceId, totpCode: totp(manager.seed) };
    device(['shell', '-T', `run-as ${pkg} sh -c 'mkdir -p files/live-api no_backup/content-recovery && cat > files/live-api/in.json'`], { input: JSON.stringify(next) });
    device(['shell', '-T', `run-as ${pkg} sh -c 'cat > no_backup/content-recovery/${expected.archiveId}.tmcr'`], { input: archiveBytes });
    await instrument('actualNewApprovedSameUserContentImport', async (stage, facts) => {
      if (stage === 'CERT') {
        const row = (await api('GET', '/api/v1/auth/crypto/requests')).items.find(r => r.deviceId === newDevice.deviceId); assert(row);
        await api('POST', `/api/v1/auth/crypto/devices/${row.deviceId}/approve`, { credential: certificate(row.deviceId, row.userId, row.userName, row.mlsPublicKey, row.authPublicKey, true) }, primary.token, 204); signal('CERTIFIED');
      }
      if (stage === 'RECOVERED') {
        check(facts.sameUserNewDevice && facts.oldWriterNotCloned, 'real newly approved same-user device restores history only, fresh identity/groups unchanged');
        check(facts.chatFinanceFileHashesMatch && facts.processRestart, 'old chat/FINANCE cache/TMA2 plaintext hashes recovered under NEW scope/key across restart');
        check(facts.wrongKeyUserAuthorityVersionTamperLimitRejected, 'archive rejects wrong key/user/root/version/limit and AEAD tamper');
      }
    }, ['-e', 'recoveryKey', b64(recoveryKey)]);
  } finally { recoveryKey.fill(0); archiveBytes?.fill(0); }
}
async function employeeJourney(fixture, employee, devicePublic) {
  let task, renewedCert;
  await instrument('actualEmployeeWelcomeAckChatAndCoordinatedRenewal', async (stage, facts) => {
    const signal = name => device(['shell', 'am', 'broadcast', '-a', `gov.taskmgmt.employee.${nonce}.${name}`, '-p', pkg]);
    if (stage === 'CERT') {
      const row = (await api('GET', '/api/v1/auth/crypto/requests')).items.find(r => r.deviceId === devicePublic.deviceId); assert(row);
      employee.mls = row.mlsPublicKey;
      await api('POST', `/api/v1/auth/crypto/devices/${row.deviceId}/approve`, { credential: certificate(row.deviceId, row.userId, row.userName, row.mlsPublicKey, row.authPublicKey, false) }, primary.token, 204);
      signal('CERTIFIED');
    }
    if (stage === 'READY') {
      task = randomUUID();
      for (const channel of ['WORK', 'CHAT', 'FINANCE']) peerCall('group.create', task, channel);
      const payload = { type: 'task.details', taskId: task, channel: 'WORK', messageId: task, title: 'Employee actual details', description: 'Real manager-to-Android employee private WORK content' };
      const encrypted = peerCall('group.encrypt', task, 'WORK', { plaintext: b64(Buffer.from(JSON.stringify(payload))), aad: b64(Buffer.from(JSON.stringify([1, task, 'WORK', task]))) });
      await api('POST', '/api/v1/tasks', { id: task, encryptedPayload: encrypted.message, priority: 1, dueAt: new Date(Date.now() + 86400000).toISOString(), idempotencyKey: task }, peer.token, 201);
      await api('POST', `/api/v1/tasks/${task}/assign`, { members: [employee.user], expectedRevision: 1 }, peer.token);
      for (const channel of ['WORK', 'CHAT']) {
        const claimed = await api('POST', `/api/v1/tasks/${task}/channels/${channel}/key-packages/${devicePublic.deviceId}/claim`, { idempotencyKey: randomUUID() }, peer.token);
        const commit = peerCall('group.commit', task, channel, { add: [claimed.package], remove: [] });
        await api('POST', `/api/v1/tasks/${task}/channels/${channel}/membership`, { id: randomUUID(), baseEpoch: commit.base_epoch, devices: [peer.device, devicePublic.deviceId], writers: [peer.device, devicePublic.deviceId], commit: commit.commit, welcome: commit.welcome }, peer.token);
        peerCall('group.merge', task, channel);
      }
      const message = randomUUID(); const details = { ...payload, messageId: message };
      const fresh = peerCall('group.encrypt', task, 'WORK', { plaintext: b64(Buffer.from(JSON.stringify(details))), aad: b64(Buffer.from(JSON.stringify([1, task, 'WORK', message]))) });
      await api('POST', `/api/v1/tasks/${task}/packets`, { channel: 'WORK', kind: 'application', epoch: fresh.epoch, sequence: 0, ciphertextBase64: fresh.message, idempotencyKey: message }, peer.token);
      fixture.task = task; device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) }); signal('TASK_READY');
    }
    if (stage === 'RENEW_CERT_READY') {
      const messages = await readPeer(task, 'CHAT'); check(messages.some(r => r.payload.text === 'Actual employee encrypted message'), 'actual employee chat decrypted by real manager/WASM');
      const me = (await api('GET', '/api/v1/auth/crypto/requests')).items.find(r => r.deviceId === devicePublic.deviceId); assert(me);
      renewedCert = certificate(me.deviceId, me.userId, me.userName, me.mlsPublicKey, me.authPublicKey, false);
      await api('POST', `/api/v1/auth/crypto/devices/${me.deviceId}/approve`, { credential: renewedCert }, primary.token, 204);
      signal('NEW_CERT');
    }
    if (stage === 'NEW_PACKAGES') {
      const claimed = await api('POST', `/api/v1/tasks/${task}/channels/CHAT/key-packages/${devicePublic.deviceId}/claim`, { idempotencyKey: randomUUID() }, peer.token);
      const commit = peerCall('group.commit', task, 'CHAT', { add: [claimed.package], remove: [devicePublic.deviceId] });
      await api('POST', `/api/v1/tasks/${task}/channels/CHAT/membership`, { id: randomUUID(), baseEpoch: commit.base_epoch, devices: [peer.device, devicePublic.deviceId], writers: [peer.device, devicePublic.deviceId], commit: commit.commit, welcome: commit.welcome }, peer.token);
      peerCall('group.merge', task, 'CHAT'); signal('RE_ADDED');
    }
    if (stage === 'DONE') {
      const messages = await readPeer(task, 'CHAT'); check(messages.some(r => r.payload.text === 'Actual employee after same-device re-add'), 'actual employee same-key remove/re-add/fresh Welcome works');
      check(facts.sameDevice === devicePublic.deviceId && facts.identityCloned === false, 'employee kept actual device/MLS identity; no cloned manager state');
      check((await api('GET', `/api/v1/tasks/${task}`, undefined, peer.token)).phase === 2, 'employee explicitly acknowledged own assignment');
    }
  });
}
async function instrument(method, onStage, extra = []) { const testClass = contentOnly && !method.startsWith('phase') && method !== 'exportDevicePublicProvisioning' ? 'ContentApiJourneyTest' : recoveryOnly ? 'RecoveryApiJourneyTest' : employeeOnly ? 'EmployeeApiJourneyTest' : 'LiveApiJourneyTest'; const p = spawn(adb, ['-s', serial, 'shell', 'am', 'instrument', '-w', ...extra, '-e', 'class', `gov.taskmgmt.app.${testClass}#${method}`, `${pkg}.test/androidx.test.runner.AndroidJUnitRunner`]); let log = ''; const lines = readline.createInterface({ input: p.stdout }); p.stderr.on('data', b => { log += b.toString(); }); for await (const line of lines) { log += `${line}\n`; const match = line.match(/(?:LIVE|EMPLOYEE|RECOVERY|CONTENT)_STAGE_([A-Z0-9_]+)/); if (match && onStage) { try { await onStage(match[1], readAndroid()); } catch (error) { writeFileSync(path.join(work, `${method}.log`), log, { mode: 0o600 }); device(['shell', 'am', 'force-stop', pkg]); p.kill('SIGTERM'); throw error; } } } const code = await new Promise(resolve => p.exitCode !== null ? resolve(p.exitCode) : p.once('exit', resolve)); writeFileSync(path.join(work, `${method}.log`), log, { mode: 0o600 }); assert(code === 0 && log.includes('OK (1 test)'), log.slice(-2500)); check(true, `${method}: actual OK (1 test)`); }
try {
  console.log(`PRIVATE_LIVE_WORK=${work}`);
  cmd(['sh', './gradlew', ':app:assembleDebug', ':app:assembleDebugAndroidTest', '-PjavaToolchainVersion=21', ...(employeeOnly || recoveryOnly ? [`-PtestApplicationSuffix=${recoveryOnly ? '.recovery' : '.employee'}`] : []), '--max-workers=2', '--console=plain'], { cwd: path.join(root, 'src/Android'), env: { ...process.env, ANDROID_HOME: path.join(os.homedir(), 'Library/Android/sdk') } });
  for (const p of ['src/Android/app/build/outputs/apk/debug/app-debug.apk', 'src/Android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk']) device(['install', '-r', p]);
  await instrument(employeeOnly || recoveryOnly ? 'publicDevice' : 'exportDevicePublicProvisioning'); const devicePublic = readAndroid();
  sql(`CREATE DATABASE ${db};`, 'postgres'); dbCreated = true;
  const migrations = path.join(root, 'src/Server/TaskManagement.Api/Database/Migrations');
  for (const file of readdirSync(migrations).filter(f => /^\d+.*\.sql$/.test(f)).sort()) sql(readFileSync(path.join(migrations, file), 'utf8'));
  const accounts = {}; for (const [kind, role] of Object.entries({ runtime: 'rt_api', identity: 'rt_identity', scheduler: 'rt_scheduler', audit: 'rt_audit' })) { const user = `${kind}_${suffix}`, password = randomBytes(32).toString('hex'); roles.push(user); sql(`CREATE ROLE ${user} LOGIN INHERIT PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; GRANT ${role} TO ${user};`); accounts[kind] = `Host=127.0.0.1;Port=${pgport};Database=${db};Username=${user};Password=${password}`; }
  mkdirSync(path.join(work, 'keys'), { mode: 0o700 });
  cmd(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(work, 'tls.key'), '-out', path.join(work, 'tls.crt'), '-days', '1', '-subj', '/CN=Android isolated live test', '-addext', 'subjectAltName=IP:127.0.0.1,IP:10.0.2.2,DNS:localhost', '-addext', 'basicConstraints=critical,CA:TRUE']);
  chmodSync(path.join(work, 'tls.key'), 0o600);
  const caDir = path.join(root, 'src/Android/app/src/debug/res/raw'); mkdirSync(caDir, { recursive: true }); copyFileSync(path.join(work, 'tls.crt'), path.join(caDir, 'local_integration_ca.pem'));
  const configPath = path.join(root, 'src/Android/app/src/debug/res/xml/network_security_config.xml'); const config = readFileSync(configPath, 'utf8'); if (!config.includes('@raw/local_integration_ca')) writeFileSync(configPath, config.replace('<certificates src="user" />', '<certificates src="user" />\n            <certificates src="@raw/local_integration_ca" />'));
  const gradle = spawnSync('sh', ['./gradlew', ':app:assembleDebug', ':app:assembleDebugAndroidTest', '-PjavaToolchainVersion=21', ...(recoveryOnly ? ['-PtestApplicationSuffix=.recovery'] : employeeOnly ? ['-PtestApplicationSuffix=.employee'] : []), '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8', '--max-workers=2', '--console=plain'], { cwd: path.join(root, 'src/Android'), env: { ...process.env, ANDROID_HOME: path.join(os.homedir(), 'Library/Android/sdk') }, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }); writeFileSync(path.join(work, 'debug-build.log'), gradle.stdout + gradle.stderr); assert.equal(gradle.status, 0);
  for (const p of ['src/Android/app/build/outputs/apk/debug/app-debug.apk', 'src/Android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk']) device(['install', '-r', p]);
  agent = new https.Agent({ ca: readFileSync(path.join(work, 'tls.crt')), keepAlive: true });
  const env = { ...process.env, DOTNET_ROOT: '/opt/homebrew/opt/dotnet@10/libexec', ASPNETCORE_ENVIRONMENT: 'Production', ASPNETCORE_URLS: `https://127.0.0.1:${port}`, ConnectionStrings__TaskDb: accounts.runtime, ConnectionStrings__IdentityDb: accounts.identity, ConnectionStrings__SchedulerDb: accounts.scheduler, ConnectionStrings__AuditDb: accounts.audit, Jwt__Key: b64(randomBytes(64)), Security__PublicOrigin: origin, Security__KeyRingPath: path.join(work, 'keys'), Kestrel__Certificates__Default__Path: path.join(work, 'tls.crt'), Kestrel__Certificates__Default__KeyPath: path.join(work, 'tls.key') };
  cmd([dotnet, dll, '--bootstrap'], { env, input: JSON.stringify({ userName: primary.name, displayName: 'Isolated primary', password: primary.password, role: 'principal', totpSecret: primary.seed, deviceId: primary.device, devicePublicKey: primary.spki }) });
  await new Promise((resolve, reject) => { server = spawn(dotnet, [dll], { env, cwd: path.dirname(dll), stdio: ['ignore', 'pipe', 'pipe'] }); let text = ''; const timeout = setTimeout(() => reject(new Error('Production host did not start')), 20000); server.stdout.on('data', b => { text += b; if (text.includes('Now listening on:')) { clearTimeout(timeout); resolve(); } }); server.stderr.on('data', b => text += b); server.once('exit', code => { clearTimeout(timeout); reject(new Error(`Production host exited ${code}: ${text.slice(-1500)}`)); }); });
  await login(primary); await api('POST', '/api/v1/auth/crypto/authority', { publicKey: authority.public }, primary.token, 204);
  await api('POST', '/api/v1/auth/crypto/identity', { mlsPublicKey: primary.mls }, primary.token, 204);
  const primaryCert = certificate(primary.device, primary.user, primary.name, primary.mls, primary.spki, true); await api('POST', `/api/v1/auth/crypto/devices/${primary.device}/approve`, { credential: primaryCert }, primary.token, 204);
  primary.identity = crypto({ op: 'identity.enroll', key: primary.key, identity: primary.identity, credential: primaryCert, authority: authority.public }).identity;
  await api('POST', '/api/v1/auth/users', { userName: peer.name, displayName: 'Actual WASM manager peer', password: peer.password, role: 'manager', totpSecret: peer.seed, deviceId: peer.device, devicePublicKey: peer.spki }, primary.token, 201);
  const peerMe = await login(peer); check(peerMe.permissions.length === 0, 'manager peer has no implicit metadata grants');
  await api('POST', '/api/v1/auth/crypto/identity', { mlsPublicKey: peer.mls }, peer.token, 204);
  const peerCert = certificate(peer.device, peer.user, peer.name, peer.mls, peer.spki, true); await api('POST', `/api/v1/auth/crypto/devices/${peer.device}/approve`, { credential: peerCert }, primary.token, 204);
  peer.identity = crypto({ op: 'identity.enroll', key: peer.key, identity: peer.identity, credential: peerCert, authority: authority.public }).identity;
  const packages = peerCall('identity.key_packages', null, null, { count: 5 }); for (const data of packages.key_packages) await api('POST', '/api/v1/crypto/key-packages', { id: randomUUID(), package: data, expiresAt: new Date(Date.now() + 3600000).toISOString() }, peer.token, 201);
  const manager = { name: `android-${suffix}`, password: b64(randomBytes(24)), seed: base32(randomBytes(20)) };
  const oldPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), oldDevice = randomUUID();
  const created = await api('POST', '/api/v1/auth/users', { userName: manager.name, displayName: 'Actual Android test user', password: manager.password, role: employeeOnly || recoveryOnly ? 'employee' : 'manager', totpSecret: manager.seed, deviceId: recoveryOnly ? oldDevice : devicePublic.deviceId, devicePublicKey: recoveryOnly ? b64(oldPair.publicKey.export({ format: 'der', type: 'spki' })) : devicePublic.publicKey }, primary.token, 201); manager.user = created.id;
  if (!employeeOnly && !recoveryOnly) await api('PUT', `/api/v1/auth/users/${manager.user}/permissions`, { permissions: ['task.create', 'task.assign', 'task.transition', 'task.edit', 'crypto.manage', 'finance.manage', 'reports.read', 'reports.export'] }, primary.token, 204);
  else await api('PUT', `/api/v1/auth/users/${peer.user}/permissions`, { permissions: ['task.create', 'task.assign', 'crypto.manage'] }, primary.token, 204);
  const fixture = { server: origin, userName: manager.name, password: manager.password, totpSeed: manager.seed, totpCode: totp(manager.seed), deviceId: devicePublic.deviceId, authorityFingerprint: hash(Buffer.from(authority.public, 'base64')), peerUser: peer.user, peerDevice: peer.device, nonce };
  writeFileSync(path.join(work, 'fixture.json'), JSON.stringify(fixture), { mode: 0o600 }); device(['shell', '-T', `run-as ${pkg} sh -c 'mkdir -p files/live-api && cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) });
  let task, expense;
  if (!employeeOnly && !recoveryOnly) {
  await instrument('phase1RealLoginEnrollmentTaskChatFileWorkAndFinance', async (stage, facts) => {
    if (stage === 'FILE_READY') await new Promise(resolve => setTimeout(resolve, 65000)); // Replenish unchanged Production budget before WORK controls; no mutation retry.
    if (stage === 'CERT_REQUEST') { const rows = (await api('GET', '/api/v1/auth/crypto/requests')).items; const row = rows.find(r => r.deviceId === devicePublic.deviceId); assert(row); await api('POST', `/api/v1/auth/crypto/devices/${row.deviceId}/approve`, { credential: certificate(row.deviceId, row.userId, row.userName, row.mlsPublicKey, row.authPublicKey, true) }, primary.token, 204); broadcast('CERT_READY'); }
    if (stage === 'TASK_CREATED') {
      check((await request('GET', `/api/v1/tasks/${facts.task}`, undefined, peer.token)).status === 404, 'BOLA: unassigned manager cannot read another task');
      check((await request('GET', `/api/v1/tasks/${facts.task}/content`, undefined, peer.token)).status === 404, 'BOLA: unassigned manager cannot read WORK ciphertext');
    }
    if (stage === 'TASK_CREATED') { task = facts.task; check((await api('GET', `/api/v1/tasks/${task}/channels`)).items.length === 0, 'principal metadata role has no implicit crypto membership'); broadcast('TASK_CHECKED'); }
    if (stage === 'PEER_JOIN') { await join(task, 'WORK'); await join(task, 'CHAT'); const meta = await api('GET', `/api/v1/tasks/${task}`, undefined, peer.token); await api('POST', `/api/v1/tasks/${task}/acknowledge`, { expectedRevision: meta.revision }, peer.token); const id = randomUUID(); const payload = { type: 'chat.message', taskId: task, channel: 'CHAT', messageId: id, text: 'Actual WASM peer reply', replyTo: facts.ownMessage }; const encrypted = peerCall('group.encrypt', task, 'CHAT', { plaintext: b64(Buffer.from(JSON.stringify(payload))), aad: b64(Buffer.from(JSON.stringify([1, task, 'CHAT', id]))) }); await api('POST', `/api/v1/tasks/${task}/packets`, { channel: 'CHAT', kind: 'application', epoch: encrypted.epoch, sequence: 0, ciphertextBase64: encrypted.message, idempotencyKey: id }, peer.token); broadcast('PEER_SENT'); }
    if (stage === 'FILE_READY') { const rows = await readPeer(task, 'CHAT'); const file = rows.find(r => r.packet.messageId === facts.fileMessage).payload.attachment; const cipher = await api('GET', `/api/v1/tasks/${task}/channels/CHAT/attachments/${file.id}`, undefined, peer.token); const plain = crypto({ op: 'attachment.open', key: file.key, data: b64(cipher), aad: b64(Buffer.from(JSON.stringify([2, task, 'CHAT', file.id]))) }); const bytes = Buffer.from(plain.data, 'base64'); check(bytes.length === file.size && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'real Android TMA2 PNG authenticated/decrypted by WASM'); check((await api('GET', `/api/v1/tasks/${task}/channels`, undefined, peer.token)).items.every(r => r.kind !== 'FINANCE'), 'CHAT membership does not grant FINANCE'); broadcast('FILE_VERIFIED'); }
    if (stage === 'CORE_DONE') { await new Promise(resolve => setTimeout(resolve, 65000)); check((await api('GET', `/api/v1/tasks/${task}`)).phase === 3, 'actual encrypted review domain state'); const issues = (await api('GET', `/api/v1/tasks/${task}/obstacles`, undefined, peer.token)).items; check(issues.find(r => r.id === facts.obstacle).resolved, 'actual obstacle resolution and ciphertext pointers persisted'); await readPeer(task, 'WORK'); broadcast('FINANCE_START'); }
    if (stage === 'FINANCE_JOIN') { await join(task, 'FINANCE'); broadcast('FINANCE_JOINED'); }
    if (stage === 'FINANCE_APPROVE') await new Promise(resolve => setTimeout(resolve, 65000)); // Unchanged production bucket replenishment.
    if (stage === 'FINANCE_APPROVE') { expense = facts.expense; await readPeer(task, 'FINANCE'); const epoch = peerCall('group.members', task, 'FINANCE').epoch; for (const c of (await api('GET', `/api/v1/tasks/${task}/channels/FINANCE/commits?afterEpoch=${epoch}`, undefined, peer.token)).items) peerCall('group.process', task, 'FINANCE', { message: c.commit }); const row = (await api('GET', `/api/v1/tasks/${task}/expenses`, undefined, peer.token)).items.find(r => r.id === expense); const id = randomUUID(); const payload = { type: 'expense.decision', taskId: task, channel: 'FINANCE', messageId: id, expenseId: expense, expectedRevision: row.revision, state: 'approved', reason: 'Actual read-only approver encrypted proof' }; const encrypted = peerCall('group.encrypt', task, 'FINANCE', { plaintext: b64(Buffer.from(JSON.stringify(payload))), aad: b64(Buffer.from(JSON.stringify([1, task, 'FINANCE', id]))) }); const denied = await request('POST', `/api/v1/tasks/${task}/packets`, { channel: 'FINANCE', kind: 'application', epoch: encrypted.epoch, sequence: 0, ciphertextBase64: encrypted.message, idempotencyKey: id }, peer.token); check(denied.status === 403, 'read-only approver cannot arbitrary-write FINANCE packets'); await api('POST', `/api/v1/tasks/${task}/expenses/${expense}/state`, { state: 'approved', expectedRevision: row.revision, encryptedReason: encrypted.message, idempotencyKey: id, epoch: encrypted.epoch }, peer.token, 204); broadcast('FINANCE_APPROVED'); }
  });
  // Respect the unchanged Production global token bucket before a fresh instrumentation process.
  // Do not retry any uncertain mutation or change IP/limits to evade throttling.
  await new Promise(resolve => setTimeout(resolve, 65000));
  if (!contentOnly) {
  await instrument('phase2AfterActualProcessRestartAndSignedRevocationRekey', async (stage, facts) => {
    if (stage === 'REVOKE_READY') { const signed = crypto({ op: 'authority.sign_revocations', secret: authority.secret, seq: 1, revoked: [peer.device] }).signed; await api('POST', '/api/v1/auth/crypto/revocations', { signedRevocations: signed }, primary.token, 204); check((await request('GET', `/api/v1/tasks/${task}`, undefined, peer.token)).status === 401, 'signed revocation invalidates peer API session'); broadcast('REVOKED'); }
    if (stage === 'PHASE2_DONE') { const commit = facts.commits.items.at(-1); const processed = peerCall('group.process', task, 'CHAT', { message: commit.commit }); check(processed.self_removed === true, 'actual removed WASM peer processes new rekey commit'); const p = facts.packets.items.at(-1); const out = JSON.parse(wasm.cryptoCall(JSON.stringify({ op: 'group.process', key: peer.key, identity: peer.identity, group_id: `${task}:CHAT`, group: peer.groups[`${task}:CHAT`], message: p.ciphertextBase64, expected_aad: b64(Buffer.from(JSON.stringify([1, task, 'CHAT', p.messageId]))) }))); check(out.ok === false, 'revoked peer cannot decrypt post-rekey Android message'); }
  });
  await new Promise(resolve => setTimeout(resolve, 65000));
  fixture.mfaCode = totp(manager.seed);
  device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) });
  await instrument('phase3ActualMfaBackupsRotationAndRefreshInvalidation', async (stage, facts) => {
    if (stage === 'MFA_NEXT_STEP') {
      await new Promise(resolve => setTimeout(resolve, 31000)); fixture.mfaCode = totp(manager.seed);
      device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) }); broadcast('NEW_MFA_STEP');
    }
    if (stage === 'MFA_CONFIRM_READY') {
      const pending = JSON.parse(device(['exec-out', 'run-as', pkg, 'cat', 'files/live-api/mfa-pending.json']).toString());
      fixture.newMfaCode = totp(pending.secret);
      device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) }); broadcast('CONFIRM_MFA');
    }
    if (stage === 'MFA_DONE') check(facts.rotated && facts.backupReplayRejected && facts.requiresFullLogin, 'actual Android MFA rotation and one-use backup replay rejection');
  });
  } else await contentJourney(fixture, manager, devicePublic, task);
  } else if (employeeOnly) {
    await employeeJourney(fixture, manager, devicePublic);
  } else {
    const oldAccount = { device: oldDevice, pair: oldPair, name: manager.name, password: manager.password, seed: manager.seed };
    await login(oldAccount);
    const oldIdentity = crypto({ op: 'identity.create', key: b64(randomBytes(32)) });
    await api('POST', '/api/v1/auth/crypto/identity', { mlsPublicKey: oldIdentity.mls_key }, oldAccount.token, 204);
    await api('POST', `/api/v1/auth/crypto/devices/${oldDevice}/approve`, { credential: certificate(oldDevice, manager.user, manager.name, oldIdentity.mls_key, b64(oldPair.publicKey.export({ format: 'der', type: 'spki' })), false) }, primary.token, 204);
    await new Promise(resolve => setTimeout(resolve, 31000));
    const challenge = await api('GET', `/api/v1/auth/challenge?deviceId=${primary.device}`, undefined, undefined);
    const signedRevocations = crypto({ op: 'authority.sign_revocations', secret: authority.secret, seq: 1, revoked: [oldDevice] }).signed;
    const issued = await api('POST', '/api/v1/auth/recovery/tickets', { userId: manager.user, deviceId: devicePublic.deviceId, devicePublicKey: devicePublic.publicKey, confirmedFingerprint: b64(createHash('sha256').update(Buffer.from(devicePublic.publicKey, 'base64')).digest()), totp: totp(primary.seed), challengeId: challenge.id, deviceSignature: b64(sign('sha256', Buffer.from(challenge.challenge, 'base64'), primaryPair.privateKey)), signedRevocations }, primary.token);
    check((await request('GET', '/api/v1/auth/me', undefined, oldAccount.token)).status === 401, 'recovery issuance atomically revokes certified old-device sessions');
    const newSeed = base32(randomBytes(20)); Object.assign(fixture, { recoveryToken: issued.recoveryToken, newPassword: b64(randomBytes(24)), newSeed, newCode: totp(newSeed) });
    device(['shell', '-T', `run-as ${pkg} sh -c 'cat > files/live-api/in.json'`], { input: JSON.stringify(fixture) });
    await instrument('actualBoundKeyOneUseRecoveryClaim', async (stage, facts) => { if (stage === 'CLAIMED') check(facts.oneUse && !facts.accessTokenReturned && !facts.mlsApproved, 'actual key-bound one-use recovery: login only, no fake MLS/session approval'); });
  }
  writeFileSync(path.join(work, 'verification.json'), JSON.stringify({ runtime: employeeOnly ? 'actual isolated Android employee + native -> Production TLS/DB and real manager WASM peer' : 'actual Android/native -> trusted Production Kestrel/PostgreSQL + actual Node/WASM peer', assertions, records, task, expense, caSha256: hash(readFileSync(path.join(work, 'tls.crt'))), limits: ['Not actual browser UI', 'Not physical phone', 'Fixture-only public CA is debug resource; private keys remain private'] }, null, 2), { mode: 0o600 });
  console.log(`ACTUAL_LIVE_ANDROID_API_PASSED=${assertions}; PRIVATE_EVIDENCE=${work}`);
} finally {
  if (server?.exitCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); });
  agent?.destroy();
  if (dbCreated) { sql(`DROP DATABASE ${db} WITH (FORCE);`, 'postgres'); for (const role of roles) sql(`DROP ROLE ${role};`, 'postgres'); }
}
