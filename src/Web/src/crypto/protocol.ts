import { isRecord } from "../api/client";
import type { CryptoCommand, CryptoResult } from "./types";
export const MAX_CRYPTO_REQUEST_BYTES = 256 * 1024;
const operations = new Set(["identity.create", "identity.info", "identity.enroll", "identity.revocations", "identity.key_packages", "group.create", "group.commit", "group.merge", "group.discard", "group.members", "group.renew_credential", "group.join", "group.encrypt", "group.process", "local.seal", "local.open"]);
export function encodeCommand(command: CryptoCommand): string {
  if (!isRecord(command) || !operations.has(command.op as string) || "key" in command || "secret" in command) throw new Error("Unsupported crypto command");
  if ("group_id" in command && command.group_id.toUpperCase().endsWith(":RESTRICTED")) throw new Error("RESTRICTED is not supported in the browser");
  if (command.op === "group.process" && typeof command.expected_aad !== "string") throw new Error("Authenticated message context is required");
  if ((command.op === "local.seal" || command.op === "local.open") && !["browser-readiness-smoke-v1", "cross-worker-smoke-v1"].includes(command.aad)) throw new Error("Diagnostic local operations cannot open operational private state");
  if (command.op === "identity.key_packages" && (typeof command.count !== "number" || !Number.isInteger(command.count) || command.count < 1 || command.count > 20)) throw new Error("Invalid key package count");
  const json = JSON.stringify(command);
  if (new TextEncoder().encode(json).length > MAX_CRYPTO_REQUEST_BYTES) throw new Error("Crypto request too large");
  return json;
}
export function parseCryptoResult(json: string, maxBytes = 4 * 1024 * 1024): CryptoResult {
  if (json.length > maxBytes) throw new Error("Crypto response too large");
  const value: unknown = JSON.parse(json);
  if (!isRecord(value) || value.ok !== true) {
    // Rust detail can contain identities or implementation internals; never forward it.
    const code = isRecord(value) && typeof value.error === "string" && /^[a-z_]{1,64}$/.test(value.error) ? value.error : "invalid_response";
    throw new Error(`Crypto operation failed: ${code}`);
  }
  return value as CryptoResult;
}
