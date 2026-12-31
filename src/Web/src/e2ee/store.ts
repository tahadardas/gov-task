import type { DurableState, RustDispatch } from "./types";
import { base64, binary, utf8 } from "./protocol";
type RecordValue = { revision: number; ciphertext: string };
const empty = (): DurableState => ({ version: 1, revision: 0, revocationSequence: 0, revoked: [], groups: {}, inbox: {}, outbox: {}, messages: {}, files: {}, claims: {} });
function open(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const req = indexedDB.open("gov-task-e2ee", 2); req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("documents")) req.result.createObjectStore("documents"); if (!req.result.objectStoreNames.contains("files")) req.result.createObjectStore("files"); }; req.onsuccess = () => resolve(req.result); req.onerror = req.onblocked = () => reject(new Error("Encrypted state storage unavailable")); }); }
export async function loadState(scope: string, dispatch: RustDispatch): Promise<DurableState> {
  const db = await open();
  try {
    const record = await new Promise<RecordValue | undefined>((resolve, reject) => { const tx = db.transaction("documents", "readonly"); const req = tx.objectStore("documents").get(scope); tx.oncomplete = () => resolve(req.result); tx.onerror = tx.onabort = () => reject(new Error("Encrypted state read failed")); });
    if (!record) return empty();
    const out = dispatch({ op: "local.open", aad: `gov-task-e2ee:v1:${scope}`, data: record.ciphertext });
    if (typeof out.data !== "string") throw new Error("Corrupt encrypted state");
    const state = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(binary(out.data, 32 * 1024 * 1024))) as DurableState;
    if (state.version !== 1 || state.revision !== record.revision || !Number.isSafeInteger(state.revision) || !state.groups || !state.outbox || !state.messages || !state.inbox || !state.files) throw new Error("Corrupt encrypted state"); return state;
  } finally { db.close(); }
}
export async function loadCipherFile(scope: string, id: string): Promise<ArrayBuffer> { const db = await open(); try { const result = await new Promise<ArrayBuffer | undefined>((resolve, reject) => { const tx = db.transaction("files", "readonly"); const req = tx.objectStore("files").get(`${scope}:${id}`); tx.oncomplete = () => resolve(req.result); tx.onerror = tx.onabort = () => reject(new Error("Cipher file read failed")); }); if (result instanceof ArrayBuffer) return result; } finally { db.close(); }
  // Read-only compatibility with the earlier ciphertext-only prototype; no keys/plaintext are migrated.
  const legacy = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open("gov-task-cipher-files", 1); req.onupgradeneeded = () => req.transaction?.abort(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(new Error("Cipher file missing")); }); try { return await new Promise((resolve, reject) => { const tx = legacy.transaction("files", "readonly"); const req = tx.objectStore("files").get(`${scope}:${id}`); tx.oncomplete = () => req.result instanceof ArrayBuffer ? resolve(req.result) : reject(new Error("Cipher file missing")); tx.onerror = tx.onabort = () => reject(new Error("Cipher file read failed")); }); } finally { legacy.close(); }
}
export async function saveState(scope: string, state: DurableState, dispatch: RustDispatch, file?: { id: string; bytes: ArrayBuffer }): Promise<void> {
  const previous = state.revision; const next = { ...state, revision: previous + 1 };
  const encoded = utf8(JSON.stringify(next)); if (encoded.length > 32 * 1024 * 1024) throw new Error("Encrypted state quota exceeded; no write was transmitted"); const out = dispatch({ op: "local.seal", aad: `gov-task-e2ee:v1:${scope}`, data: base64(encoded) }); encoded.fill(0);
  if (typeof out.data !== "string") throw new Error("Encrypted state seal failed");
  const db = await open();
  try { await new Promise<void>((resolve, reject) => { const tx = db.transaction(file ? ["documents", "files"] : ["documents"], "readwrite"); const store = tx.objectStore("documents"); const req = store.get(scope); req.onsuccess = () => { if ((req.result?.revision ?? 0) !== previous) { tx.abort(); return; } if (file) tx.objectStore("files").put(file.bytes, `${scope}:${file.id}`); store.put({ revision: next.revision, ciphertext: out.data }, scope); }; tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(new Error("Concurrent state update: reload without re-encrypting")); }); state.revision = next.revision; }
  finally { db.close(); }
}
