import { ApiClient, isRecord } from "../api/client";

export type DeviceIdentity = { deviceId: string; privateKey: CryptoKey; publicKey: CryptoKey; publicKeySpki: string };
export type DeviceMetadata = { platform: "web"; deviceType: "browser" | "desktop" | "phone" | "tablet"; manufacturer: string | null; model: string | null; osName: string | null; osVersion: string | null; appVersion: string | null; browserName: string | null; browserVersion: string | null };
type StoredIdentity = Omit<DeviceIdentity, "publicKeySpki">;
let identityPromise: Promise<DeviceIdentity> | null = null;
const blocker = "تعذر إنشاء هوية جهاز آمنة. يلزم HTTPS وWebCrypto وIndexedDB مع السماح بالتخزين. تسجيل الدخول محظور.";

export function bytesToBase64(bytes: Uint8Array): string { return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join("")); }
export function decodeChallenge(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error("تحدي الجهاز غير صالح.");
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  if (bytes.length !== 32 || bytesToBase64(bytes) !== value) throw new Error("تحدي الجهاز غير صالح.");
  return bytes;
}

/** WebCrypto emits IEEE P1363 r||s; the API requires ASN.1 DER ECDSA. */
export function signatureToDer(signature: Uint8Array): Uint8Array<ArrayBuffer> {
  if (signature.length !== 64) throw new Error("Invalid P-256 signature length");
  const integer = (input: Uint8Array): number[] => {
    let first = 0;
    while (first < input.length - 1 && input[first] === 0) first++;
    const bytes = Array.from(input.subarray(first));
    if (bytes[0] & 0x80) bytes.unshift(0);
    return [0x02, bytes.length, ...bytes];
  };
  const body = [...integer(signature.subarray(0, 32)), ...integer(signature.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

function validStored(value: unknown): value is StoredIdentity {
  if (!isRecord(value) || typeof value.deviceId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.deviceId)) return false;
  const privateKey = value.privateKey as CryptoKey | undefined;
  const publicKey = value.publicKey as CryptoKey | undefined;
  return privateKey?.type === "private" && privateKey.extractable === false && privateKey.algorithm?.name === "ECDSA" && (privateKey.algorithm as EcKeyAlgorithm).namedCurve === "P-256" && privateKey.usages.length === 1 && privateKey.usages[0] === "sign" && publicKey?.type === "public" && publicKey.algorithm?.name === "ECDSA" && (publicKey.algorithm as EcKeyAlgorithm).namedCurve === "P-256";
}

async function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("gov-task-device", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("identity");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(blocker));
    request.onblocked = () => reject(new Error(blocker));
  });
}
function readIdentity(db: IDBDatabase): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("identity", "readonly");
    const request = transaction.objectStore("identity").get("current");
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(new Error(blocker));
  });
}
function persistIdentity(db: IDBDatabase, candidate: StoredIdentity): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("identity", "readwrite");
    const store = transaction.objectStore("identity");
    const request = store.get("current");
    let selected: unknown;
    request.onsuccess = () => { selected = request.result ?? candidate; if (request.result === undefined) store.add(candidate, "current"); };
    transaction.oncomplete = () => resolve(selected);
    transaction.onabort = transaction.onerror = () => reject(new Error(blocker));
  });
}
async function loadIdentity(): Promise<DeviceIdentity> {
  if (!window.isSecureContext || !globalThis.crypto?.subtle || !globalThis.indexedDB) throw new Error(blocker);
  const db = await openDatabase();
  try {
    let identity = await readIdentity(db);
    if (identity === undefined) {
      const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
      identity = await persistIdentity(db, { deviceId: crypto.randomUUID(), privateKey: keys.privateKey, publicKey: keys.publicKey });
    }
    if (!validStored(identity)) throw new Error(blocker);
    const publicKeySpki = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("spki", identity.publicKey)));
    return { ...identity, publicKeySpki };
  } finally { db.close(); }
}
export function getDeviceIdentity(): Promise<DeviceIdentity> {
  if (!identityPromise) identityPromise = loadIdentity().catch(() => { identityPromise = null; throw new Error(blocker); });
  return identityPromise;
}

/** Reports non-sensitive browser capabilities without sending the raw user-agent. */
export function collectWebDeviceMetadata(): DeviceMetadata {
  const ua = navigator.userAgent;
  const uaData = (navigator as Navigator & { userAgentData?: { model?: string; brands?: { brand: string; version: string }[] } }).userAgentData;
  const android = /Android\s+([\d.]+)/i.exec(ua); const ios = /(?:iPhone OS|CPU OS)\s+([\d_]+)/i.exec(ua);
  const os = android ? ["Android", android[1]] : ios ? ["iOS", ios[1].replace(/_/g, ".")] : /Windows NT\s+([\d.]+)/i.test(ua) ? ["Windows", /Windows NT\s+([\d.]+)/i.exec(ua)![1]] : /Mac OS X\s+([\d_]+)/i.test(ua) ? ["macOS", /Mac OS X\s+([\d_]+)/i.exec(ua)![1].replace(/_/g, ".")] : /Linux/i.test(ua) ? ["Linux", null] : [null, null];
  const deviceType = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "tablet" : /Mobile|iPhone|Android/i.test(ua) ? "phone" : "desktop";
  const browser = uaData?.brands?.find(item => !/Not.?A.?Brand/i.test(item.brand)) ?? (/Edg\/([\d.]+)/.test(ua) ? { brand: "Edge", version: /Edg\/([\d.]+)/.exec(ua)![1] } : /Chrome\/([\d.]+)/.test(ua) ? { brand: "Chrome", version: /Chrome\/([\d.]+)/.exec(ua)![1] } : /Firefox\/([\d.]+)/.test(ua) ? { brand: "Firefox", version: /Firefox\/([\d.]+)/.exec(ua)![1] } : /Version\/([\d.]+).*Safari\//.test(ua) ? { brand: "Safari", version: /Version\/([\d.]+).*Safari\//.exec(ua)![1] } : null);
  return { platform: "web", deviceType, manufacturer: null, model: uaData?.model?.trim() || null, osName: os[0], osVersion: os[1], appVersion: null, browserName: browser?.brand ?? null, browserVersion: browser?.version ?? null };
}
export async function proveDevice(api: ApiClient, identity: DeviceIdentity): Promise<{ challengeId: string; deviceSignature: string }> {
  const challenge = await api.request(`/api/v1/auth/challenge?${new URLSearchParams({ deviceId: identity.deviceId })}`, { allowUnauthorized: true });
  if (!isRecord(challenge) || typeof challenge.id !== "string" || !challenge.id) throw new Error("تحدي الجهاز غير صالح.");
  const bytes = decodeChallenge(challenge.challenge);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey, bytes);
  return { challengeId: challenge.id, deviceSignature: bytesToBase64(signatureToDer(new Uint8Array(signature))) };
}
