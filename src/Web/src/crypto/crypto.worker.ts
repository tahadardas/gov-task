/// <reference lib="webworker" />
import { bytesToBase64 } from "../auth/device";
import { encodeCommand, parseCryptoResult } from "./protocol";
import { loadProtectedStateKey, validateScope } from "./vault";
import type { CryptoCommand, CryptoSmoke, WorkerRequest, WorkerResponse } from "./types";
import { OperationalRuntime } from "../e2ee/runtime";
import { base64 } from "../e2ee/protocol";
import { cryptoErrorCode } from "./errors";
import { isRecord } from "../api/client";
import { backupActor, backupStepUp } from "./backupStepUp";
import { createClientBackup, historicalCipher, importClientBackup, MAX_CLIENT_BACKUP } from "./clientBackup";
import { loadCipherFile, loadState, saveState } from "../e2ee/store";
import { binary, fileAad, sniffFile } from "../e2ee/protocol";
const context = self as unknown as DedicatedWorkerGlobalScope;
let rawKey: Uint8Array<ArrayBuffer> | null = null;
let dispatch: ((request: string) => string) | null = null;
let scope: string | null = null;
let busy = false;
let runtime: OperationalRuntime | null = null;
let mode: "authenticated" | "ephemeral" | null = null;
function call(command: CryptoCommand) {
  if (!rawKey || !dispatch) throw new Error("Crypto worker is not initialized");
  if (!["identity.create", "identity.info", "local.seal", "local.open"].includes(command.op)) throw new Error("Use durable operational commands; raw state-mutating dispatch is not exposed");
  const request = JSON.parse(encodeCommand(command));
  // Strings in JS/WASM cannot be reliably zeroized. This is NOT a managed/RESTRICTED environment.
  return parseCryptoResult(dispatch(JSON.stringify({ ...request, key: bytesToBase64(rawKey) })));
}
async function bindings() {
  if (!context.isSecureContext || !crypto.subtle || !indexedDB) throw new Error("Secure crypto capabilities unavailable");
  if (dispatch) return;
  const gluePath = "/crypto/tm_crypto.js";
  const glue = await import(/* @vite-ignore */ gluePath) as { default: (options: { module_or_path: URL }) => Promise<unknown>; cryptoCall: (request: string) => string };
  await glue.default({ module_or_path: new URL("/crypto/tm_crypto_bg.wasm", context.location.origin) });
  if (typeof glue.cryptoCall !== "function") throw new Error("Official crypto dispatcher unavailable");
  dispatch = glue.cryptoCall;
}
async function authenticatedDevice(nextScope: string): Promise<string> {
  const response = await fetch("/api/v1/auth/me", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Authenticated session required before opening user keys");
  const user: unknown = await response.json(); const [userId, deviceId] = nextScope.split(":"); if (!isRecord(user) || user.userId !== userId || user.deviceId !== deviceId) throw new Error("Authenticated key scope mismatch");
  const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open("gov-task-device", 1); req.onupgradeneeded = () => req.transaction?.abort(); req.onsuccess = () => resolve(req.result); req.onerror = req.onblocked = () => reject(new Error("Local approved device identity required")); });
  try { const identity = await new Promise<unknown>((resolve, reject) => { if (!db.objectStoreNames.contains("identity")) { reject(new Error("Local device identity missing")); return; } const tx = db.transaction("identity", "readonly"); const req = tx.objectStore("identity").get("current"); tx.oncomplete = () => resolve(req.result); tx.onerror = tx.onabort = () => reject(new Error("Local identity read failed")); });
    if (!isRecord(identity) || identity.deviceId !== deviceId) throw new Error("Local device ID does not match authenticated key scope"); const privateKey = identity.privateKey as CryptoKey; const publicKey = identity.publicKey as CryptoKey;
    if (!(privateKey instanceof CryptoKey) || !(publicKey instanceof CryptoKey) || privateKey.type !== "private" || privateKey.extractable !== false || privateKey.algorithm?.name !== "ECDSA" || (privateKey.algorithm as EcKeyAlgorithm).namedCurve !== "P-256" || !privateKey.usages.includes("sign") || publicKey.type !== "public" || publicKey.algorithm?.name !== "ECDSA" || (publicKey.algorithm as EcKeyAlgorithm).namedCurve !== "P-256") throw new Error("Nonexportable approved P-256 device identity required");
    const probe = crypto.getRandomValues(new Uint8Array(32)); const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, probe); const matches = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, signature, probe); probe.fill(0); if (!matches) throw new Error("Local device private/public key pair mismatch");
    return base64(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey)));
  } finally { db.close(); }
}
async function initialize(nextScope: string) {
  validateScope(nextScope);
  if (mode === "ephemeral" || scope && scope !== nextScope) throw new Error("Close worker before changing key scope/mode");
  const authPublicKey = await authenticatedDevice(nextScope);
  if (mode === "authenticated" && rawKey && dispatch) return;
  await bindings(); rawKey = await loadProtectedStateKey(nextScope); scope = nextScope; mode = "authenticated";
  runtime = new OperationalRuntime(scope, request => {
    if (!dispatch || !rawKey) throw new Error("Crypto not initialized");
    return parseCryptoResult(dispatch(JSON.stringify(request.op === "attachment.open" ? request : { ...request, key: base64(rawKey) })), 128 * 1024 * 1024);
  }, authPublicKey);
}
async function initializeSmoke() {
  if (mode === "authenticated") throw new Error("Operational keys cannot be switched into ephemeral smoke mode");
  await bindings(); rawKey = crypto.getRandomValues(new Uint8Array(32)); mode = "ephemeral"; scope = null; runtime = null;
}
function smoke(): CryptoSmoke {
  const created = call({ op: "identity.create" });
  if (typeof created.identity !== "string" || typeof created.mls_key !== "string") throw new Error("Crypto identity smoke failed");
  const info = call({ op: "identity.info", identity: created.identity });
  if (info.mls_key !== created.mls_key) throw new Error("Crypto identity smoke failed");
  const plain = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const sealed = call({ op: "local.seal", aad: "browser-readiness-smoke-v1", data: plain });
  if (typeof sealed.data !== "string") throw new Error("Crypto local smoke failed");
  const opened = call({ op: "local.open", aad: "browser-readiness-smoke-v1", data: sealed.data });
  if (opened.data !== plain) throw new Error("Crypto local smoke failed");
  return { wasm: true, identityCreated: true, localRoundTrip: true, restricted: false };
}
async function clientBackup(command: import("./types").ClientBackupCommand): Promise<unknown> {
  if (mode !== "authenticated" || !scope || !rawKey || !dispatch || !navigator.locks) throw new Error("Authenticated client backup worker required");
  if (!command || !["backup.export", "backup.import", "backup.history", "backup.file"].includes(command.op)) throw new Error("Unsupported client backup command");
  if (new TextEncoder().encode(JSON.stringify({ ...command, ...("bytes" in command ? { bytes: undefined } : {}) })).length > 4096) throw new Error("Client backup command limit");
  if (command.op === "backup.import" && (!(command.bytes instanceof ArrayBuffer) || command.bytes.byteLength > MAX_CLIENT_BACKUP || typeof command.recoveryKey !== "string" || command.recoveryKey.length !== 44)) throw new Error("Invalid client backup import size/key");
  await authenticatedDevice(scope);
  const actor = "stepUp" in command ? await backupStepUp(scope, command.stepUp) : await backupActor(scope);
  const currentScope = scope; const currentKey = rawKey;
  const rawDispatch: import("../e2ee/types").RustDispatch = request => parseCryptoResult(dispatch!(JSON.stringify(request)), 128 * 1024 * 1024);
  const local: import("../e2ee/types").RustDispatch = request => rawDispatch({ ...request, key: base64(currentKey) });
  return navigator.locks.request(`gov-task-state:${currentScope}`, async () => {
    const state = await loadState(currentScope, local);
    if (command.op === "backup.history") return Object.values(state.archives ?? {}).map(archive => ({ archiveId: archive.header.archiveId, oldDeviceId: archive.header.oldDeviceId, createdAt: archive.header.createdAt, items: Object.entries(archive.messages).map(([id, row]) => { const p = row.payload; const attachment = (p.type === "chat.message" || p.type === "expense.invoice") && p.attachment ? { id: p.attachment.id, name: p.attachment.name, mime: p.attachment.mime, size: p.attachment.size, available: Boolean(archive.files[p.attachment.id]) } : undefined; return { id, type: p.type, taskId: p.taskId, channel: p.channel, text: p.type === "chat.message" ? p.text : p.type === "task.details" ? `${p.title}\n${p.description}` : p.type === "expense.details" ? `${p.amount} ${p.currency} · ${p.beneficiary}` : p.type === "expense.decision" ? `${p.state} · ${p.reason}` : p.type === "obstacle.details" ? p.description : p.type === "obstacle.resolution" ? p.resolution : p.type === "task.decision" ? p.reason : "دليل فاتورة مؤرشف", ...(attachment ? { attachment } : {}) }; }) }));
    if (command.op === "backup.file") {
      const archive = state.archives?.[command.archiveId]; const file = archive?.files[command.fileId]; if (!archive || !file) throw new Error("Historical attachment required");
      const message = Object.values(archive.messages).find(row => (row.payload.type === "chat.message" || row.payload.type === "expense.invoice") && row.payload.attachment?.id === command.fileId); if (!message) throw new Error("Historical attachment pointer required");
      const cipher = historicalCipher(archive, command.fileId, currentScope, currentKey, rawDispatch);
      try { const opened = rawDispatch({ op: "attachment.open", key: file.metadata.key, aad: fileAad(message.payload.taskId, message.payload.channel, command.fileId), data: base64(new Uint8Array(cipher)), allow_legacy: false }); const bytes = binary(String(opened.data), 25 * 1024 * 1024); const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join(""); if (bytes.length !== file.metadata.size || sniffFile(bytes) !== file.metadata.mime || hash !== file.plaintextHash) { bytes.fill(0); throw new Error("Historical file integrity mismatch"); } return { bytes: bytes.buffer, name: file.metadata.name, mime: file.metadata.mime, sha256: hash }; } finally { new Uint8Array(cipher).fill(0); }
    }
    const rootResponse = await fetch("/api/v1/auth/crypto/authority", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!rootResponse.ok) throw new Error("Pinned authority confirmation required"); const root: unknown = await rootResponse.json();
    if (!state.pin || !isRecord(root) || root.publicKey !== state.pin.publicKey) throw new Error("Independent organisation authority pin required");
    if (command.op === "backup.export") {
      if (typeof command.includeAuthority !== "boolean" || command.includeAuthority && !actor.principal) throw new Error("Primary role required for authority backup");
      const cipherFiles: Record<string, string> = {}; let fileBytes = 0; for (const id of Object.keys(state.files)) { const bytes = await loadCipherFile(currentScope, id); try { fileBytes += bytes.byteLength; if (fileBytes > MAX_CLIENT_BACKUP / 2) throw new Error("Client backup file limit"); cipherFiles[id] = base64(new Uint8Array(bytes)); } finally { new Uint8Array(bytes).fill(0); } }
      return createClientBackup(currentScope, context.location.origin, state, currentKey, cipherFiles, rawDispatch, command.includeAuthority);
    }
    if (typeof command.restoreAuthority !== "boolean" || command.restoreAuthority && !actor.principal) throw new Error("Primary role required for authority recovery");
    try { const archive = importClientBackup(command.bytes, command.recoveryKey, currentScope, context.location.origin, state, currentKey, rawDispatch, command.restoreAuthority); await saveState(currentScope, state, local); return { archiveId: archive.header.archiveId, recoveredMessages: Object.keys(archive.messages).length, recoveredFiles: Object.keys(archive.files).length, readOnly: true, authorityRestored: command.restoreAuthority }; } finally { new Uint8Array(command.bytes).fill(0); }
  });
}
context.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || !Number.isSafeInteger(request.id) || request.id < 1) return;
  let response: WorkerResponse;
  if (busy) { context.postMessage({ id: request.id, ok: false, error: "Crypto worker busy" }); return; }
  busy = true;
  try {
    if (request.kind === "initialize") { await initialize(request.scope); response = { id: request.id, ok: true, result: null }; }
    else if (request.kind === "initializeSmoke") { await initializeSmoke(); response = { id: request.id, ok: true, result: null }; }
    else if (request.kind === "call") response = { id: request.id, ok: true, result: call(request.command) };
    else if (request.kind === "smoke") response = { id: request.id, ok: true, result: smoke() };
    else if (request.kind === "backup") response = { id: request.id, ok: true, result: await clientBackup(request.command) };
    else if (request.kind === "operational") { if (!runtime) throw new Error("Crypto not initialized"); const command = request.command; if ("bytes" in command) { if (!(command.bytes instanceof ArrayBuffer) || command.bytes.byteLength > 25 * 1024 * 1024) throw new Error("Attachment request too large"); } else if ("samples" in command) { if (!(command.samples instanceof ArrayBuffer) || command.samples.byteLength > 48000 * 60 * 4 || command.samples.byteLength % 4 !== 0) throw new Error("Voice request too large"); } else if (new TextEncoder().encode(JSON.stringify(command)).length > 256 * 1024) throw new Error("Operational request too large"); response = { id: request.id, ok: true, result: await runtime.execute(command) }; }
    else throw new Error("Unsupported crypto request");
  } catch (error) {
    // Never log request, response, keys, plaintext, or Rust error detail.
    response = { id: request.id, ok: false, error: cryptoErrorCode(error) };
  } finally { busy = false; }
  const result = response.ok ? response.result : null;
  context.postMessage(response, result && typeof result === "object" && "bytes" in result && result.bytes instanceof ArrayBuffer ? [result.bytes] : []);
};
