// Fixture-contract self-check with BOTH peers in Node/WASM. NOT Android evidence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { cryptoCall } = require('../../src/Crypto/target/wasm-bindgen-node/tm_crypto.js');
const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tm-wasm-fixture-selfcheck-'));
fs.writeFileSync(path.join(work, 'SELF-CHECK-NOT-ANDROID.txt'), 'Both peers ran in Node/WASM. No Android instrumentation was executed.');
const b64 = value => Buffer.from(value).toString('base64');
const bytes = value => Buffer.from(value, 'base64');
const sha = value => createHash('sha256').update(value).digest('base64');
const group_id = 'task:interop:CHAT';
function call(req) {
  const response = JSON.parse(cryptoCall(JSON.stringify(req)));
  assert.equal(response.ok, true, JSON.stringify(response));
  return response;
}
const input = () => JSON.parse(fs.readFileSync(path.join(work, 'in.json'), 'utf8'));
function output(value) { fs.writeFileSync(path.join(work, 'out.json'), JSON.stringify(value), { mode: 0o600 }); }
function run(step) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'wasm-android-interop.mjs'), step, work], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
}
const phone = { key: b64(randomBytes(32)) };
const created = call({ op: 'identity.create', ...phone });
phone.identity = created.identity;
output({ mls_key: created.mls_key });
run('w1');
phone.identity = call({ op: 'identity.enroll', ...phone, ...input() }).identity;
const packages = call({ op: 'identity.key_packages', ...phone, count: 1 });
phone.identity = packages.identity;
output({ key_package: packages.key_packages[0] });
run('w2');
const fixture = input();
const joined = call({ op: 'group.join', ...phone, group_id, welcome: fixture.welcome });
phone.identity = joined.identity;
phone.group = joined.group;
const received = call({ op: 'group.process', ...phone, group_id, message: fixture.message, expected_aad: b64('m1') });
phone.group = received.group;
assert.equal(received.sender.device_id, 'manager-pc');
const body = JSON.parse(bytes(received.plaintext));
assert.equal(body.text, 'رسالة سرية تجريبية من الحاسوب');
for (const name of ['image', 'pdf', 'voice']) {
  assert.equal(bytes(fixture[name]).subarray(0, 4).toString(), 'TMA1');
  const plaintext = bytes(call({ op: 'attachment.open', key: body[name].key, data: fixture[name], aad: '', allow_legacy: true }).data);
  assert.equal(sha(plaintext), body[name].sha256);
}
// Reuse a valid legacy attachment to exercise the fixture reply contract.
const reply = JSON.stringify({ text: 'تم الاستلام من الهاتف', key: body.pdf.key, sha256: body.pdf.sha256 });
const encrypted = call({ op: 'group.encrypt', ...phone, group_id, plaintext: b64(reply), aad: b64('m2') });
phone.group = encrypted.group;
output({ message: encrypted.message, attachment: fixture.pdf });
run('w3');
const restarted = call({ op: 'group.process', ...phone, group_id, message: input().message });
phone.group = restarted.group;
output({ text: bytes(restarted.plaintext).toString('utf8') });
run('w4');
const removalFixture = input();
const removed = call({ op: 'group.process', ...phone, group_id, message: removalFixture.commit });
assert.equal(removed.self_removed, true);
phone.group = removed.group;
const rejected = JSON.parse(cryptoCall(JSON.stringify({ op: 'group.process', ...phone, group_id, message: removalFixture.message })));
assert.equal(rejected.error, 'decrypt_failed');
output({ result: rejected.error });
run('verify');
console.log(`PASS fixture contract only (both peers Node/WASM; NOT Android proof): ${work}`);
