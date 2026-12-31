import { describe, expect, it } from "vitest";
import { encodeCommand, MAX_CRYPTO_REQUEST_BYTES, parseCryptoResult } from "../src/crypto/protocol";
import { unwrapStateKey, validateScope, wrapStateKey } from "../src/crypto/vault";
import type { CryptoCommand } from "../src/crypto/types";
import { validateWorkerBundleUrl } from "../src/crypto/trustedWorker";
const scope = "eead13c8-739b-4878-b6a9-1427cf2a5b5d:4344cfd7-4528-40cf-b7f1-47f4c834534d";
describe("official crypto worker boundaries", () => {
  it("allows only the exact same-origin Vite production worker bundle URL", () => {
    const expected = "https://example.org/assets/crypto.worker-abc123.js";
    expect(validateWorkerBundleUrl(expected, expected, "https://example.org")).toBe(expected);
    for (const value of ["https://evil.example/assets/crypto.worker-abc123.js", "https://example.org/assets/crypto.worker-other.js", "https://example.org/assets/crypto.worker-abc123.js?code=bad", "https://example.org/assets/crypto.worker-abc123.js#bad", "javascript:alert(1)", "blob:https://example.org/abc", "/assets/crypto.worker-abc123.js"]) expect(() => validateWorkerBundleUrl(value, expected, "https://example.org")).toThrow();
    expect(() => validateWorkerBundleUrl("https://example.org/assets/unrelated.js", "https://example.org/assets/unrelated.js", "https://example.org")).toThrow();
  });
  it("uses documented JSON operations and rejects raw state keys and authority signing", () => {
    expect(JSON.parse(encodeCommand({ op: "identity.create" }))).toEqual({ op: "identity.create" });
    expect(() => encodeCommand({ op: "identity.create", key: "never accepted" } as CryptoCommand)).toThrow();
    expect(() => encodeCommand({ op: "authority.generate" } as unknown as CryptoCommand)).toThrow();
    expect(JSON.parse(encodeCommand({ op: "group.renew_credential", identity: "sealed-identity", group_id: "task:WORK", group: "sealed-group", credential: "signed-public-credential" })).op).toBe("group.renew_credential");
  });
  it("always blocks browser RESTRICTED and missing authenticated context", () => {
    expect(() => encodeCommand({ op: "group.create", identity: "", group_id: "task:RESTRICTED" })).toThrow();
    expect(() => encodeCommand({ op: "group.process", identity: "", group_id: "task:WORK", group: "", message: "" } as CryptoCommand)).toThrow();
    expect(() => encodeCommand({ op: "local.open", aad: "gov-task-e2ee:v1:private-root-state", data: "" })).toThrow();
  });
  it("bounds requests by UTF-8 size and key package count", () => {
    expect(() => encodeCommand({ op: "local.seal", aad: "", data: "a".repeat(MAX_CRYPTO_REQUEST_BYTES) })).toThrow();
    expect(() => encodeCommand({ op: "identity.key_packages", identity: "", count: 21 })).toThrow();
  });
  it("does not expose Rust error details or unvalidated error strings", () => {
    expect(() => parseCryptoResult('{"ok":false,"error":"bad_request","detail":"PRIVATE KEY"}')).toThrow("bad_request");
    try { parseCryptoResult('{"ok":false,"error":"PRIVATE KEY","detail":"SECRET"}'); } catch (error) { expect(String(error)).not.toMatch(/PRIVATE KEY|SECRET/); }
    expect(parseCryptoResult('{"ok":true,"identity":"real-binary-field"}').ok).toBe(true);
  });
  it("wraps an actual raw Rust state key with nonexportable AES-GCM and account/device AAD", async () => {
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const record = await wrapStateKey(raw, wrappingKey, scope);
    expect(record.wrappingKey.extractable).toBe(false); expect(record.ciphertext.byteLength).toBe(48);
    await expect(crypto.subtle.exportKey("raw", record.wrappingKey)).rejects.toThrow();
    expect(await unwrapStateKey(record, scope)).toEqual(raw);
    await expect(unwrapStateKey(record, scope.replace("eead", "dead"))).rejects.toThrow();
    const tampered = record.ciphertext.slice(0); new Uint8Array(tampered)[0] ^= 1;
    await expect(unwrapStateKey({ ...record, ciphertext: tampered }, scope)).rejects.toThrow();
    raw.fill(0);
  });
  it("rejects exportable wrapping keys and invalid account scopes", async () => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    await expect(wrapStateKey(new Uint8Array(32), key, scope)).rejects.toThrow();
    expect(() => validateScope("arbitrary-device")).toThrow();
  });
});
