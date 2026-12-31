import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createClientBackup, historicalCipher, importClientBackup, MAX_CLIENT_BACKUP } from "../src/crypto/clientBackup";
import { unwrapStateKey, wrapStateKey } from "../src/crypto/vault";
import { base64, binary, fileAad, groupId, messageAad } from "../src/e2ee/protocol";
import type { DurableState, Payload, RustDispatch } from "../src/e2ee/types";
const wasm = createRequire(import.meta.url)(fileURLToPath(new URL("../../Crypto/target/wasm-bindgen-node/tm_crypto.js", import.meta.url)));
const rust: RustDispatch = request => { const result = JSON.parse(wasm.cryptoCall(JSON.stringify(request))); if (!result.ok) throw new Error("Official Rust rejected backup/crypto request"); return result; };
const organisation = "https://127.0.0.1:59446";
const empty = (): DurableState => ({ version: 1, revision: 0, revocationSequence: 0, revoked: [], groups: {}, inbox: {}, outbox: {}, messages: {}, files: {}, claims: {} });
async function fixture() {
  const userId = randomUUID(), deviceId = randomUUID(), taskId = randomUUID(); const key = crypto.getRandomValues(new Uint8Array(32)); const authority = rust({ op: "authority.generate" });
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", binary(authority.public as string))), byte => byte.toString(16).padStart(2, "0")).join("");
  const state = empty(); state.pin = { publicKey: authority.public as string, fingerprint }; state.authority = { publicKey: authority.public as string, secret: authority.secret as string };
  const created = rust({ op: "identity.create", key: base64(key) }); const auth = generateKeyPairSync("ec", { namedCurve: "prime256v1" }); const now = Math.floor(Date.now() / 1000);
  const cert = { device_id: deviceId, user_id: userId, username: "synthetic-backup-owner", admin: true, managed: false, mls_key: created.mls_key, auth_key: auth.publicKey.export({ type: "spki", format: "der" }).toString("base64"), issued_at: now - 1, expires_at: now + 86400 };
  state.credential = rust({ op: "authority.sign_cert", secret: authority.secret, cert }).credential as string;
  state.identity = rust({ op: "identity.enroll", key: base64(key), identity: created.identity, credential: state.credential, authority: authority.public }).identity as string; state.mlsPublicKey = created.mls_key as string;
  for (const channel of ["CHAT", "FINANCE"] as const) { const group = rust({ op: "group.create", key: base64(key), identity: state.identity, group_id: groupId(taskId, channel) }); state.groups[groupId(taskId, channel)] = { blob: group.group as string, epoch: 0, cursor: 0, joinEpoch: 0, members: [deviceId] }; }
  function cache(payload: Payload) { const id = groupId(taskId, payload.channel), group = state.groups[id]; const encrypted = rust({ op: "group.encrypt", key: base64(key), identity: state.identity, group_id: id, group: group.blob, plaintext: base64(new TextEncoder().encode(JSON.stringify(payload))), aad: messageAad(taskId, payload.channel, payload.messageId) }); group.blob = encrypted.group as string; state.messages[payload.messageId] = { payload, ciphertext: encrypted.message as string, epoch: 0, sequence: 1, senderDevice: deviceId, senderUserId: userId, status: "sent" }; }
  const png = new Uint8Array([137,80,78,71,13,10,26,10,1,2,3,4]); const fileId = randomUUID(); const sealed = rust({ op: "attachment.seal", data: base64(png), aad: fileAad(taskId, "CHAT", fileId) });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", png)), byte => byte.toString(16).padStart(2, "0")).join("");
  const attachment = { id: fileId, key: sealed.key as string, name: "historical.png", mime: "image/png", size: png.length };
  cache({ type: "chat.message", taskId, channel: "CHAT", messageId: randomUUID(), text: "known old encrypted chat", replyTo: null, attachment }); state.files[fileId] = { metadata: attachment, epoch: 0, plaintextHash: hash };
  for (const [amount, currency] of [["80", "USD"], ["20", "USD"], ["15", "USD"], ["40", "EUR"]]) { const id = randomUUID(); cache({ type: "expense.details", taskId, channel: "FINANCE", messageId: id, expenseId: id, amount, currency, beneficiary: `known old ${amount} ${currency}` }); }
  const outId = randomUUID(); state.outbox[outId] = { id: outId, kind: "membership", path: `/api/v1/tasks/${taskId}/channels/CHAT/membership`, method: "POST", body: { originalCipher: "not replayed" }, status: "uncertain", taskId, channel: "CHAT" };
  return { userId, deviceId, taskId, key, state, fileId, sealed, png, hash, cert, authority, scope: `${userId}:${deviceId}` };
}
describe("actual worker archive codec with official Rust local.seal, no fake crypto", () => {
  it("recovers known chat, TMA2 file/hash and finance cache after loss of the old wrapping key", async () => {
    const source = await fixture(); const oldWrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); const protectedOld = await wrapStateKey(source.key, oldWrappingKey, source.scope);
    const exported = createClientBackup(source.scope, organisation, source.state, source.key, { [source.fileId]: source.sealed.data as string }, rust, true); const newScope = `${source.userId}:${randomUUID()}`;
    source.key.fill(0); // Original raw key unavailable; recovery uses ONLY archive + external recovery key.
    const newWrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); await expect(unwrapStateKey({ ...protectedOld, wrappingKey: newWrappingKey }, source.scope)).rejects.toThrow();
    const newKey = await unwrapStateKey(await wrapStateKey(crypto.getRandomValues(new Uint8Array(32)), newWrappingKey, newScope), newScope); const target = empty(); target.pin = source.state.pin;
    const archive = importClientBackup(exported.bytes, exported.recoveryKey, newScope, organisation, target, newKey, rust, true);
    expect(Object.values(archive.messages).some(row => row.payload.type === "chat.message" && row.payload.text === "known old encrypted chat")).toBe(true);
    expect(Object.values(archive.messages).filter(row => row.payload.type === "expense.details").map(row => row.payload.type === "expense.details" && `${row.payload.amount}:${row.payload.currency}`)).toEqual(["80:USD", "20:USD", "15:USD", "40:EUR"]);
    const cipher = historicalCipher(archive, source.fileId, newScope, newKey, rust); const opened = rust({ op: "attachment.open", key: archive.files[source.fileId].metadata.key, data: base64(new Uint8Array(cipher)), aad: fileAad(source.taskId, "CHAT", source.fileId), allow_legacy: false }); expect(binary(opened.data as string)).toEqual(source.png); expect(archive.files[source.fileId].plaintextHash).toBe(source.hash);
    expect(target.authority?.publicKey).toBe(target.pin?.publicKey); expect(target.identity).toBeUndefined(); expect(target.credential).toBeUndefined(); expect(target.groups).toEqual({}); expect(target.outbox).toEqual({}); expect(target.messages).toEqual({});
    const persisted = rust({ op: "local.seal", key: base64(newKey), aad: `gov-task-e2ee:v1:${newScope}`, data: base64(new TextEncoder().encode(JSON.stringify(target))) }); expect(() => rust({ op: "local.open", key: base64(newKey), aad: `gov-task-e2ee:v1:${source.scope}`, data: persisted.data })).toThrow();
    expect(new TextDecoder().decode(new Uint8Array(exported.bytes))).not.toContain(exported.recoveryKey); expect(new TextDecoder().decode(new Uint8Array(exported.bytes))).not.toContain("known old encrypted chat"); expect(JSON.stringify(archive)).not.toContain(source.state.identity); newKey.fill(0);
  });
  it("rejects wrong key, user, authority, organisation, same old device, mutation and truncation atomically", async () => {
    const source = await fixture(); const exported = createClientBackup(source.scope, organisation, source.state, source.key, { [source.fileId]: source.sealed.data as string }, rust, false); const newScope = `${source.userId}:${randomUUID()}`, newKey = crypto.getRandomValues(new Uint8Array(32));
    const attempt = (bytes = exported.bytes, recoveryKey = exported.recoveryKey, scope = newScope, org = organisation, pin = source.state.pin) => { const target = empty(); target.pin = pin; expect(() => importClientBackup(bytes, recoveryKey, scope, org, target, newKey, rust, false)).toThrow(); expect(target.archives).toBeUndefined(); expect(target.identity).toBeUndefined(); };
    attempt(exported.bytes, base64(crypto.getRandomValues(new Uint8Array(32)))); attempt(exported.bytes, exported.recoveryKey, `${randomUUID()}:${randomUUID()}`); attempt(exported.bytes, exported.recoveryKey, source.scope); attempt(exported.bytes, exported.recoveryKey, newScope, "https://other.example"); attempt(exported.bytes, exported.recoveryKey, newScope, organisation, { publicKey: source.state.pin!.publicKey, fingerprint: "0".repeat(64) });
    const altered = JSON.parse(new TextDecoder().decode(new Uint8Array(exported.bytes))); altered.ciphertext = (altered.ciphertext[0] === "A" ? "B" : "A") + altered.ciphertext.slice(1); attempt(new TextEncoder().encode(JSON.stringify(altered)).buffer); attempt(exported.bytes.slice(0, -12)); attempt(new ArrayBuffer(MAX_CLIENT_BACKUP + 1));
    expect(() => importClientBackup(exported.bytes, exported.recoveryKey, newScope, organisation, { ...empty(), pin: source.state.pin }, newKey, rust, true)).toThrow(); // No authority secret was included.
  });
  it("never restores old revoked identity as a current writer, and fresh-epoch ciphertext is inaccessible", async () => {
    const source = await fixture(); source.state.revoked.push(source.deviceId); const signed = rust({ op: "authority.sign_revocations", secret: source.authority.secret, seq: 1, revoked: [source.deviceId] }).signed; source.state.identity = rust({ op: "identity.revocations", key: base64(source.key), identity: source.state.identity, signed }).identity as string;
    expect(() => rust({ op: "group.encrypt", key: base64(source.key), identity: source.state.identity, group_id: groupId(source.taskId, "CHAT"), group: source.state.groups[groupId(source.taskId, "CHAT")].blob, plaintext: "AAAA", aad: "AAAA" })).toThrow();
    const exported = createClientBackup(source.scope, organisation, source.state, source.key, { [source.fileId]: source.sealed.data as string }, rust, false); const newKey = crypto.getRandomValues(new Uint8Array(32)), target = empty(); target.pin = source.state.pin;
    importClientBackup(exported.bytes, exported.recoveryKey, `${source.userId}:${randomUUID()}`, organisation, target, newKey, rust, false);
    expect(target.revoked).toEqual([]); expect(target.identity).toBeUndefined(); expect(target.groups).toEqual({});
    const fresh = rust({ op: "identity.create", key: base64(newKey) }); const credential = rust({ op: "authority.sign_cert", secret: source.authority.secret, cert: { ...source.cert, device_id: randomUUID(), mls_key: fresh.mls_key } }).credential; const identity = rust({ op: "identity.enroll", key: base64(newKey), identity: fresh.identity, credential, authority: source.authority.public }).identity;
    const gid = groupId(randomUUID(), "CHAT"), aad = base64(new TextEncoder().encode("new-context")), group = rust({ op: "group.create", key: base64(newKey), identity, group_id: gid }); const message = rust({ op: "group.encrypt", key: base64(newKey), identity, group_id: gid, group: group.group, plaintext: base64(new TextEncoder().encode("new epoch private")), aad });
    expect(() => rust({ op: "group.process", key: base64(source.key), identity: source.state.identity, group_id: gid, group: source.state.groups[groupId(source.taskId, "CHAT")].blob, message: message.message, expected_aad: aad })).toThrow();
    expect(() => rust({ op: "group.encrypt", key: base64(newKey), identity: target.identity, group_id: gid, group: target.groups[gid]?.blob, plaintext: "AAAA", aad })).toThrow();
  });
  it("never installs a recovered authority secret whose derived public key differs from the pin", async () => {
    const source = await fixture(); source.state.authority!.secret = rust({ op: "authority.generate" }).secret as string;
    const exported = createClientBackup(source.scope, organisation, source.state, source.key, { [source.fileId]: source.sealed.data as string }, rust, true); const target = empty(); target.pin = source.state.pin;
    expect(() => importClientBackup(exported.bytes, exported.recoveryKey, `${source.userId}:${randomUUID()}`, organisation, target, crypto.getRandomValues(new Uint8Array(32)), rust, true)).toThrow("Authority secret does not match");
    expect(target.authority).toBeUndefined(); expect(target.archives).toBeUndefined();
  });
});
