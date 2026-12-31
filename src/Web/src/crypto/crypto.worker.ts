/// <reference lib="webworker" />
import { bytesToBase64 } from "../auth/device";
import { encodeCommand, parseCryptoResult } from "./protocol";
import { loadProtectedStateKey, validateScope } from "./vault";
import type { CryptoCommand, CryptoSmoke, WorkerRequest, WorkerResponse } from "./types";
const context = self as unknown as DedicatedWorkerGlobalScope;
let rawKey: Uint8Array<ArrayBuffer> | null = null;
let dispatch: ((request: string) => string) | null = null;
let scope: string | null = null;
let busy = false;
function call(command: CryptoCommand) {
  if (!rawKey || !dispatch) throw new Error("Crypto worker is not initialized");
  const request = JSON.parse(encodeCommand(command));
  // Strings in JS/WASM cannot be reliably zeroized. This is NOT a managed/RESTRICTED environment.
  return parseCryptoResult(dispatch(JSON.stringify({ ...request, key: bytesToBase64(rawKey) })));
}
async function initialize(nextScope: string) {
  validateScope(nextScope);
  if (!context.isSecureContext || !crypto.subtle || !indexedDB) throw new Error("Secure crypto capabilities unavailable");
  if (scope && scope !== nextScope) throw new Error("Close worker before changing accounts");
  if (dispatch && rawKey) return;
  const gluePath = "/crypto/tm_crypto.js";
  const glue = await import(/* @vite-ignore */ gluePath) as { default: (options: { module_or_path: URL }) => Promise<unknown>; cryptoCall: (request: string) => string };
  await glue.default({ module_or_path: new URL("/crypto/tm_crypto_bg.wasm", context.location.origin) });
  if (typeof glue.cryptoCall !== "function") throw new Error("Official crypto dispatcher unavailable");
  rawKey = await loadProtectedStateKey(nextScope); dispatch = glue.cryptoCall; scope = nextScope;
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
context.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || !Number.isSafeInteger(request.id) || request.id < 1) return;
  let response: WorkerResponse;
  if (busy) { context.postMessage({ id: request.id, ok: false, error: "Crypto worker busy" }); return; }
  busy = true;
  try {
    if (request.kind === "initialize") { await initialize(request.scope); response = { id: request.id, ok: true, result: null }; }
    else if (request.kind === "call") response = { id: request.id, ok: true, result: call(request.command) };
    else if (request.kind === "smoke") response = { id: request.id, ok: true, result: smoke() };
    else throw new Error("Unsupported crypto request");
  } catch {
    // Never log request, response, keys, plaintext, or Rust error detail.
    response = { id: request.id, ok: false, error: "Crypto unavailable or operation rejected; no insecure fallback" };
  } finally { busy = false; }
  context.postMessage(response);
};
