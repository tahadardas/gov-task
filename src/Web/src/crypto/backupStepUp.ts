import { isRecord } from "../api/client";
import { bytesToBase64, decodeChallenge, signatureToDer } from "../auth/device";
import { validateScope } from "./vault";
export type BackupStepUp = { userName: string; password: string; totp: string };
async function json(path: string, body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) { const csrf = await json("/api/v1/auth/csrf"); if (!isRecord(csrf) || typeof csrf.token !== "string") throw new Error("Backup CSRF required"); headers["X-CSRF-Token"] = csrf.token; headers["Content-Type"] = "application/json"; }
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", redirect: "error", method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Client backup authentication required"); return response.json();
}
export async function backupActor(scope: string): Promise<{ principal: boolean }> {
  validateScope(scope); const actor = await json("/api/v1/auth/me"); const [userId, deviceId] = scope.split(":");
  if (!isRecord(actor) || actor.userId !== userId || actor.deviceId !== deviceId) throw new Error("Client backup actor mismatch"); return { principal: actor.role === "principal" };
}
export async function backupStepUp(scope: string, proof: BackupStepUp): Promise<{ principal: boolean }> {
  await backupActor(scope); if (!proof || typeof proof.userName !== "string" || proof.userName.length > 256 || typeof proof.password !== "string" || !proof.password || proof.password.length > 256 || !/^[0-9]{6}$/.test(proof.totp)) throw new Error("Explicit password and fresh MFA required");
  const deviceId = scope.split(":")[1];
  const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open("gov-task-device", 1); request.onupgradeneeded = () => request.transaction?.abort(); request.onsuccess = () => resolve(request.result); request.onerror = request.onblocked = () => reject(new Error("Approved local device required")); });
  try {
    const identity = await new Promise<unknown>((resolve, reject) => { const tx = db.transaction("identity", "readonly"); const request = tx.objectStore("identity").get("current"); tx.oncomplete = () => resolve(request.result); tx.onerror = tx.onabort = () => reject(new Error("Local identity read failed")); });
    if (!isRecord(identity) || identity.deviceId !== deviceId || !(identity.privateKey instanceof CryptoKey) || identity.privateKey.type !== "private" || identity.privateKey.extractable || identity.privateKey.algorithm.name !== "ECDSA" || (identity.privateKey.algorithm as EcKeyAlgorithm).namedCurve !== "P-256") throw new Error("Approved nonexportable device proof required");
    const challenge = await json(`/api/v1/auth/challenge?${new URLSearchParams({ deviceId })}`); if (!isRecord(challenge) || typeof challenge.id !== "string") throw new Error("Fresh device challenge required");
    const bytes = decodeChallenge(challenge.challenge); const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey, bytes); bytes.fill(0);
    // Existing normal login is the explicit step-up; no new server endpoint,
    // local TOTP check, consumed backup code or unapproved-device shortcut.
    await json("/api/v1/auth/login", { ...proof, deviceId, challengeId: challenge.id, deviceSignature: bytesToBase64(signatureToDer(new Uint8Array(signature))), client: "web" });
    return await backupActor(scope);
  } finally { db.close(); }
}
