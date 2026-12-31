// Worker-only archive codec. Callers must authenticate/step up and hold the state
// lock. This module never sends a key, original bundle or plaintext to the server.
import { isRecord } from "../api/client";
import { validUuid } from "../api/management";
import { base64, binary, utf8, validatePayload } from "../e2ee/protocol";
import type { DurableState, Message, RustDispatch } from "../e2ee/types";
import { validateScope } from "./vault";

export const MAX_CLIENT_BACKUP = 16 * 1024 * 1024;
export type BackupHeader = { version: 1; archiveId: string; userId: string; oldDeviceId: string; organisation: string; authorityFingerprint: string; createdAt: string };
export type HistoricalArchive = { header: BackupHeader; messages: Record<string, Message>; files: DurableState["files"]; groups: Record<string, { epoch: number; cursor: number }>; protectedSource: string };
type Bundle = { header: BackupHeader; rawStateKey: string; encryptedState: string; cipherFiles: Record<string, string> };
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const text = (value: unknown): string => { if (typeof value !== "string") throw new Error("Invalid backup crypto result"); return value; };
export function backupAad(header: BackupHeader): string {
  return JSON.stringify(["gov-task-client-backup", header.version, header.userId, header.organisation, header.authorityFingerprint, header.oldDeviceId, header.archiveId, header.createdAt]);
}
function header(value: unknown): BackupHeader {
  if (!isRecord(value) || !exact(value, ["version", "archiveId", "userId", "oldDeviceId", "organisation", "authorityFingerprint", "createdAt"]) || value.version !== 1 || ![value.archiveId, value.userId, value.oldDeviceId].every(validUuid) || typeof value.organisation !== "string" || value.organisation.length > 256 || new URL(value.organisation).origin !== value.organisation || !value.organisation.startsWith("https://") || typeof value.authorityFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.authorityFingerprint) || typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt) throw new Error("Invalid client backup header");
  return value as BackupHeader;
}
function decodeJson(bytes: Uint8Array): unknown { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
function checkedState(value: unknown): DurableState {
  if (!isRecord(value) || value.version !== 1 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0 || !Number.isSafeInteger(value.revocationSequence) || Number(value.revocationSequence) < 0 || !Array.isArray(value.revoked) || !value.revoked.every(validUuid) || !["messages", "files", "groups", "outbox", "inbox", "claims"].every(field => isRecord(value[field]))) throw new Error("Invalid backup state");
  const state = value as DurableState;
  if (Object.keys(state.messages).length > 10000 || Object.keys(state.groups).length > 300 || Object.keys(state.files).length > 50 || Object.keys(state.outbox).length > 10000) throw new Error("Backup state limit");
  for (const [id, message] of Object.entries(state.messages)) {
    if (!validUuid(id) || !isRecord(message) || !isRecord(message.payload) || !validUuid(message.senderDevice) || !validUuid(message.senderUserId) || !Number.isSafeInteger(message.epoch) || message.epoch < 0 || message.sequence !== null && (!Number.isSafeInteger(message.sequence) || message.sequence < 0) || !["pending", "uncertain", "sent", "received", "rejected"].includes(message.status)) throw new Error("Invalid historical message");
    validatePayload(message.payload, message.payload.taskId, message.payload.channel, id); binary(message.ciphertext, 1024 * 1024);
  }
  for (const [id, file] of Object.entries(state.files)) {
    if (!validUuid(id) || !isRecord(file) || !isRecord(file.metadata) || file.metadata.id !== id || typeof file.plaintextHash !== "string" || !/^[a-f0-9]{64}$/.test(file.plaintextHash) || !Number.isSafeInteger(file.epoch)) throw new Error("Invalid historical attachment");
    const message = Object.values(state.messages).find(row => (row.payload.type === "chat.message" || row.payload.type === "expense.invoice") && row.payload.attachment?.id === id);
    if (!message || !(message.payload.type === "chat.message" || message.payload.type === "expense.invoice") || JSON.stringify(message.payload.attachment) !== JSON.stringify(file.metadata)) throw new Error("Attachment pointer has no validated message");
  }
  for (const [id, group] of Object.entries(state.groups)) {
    const [taskId, channel] = id.split(":");
    if (!validUuid(taskId) || !["WORK", "CHAT", "FINANCE"].includes(channel) || id !== `${taskId}:${channel}` || !isRecord(group) || !Number.isSafeInteger(group.epoch) || group.epoch < 0 || !Number.isSafeInteger(group.cursor) || group.cursor < 0 || typeof group.blob !== "string") throw new Error("Invalid archived group");
  }
  return state;
}
export function createClientBackup(scope: string, organisation: string, state: DurableState, rawKey: Uint8Array<ArrayBuffer>, cipherFiles: Record<string, string>, dispatch: RustDispatch, includeAuthority: boolean): { bytes: ArrayBuffer; recoveryKey: string; name: string } {
  validateScope(scope); if (rawKey.length !== 32 || !state.pin || state.pin.publicKey !== state.authority?.publicKey && includeAuthority) throw new Error("Pinned client backup authority required");
  const [userId, oldDeviceId] = scope.split(":"); const h = header({ version: 1, archiveId: crypto.randomUUID(), userId, oldDeviceId, organisation, authorityFingerprint: state.pin.fingerprint, createdAt: new Date().toISOString() });
  const snapshot = structuredClone(state); delete snapshot.backupCodes; delete snapshot.archives; if (!includeAuthority) delete snapshot.authority;
  checkedState(snapshot);
  const encoded = utf8(JSON.stringify(snapshot)); let recovery: Uint8Array<ArrayBuffer> | null = null;
  try {
    if (encoded.length > MAX_CLIENT_BACKUP / 2) throw new Error("Client backup state limit");
    const encryptedState = text(dispatch({ op: "local.seal", key: base64(rawKey), aad: `gov-task-e2ee:v1:${scope}`, data: base64(encoded) }).data);
    const bundle: Bundle = { header: h, rawStateKey: base64(rawKey), encryptedState, cipherFiles };
    const plain = utf8(JSON.stringify(bundle)); if (plain.length > MAX_CLIENT_BACKUP / 2) { plain.fill(0); throw new Error("Client backup size limit"); }
    recovery = crypto.getRandomValues(new Uint8Array(32)); const recoveryKey = base64(recovery);
    let sealed: string; try { sealed = text(dispatch({ op: "local.seal", key: recoveryKey, aad: backupAad(h), data: base64(plain) }).data); } finally { plain.fill(0); }
    const archive = utf8(JSON.stringify({ header: h, ciphertext: sealed })); if (archive.length > MAX_CLIENT_BACKUP) throw new Error("Client backup size limit");
    return { bytes: archive.buffer as ArrayBuffer, recoveryKey, name: `${crypto.randomUUID()}.gbackup` };
  } finally { encoded.fill(0); recovery?.fill(0); }
}
export function importClientBackup(bytes: ArrayBuffer, recoveryKey: string, scope: string, organisation: string, state: DurableState, newKey: Uint8Array<ArrayBuffer>, dispatch: RustDispatch, restoreAuthority: boolean): HistoricalArchive {
  validateScope(scope); if (bytes.byteLength < 128 || bytes.byteLength > MAX_CLIENT_BACKUP || newKey.length !== 32 || !state.pin || binary(recoveryKey, 32).length !== 32) throw new Error("Invalid client backup import");
  const envelope = decodeJson(new Uint8Array(bytes)); if (!isRecord(envelope) || !exact(envelope, ["header", "ciphertext"])) throw new Error("Invalid client backup envelope"); const h = header(envelope.header);
  if (h.userId !== scope.split(":")[0] || h.oldDeviceId === scope.split(":")[1] || h.organisation !== organisation || h.authorityFingerprint !== state.pin.fingerprint) throw new Error("Backup owner, new device or pinned organisation mismatch");
  const plain = binary(text(dispatch({ op: "local.open", key: recoveryKey, aad: backupAad(h), data: text(envelope.ciphertext) }).data), MAX_CLIENT_BACKUP / 2);
  let oldKey: Uint8Array | null = null;
  try {
    const bundle = decodeJson(plain); if (!isRecord(bundle) || !exact(bundle, ["header", "rawStateKey", "encryptedState", "cipherFiles"]) || JSON.stringify(header(bundle.header)) !== JSON.stringify(h) || !isRecord(bundle.cipherFiles)) throw new Error("Invalid encrypted client bundle");
    oldKey = binary(text(bundle.rawStateKey), 32); if (oldKey.length !== 32) throw new Error("Invalid archived state key");
    const opened = binary(text(dispatch({ op: "local.open", key: base64(oldKey), aad: `gov-task-e2ee:v1:${h.userId}:${h.oldDeviceId}`, data: text(bundle.encryptedState) }).data), MAX_CLIENT_BACKUP / 2);
    let historical: DurableState; try { historical = checkedState(decodeJson(opened)); } finally { opened.fill(0); }
    if (historical.pin?.publicKey !== state.pin.publicKey || historical.pin?.fingerprint !== state.pin.fingerprint || historical.backupCodes || historical.archives) throw new Error("Historical authority or format mismatch");
    if (Object.keys(bundle.cipherFiles).length !== Object.keys(historical.files).length) throw new Error("Missing historical cipher file");
    for (const [id, data] of Object.entries(bundle.cipherFiles)) { if (!historical.files[id]) throw new Error("Unknown historical cipher file"); const cipher = binary(text(data), 25 * 1024 * 1024); if (new TextDecoder().decode(cipher.subarray(0, 4)) !== "TMA2") throw new Error("Historical attachment is not TMA2"); }
    if (restoreAuthority) { if (!historical.authority || historical.authority.publicKey !== state.pin.publicKey || text(dispatch({ op: "authority.public", secret: historical.authority.secret }).public) !== state.pin.publicKey || state.authority && state.authority.publicKey !== historical.authority.publicKey) throw new Error("Authority secret does not match independent pin"); }
    const protectedSource = text(dispatch({ op: "local.seal", key: base64(newKey), aad: JSON.stringify(["gov-task-historical-source", 1, scope, h.archiveId]), data: base64(plain) }).data);
    const archive: HistoricalArchive = { header: h, messages: historical.messages, files: historical.files, groups: Object.fromEntries(Object.entries(historical.groups).map(([id, group]) => [id, { epoch: group.epoch, cursor: group.cursor }])), protectedSource };
    if (state.archives?.[h.archiveId]) throw new Error("Archive already imported; no duplicate restore"); if (Object.keys(state.archives ?? {}).length >= 3) throw new Error("Historical archive quota");
    // Old MLS identity, credentials, actionable outbox and groups NEVER populate
    // current state. Only the independently checked institution authority may.
    if (restoreAuthority) state.authority = historical.authority;
    (state.archives ??= {})[h.archiveId] = archive;
    return archive;
  } finally { plain.fill(0); oldKey?.fill(0); }
}
export function historicalCipher(archive: HistoricalArchive, id: string, scope: string, key: Uint8Array<ArrayBuffer>, dispatch: RustDispatch): ArrayBuffer {
  const plain = binary(text(dispatch({ op: "local.open", key: base64(key), aad: JSON.stringify(["gov-task-historical-source", 1, scope, archive.header.archiveId]), data: archive.protectedSource }).data), MAX_CLIENT_BACKUP / 2);
  try { const bundle = decodeJson(plain); if (!isRecord(bundle) || !isRecord(bundle.cipherFiles) || !archive.files[id]) throw new Error("Historical attachment missing"); return binary(text(bundle.cipherFiles[id]), 25 * 1024 * 1024).buffer as ArrayBuffer; } finally { plain.fill(0); }
}
