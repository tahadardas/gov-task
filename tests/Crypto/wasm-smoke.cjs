// Run after generating --target nodejs glue into src/Crypto/target/wasm-bindgen-node.
// This tests WASM under Node, NOT a browser or Android interoperability.
const assert = require('node:assert/strict');
const { cryptoCall } = require('../../src/Crypto/target/wasm-bindgen-node/tm_crypto.js');
const b64 = value => Buffer.from(value).toString('base64');
function call(request) {
  const response = JSON.parse(cryptoCall(JSON.stringify(request)));
  assert.equal(response.ok, true, JSON.stringify(response));
  return response;
}
const authority = call({ op: 'authority.generate' });
function device(name, admin) {
  const key = b64(Buffer.alloc(32, name.length));
  const created = call({ op: 'identity.create', key });
  const cert = { device_id: name, user_id: name, username: name, admin, managed: true,
    mls_key: created.mls_key, auth_key: '', issued_at: 0, expires_at: 4_000_000_000 };
  const signed = call({ op: 'authority.sign_cert', secret: authority.secret, cert });
  return { key, identity: call({ op: 'identity.enroll', key, identity: created.identity,
    credential: signed.credential, authority: authority.public }).identity };
}
const manager = device('manager', true);
const phone = device('phone', false);
const group_id = 'task:wasm-smoke:CHAT';
manager.group = call({ op: 'group.create', ...manager, group_id }).group;
const packageResult = call({ op: 'identity.key_packages', ...phone, count: 1 });
phone.identity = packageResult.identity;
const commit = call({ op: 'group.commit', ...manager, group_id,
  add: packageResult.key_packages, remove: [] });
manager.group = call({ op: 'group.merge', ...manager, group: commit.group, group_id }).group;
const joined = call({ op: 'group.join', ...phone, group_id, welcome: commit.welcome });
phone.identity = joined.identity;
phone.group = joined.group;
const aad = b64('msg-1');
const plaintext = b64('رسالة WASM مصادق عليها');
const encrypted = call({ op: 'group.encrypt', ...manager, group_id, plaintext, aad });
manager.group = encrypted.group;
const opened = call({ op: 'group.process', ...phone, group_id,
  message: encrypted.message, expected_aad: aad });
assert.equal(opened.plaintext, plaintext);
assert.equal(opened.sender.device_id, 'manager');
phone.group = opened.group;
assert.equal(JSON.parse(cryptoCall(JSON.stringify({ op: 'group.process', ...phone, group_id,
  message: encrypted.message }))).ok, false);
const context = b64(JSON.stringify([group_id, 'msg-1', 'file-1', 'a.txt', 'text/plain', 7]));
const attachment = call({ op: 'attachment.seal', data: b64('payload'), aad: context });
assert.equal(attachment.version, 2);
assert.equal(call({ op: 'attachment.open', key: attachment.key,
  data: attachment.data, aad: context }).data, b64('payload'));
assert.equal(JSON.parse(cryptoCall(JSON.stringify({ op: 'attachment.open', key: attachment.key,
  data: attachment.data, aad: b64('different context') }))).ok, false);
const info = call({ op: 'identity.info', ...manager });
const cert = { ...info.cert, username: 'renewed-manager', issued_at: Math.floor(Date.now() / 1000) - 1,
  expires_at: Math.floor(Date.now() / 1000) + 90 * 24 * 60 * 60 };
const renewedCredential = call({ op: 'authority.sign_cert', secret: authority.secret, cert }).credential;
const renewal = call({ op: 'group.renew_credential', ...manager, group_id, credential: renewedCredential });
assert.equal(renewal.welcome, null);
manager.identity = renewal.identity;
manager.group = renewal.group;
assert.equal(JSON.parse(cryptoCall(JSON.stringify({ op: 'group.encrypt', ...manager, group_id,
  plaintext: b64('must wait'), aad }))).error, 'commit_pending');
// In production merge only after the delivery API accepts renewal.base_epoch.
manager.group = call({ op: 'group.merge', ...manager, group_id }).group;
phone.group = call({ op: 'group.process', ...phone, group_id, message: renewal.commit }).group;
const afterRenewal = call({ op: 'group.encrypt', ...manager, group_id, plaintext: b64('after renewal'), aad });
manager.group = afterRenewal.group;
const renewedMessage = call({ op: 'group.process', ...phone, group_id, message: afterRenewal.message, expected_aad: aad });
assert.equal(renewedMessage.plaintext, b64('after renewal'));
assert.equal(renewedMessage.sender.username, 'renewed-manager');
console.log('PASS: Node WASM OpenMLS enrollment/join/message/replay, TMA2 context binding and staged credential renewal');
