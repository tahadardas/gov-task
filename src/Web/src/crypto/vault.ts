import { validUuid } from "../api/management";
export type WrappedStateKey = { version: 1; wrappingKey: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
function aad(scope: string): Uint8Array<ArrayBuffer> { return new TextEncoder().encode(`gov-task:rust-state-key:v1:${scope}`); }
export function validateScope(scope: string) {
  const ids = scope.split(":");
  if (ids.length !== 2 || !ids.every(validUuid)) throw new Error("Invalid crypto account/device scope");
}
export async function wrapStateKey(raw: Uint8Array<ArrayBuffer>, wrappingKey: CryptoKey, scope: string): Promise<WrappedStateKey> {
  validateScope(scope);
  if (raw.length !== 32 || wrappingKey.extractable || wrappingKey.algorithm.name !== "AES-GCM" || (wrappingKey.algorithm as AesKeyAlgorithm).length !== 256) throw new Error("Invalid protected state key");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(scope), tagLength: 128 }, wrappingKey, raw);
  return { version: 1, wrappingKey, iv, ciphertext };
}
export async function unwrapStateKey(record: WrappedStateKey, scope: string): Promise<Uint8Array<ArrayBuffer>> {
  validateScope(scope);
  if (record.version !== 1 || record.wrappingKey?.extractable !== false || record.wrappingKey.algorithm.name !== "AES-GCM" || (record.wrappingKey.algorithm as AesKeyAlgorithm).length !== 256 || !(record.iv instanceof Uint8Array) || record.iv.length !== 12 || !(record.ciphertext instanceof ArrayBuffer) || record.ciphertext.byteLength !== 48) throw new Error("Corrupt protected state key");
  const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv, additionalData: aad(scope), tagLength: 128 }, record.wrappingKey, record.ciphertext));
  if (raw.length !== 32) { raw.fill(0); throw new Error("Corrupt protected state key"); }
  return raw;
}
function openVault(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("gov-task-crypto", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("vault");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error("Crypto storage unavailable"));
  });
}
async function existing(db: IDBDatabase, scope: string): Promise<WrappedStateKey | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("vault", "readonly"); const request = tx.objectStore("vault").get(scope);
    tx.oncomplete = () => resolve(request.result); tx.onabort = tx.onerror = () => reject(new Error("Crypto storage unavailable"));
  });
}
async function selectOrPersist(db: IDBDatabase, scope: string, candidate: WrappedStateKey): Promise<WrappedStateKey> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("vault", "readwrite"); const store = tx.objectStore("vault"); const request = store.get(scope);
    let selected: WrappedStateKey;
    request.onsuccess = () => { selected = request.result ?? candidate; if (request.result === undefined) store.add(candidate, scope); };
    tx.oncomplete = () => resolve(selected); tx.onabort = tx.onerror = () => reject(new Error("Crypto storage unavailable"));
  });
}
/** Raw Rust keys exist only inside the worker while running; persisted records contain ciphertext. */
export async function loadProtectedStateKey(scope: string): Promise<Uint8Array<ArrayBuffer>> {
  validateScope(scope); const db = await openVault();
  try {
    let record = await existing(db, scope);
    if (record === undefined) {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const raw = crypto.getRandomValues(new Uint8Array(32));
      try { record = await selectOrPersist(db, scope, await wrapStateKey(raw, key, scope)); } finally { raw.fill(0); }
    }
    return await unwrapStateKey(record, scope);
  } finally { db.close(); }
}
