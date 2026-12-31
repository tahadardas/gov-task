// Matches existing Android InteropTest.kt without changing Android sources.
// Requires generated Web glue in src/Crypto/target/wasm-bindgen-web.
// Run: node tests/Crypto/wasm-android-interop.mjs w1|w2|w3|w4|verify WORK_DIRECTORY
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const [step, directory] = process.argv.slice(2);
assert(['w1', 'w2', 'w3', 'w4', 'verify'].includes(step) && directory,
  'Usage: wasm-android-interop.mjs w1|w2|w3|w4|verify WORK_DIRECTORY');
const work = resolve(directory);
await mkdir(work, { recursive: true });
const generated = new URL('../../src/Crypto/target/wasm-bindgen-web/', import.meta.url);
// Load the exact Web glue as ESM without changing its generated directory's package metadata.
const glue = await readFile(new URL('tm_crypto.js', generated), 'utf8');
const binding = await import(`data:text/javascript;base64,${Buffer.from(glue).toString('base64')}`);
const wasmBytes = await readFile(new URL('tm_crypto_bg.wasm', generated));
const wasm = binding.initSync({ module: wasmBytes });
const b64 = bytes => Buffer.from(bytes).toString('base64');
const bytes = value => Buffer.from(value, 'base64');
const sha = value => createHash('sha256').update(value).digest('base64');
const group_id = 'task:interop:CHAT';
const readJson = async name => JSON.parse(await readFile(join(work, name), 'utf8'));
async function writeJson(name, value) {
  const target = join(work, name);
  await writeFile(`${target}.tmp`, JSON.stringify(value), { mode: 0o600 });
  await rename(`${target}.tmp`, target);
}
function call(request) {
  const response = JSON.parse(binding.cryptoCall(JSON.stringify(request)));
  assert.equal(response.ok, true, `${request.op}: ${JSON.stringify(response)}`);
  return response;
}
// The legacy attachment functions remain C ABI exports in Web WASM. Use their
// documented 32-byte-key || TMA1 result and free every allocation in a finally.
function legacySeal(plaintext) {
  const p = wasm.__wbindgen_malloc(plaintext.length, 1);
  const lengthPointer = wasm.__wbindgen_malloc(4, 4);
  let result = 0;
  let resultLength = 0;
  try {
    new Uint8Array(wasm.memory.buffer, p, plaintext.length).set(plaintext);
    result = wasm.tm_attachment_seal(p, plaintext.length, lengthPointer);
    assert.notEqual(result, 0, 'legacy attachment C ABI failed');
    resultLength = new DataView(wasm.memory.buffer).getUint32(lengthPointer, true);
    const output = Buffer.from(new Uint8Array(wasm.memory.buffer, result, resultLength));
    assert.equal(output.subarray(32, 36).toString(), 'TMA1');
    return { key: b64(output.subarray(0, 32)), data: b64(output.subarray(32)) };
  } finally {
    if (result) wasm.tm_free(result, resultLength);
    wasm.__wbindgen_free(p, plaintext.length, 1);
    wasm.__wbindgen_free(lengthPointer, 4, 4);
  }
}
let state = step === 'w1' ? null : await readJson('wasm-state.json');
function request(op) {
  return { op, key: state.key, identity: state.identity, group_id, group: state.group };
}
function encrypt(plaintext, aad) {
  const output = call({ ...request('group.encrypt'), plaintext: b64(plaintext), aad: b64(aad) });
  state.group = output.group;
  return output.message;
}
function commit(add, remove) {
  const output = call({ ...request('group.commit'), add, remove });
  state.group = call({ ...request('group.merge'), group: output.group }).group;
  return output;
}
function certificate(device_id, admin, mls_key) {
  return { device_id, user_id: `user-${device_id}`, username: device_id, admin,
    managed: admin, mls_key, auth_key: '', issued_at: 0, expires_at: 4_000_000_000 };
}

switch (step) {
  case 'w1': {
    const exists = await access(join(work, 'wasm-state.json')).then(() => true, () => false);
    assert.equal(exists, false, 'Use a fresh work directory; do not overwrite an existing run');
    const android = await readJson('out.json');
    assert.equal(bytes(android.mls_key).length, 32, 'Android step1 must provide mls_key');
    const authority = call({ op: 'authority.generate' });
    const key = b64(randomBytes(32));
    const created = call({ op: 'identity.create', key });
    const credential = call({ op: 'authority.sign_cert', secret: authority.secret,
      cert: certificate('manager-pc', true, created.mls_key) }).credential;
    const enrolled = call({ op: 'identity.enroll', key, identity: created.identity,
      credential, authority: authority.public });
    state = { version: 1, key, identity: enrolled.identity, group: null,
      checks: [], wasm_sha256: sha(wasmBytes) };
    const phoneCredential = call({ op: 'authority.sign_cert', secret: authority.secret,
      cert: certificate('android-phone', false, android.mls_key) }).credential;
    await writeJson('in.json', { credential: phoneCredential, authority: authority.public });
    break;
  }
  case 'w2': {
    const android = await readJson('out.json');
    assert.equal(typeof android.key_package, 'string');
    state.group = call(request('group.create')).group;
    const { welcome } = commit([android.key_package], []);
    assert.equal(typeof welcome, 'string');
    const body = { text: 'رسالة سرية تجريبية من الحاسوب' };
    const input = { welcome };
    for (const [name, header] of [['image', '\u0089PNG synthetic'], ['pdf', '%PDF-1.7 synthetic'], ['voice', 'OggS synthetic']]) {
      const plaintext = Buffer.concat([Buffer.from(header), randomBytes(200_000)]);
      const attachment = legacySeal(plaintext);
      body[name] = { key: attachment.key, sha256: sha(plaintext) };
      input[name] = attachment.data;
    }
    input.message = encrypt(JSON.stringify(body), 'm1');
    await writeJson('in.json', input);
    break;
  }
  case 'w3': {
    const android = await readJson('out.json');
    const output = call({ ...request('group.process'), message: android.message, expected_aad: b64('m2') });
    assert.equal(output.kind, 'application');
    assert.equal(output.sender.device_id, 'android-phone');
    const body = JSON.parse(bytes(output.plaintext).toString('utf8'));
    assert.equal(body.text, 'تم الاستلام من الهاتف');
    assert.equal(bytes(android.attachment).subarray(0, 4).toString(), 'TMA1');
    const plaintext = bytes(call({ op: 'attachment.open', key: body.key,
      data: android.attachment, aad: '', allow_legacy: true }).data);
    assert.equal(sha(plaintext), body.sha256);
    state.group = output.group;
    state.checks.push('WASM verified Android MLS sender, reply text, AAD and TMA1 attachment hash');
    await writeJson('android-step3-output.json', android);
    await writeJson('in.json', { message: encrypt('رسالة بعد إعادة التشغيل', 'm3') });
    console.log(`Verified Android reply and ${plaintext.length}-byte TMA1 attachment in WASM`);
    break;
  }
  case 'w4': {
    const android = await readJson('out.json');
    assert.equal(android.text, 'رسالة بعد إعادة التشغيل');
    state.checks.push('Android output confirms process-restart message decryption');
    const removal = commit([], ['android-phone']);
    await writeJson('in.json', { commit: removal.commit, message: encrypt('بعد الإزالة', 'm4') });
    break;
  }
  case 'verify': {
    const android = await readJson('out.json');
    assert.equal(android.result, 'decrypt_failed');
    assert.equal(state.checks.length, 2, 'Run all preceding steps');
    state.checks.push('Android output confirms removal blocks subsequent message decryption');
    await writeJson('verification.json', { protocol: 'OpenMLS RFC 9420 / TMA1',
      runtime: 'Node executing generated Web WASM glue + externally run Android instrumentation',
      wasm_sha256: state.wasm_sha256, checks: state.checks,
      caveat: 'Requires archived passing Android instrumentation logs; not browser UI interoperability, not TMA2 Android coverage' });
    break;
  }
}
await writeJson('wasm-state.json', state);
console.log(`${step} completed; work directory ${work}`);
