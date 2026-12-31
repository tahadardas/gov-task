import { createPublicKey, verify, webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bytesToBase64, decodeChallenge, signatureToDer } from "../src/auth/device";

describe("real WebCrypto device proof", () => {
  it("creates a nonexportable P-256 private key and a server-verifiable DER signature", async () => {
    const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    expect(keys.privateKey.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey("pkcs8", keys.privateKey)).rejects.toThrow();
    const challenge = webcrypto.getRandomValues(new Uint8Array(32));
    const decoded = decodeChallenge(bytesToBase64(challenge));
    const raw = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, decoded);
    const spki = await webcrypto.subtle.exportKey("spki", keys.publicKey);
    const publicKey = createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" });
    const der = signatureToDer(new Uint8Array(raw));
    expect(verify("sha256", challenge, publicKey, der)).toBe(true);
    const modified = challenge.slice(); modified[0] ^= 1;
    expect(verify("sha256", modified, publicKey, der)).toBe(false);
  });
  it("DER canonicalizes positive integers and high-bit sign padding", () => {
    const raw = new Uint8Array(64); raw[31] = 0x80; raw[63] = 1;
    expect(Array.from(signatureToDer(raw))).toEqual([0x30, 7, 0x02, 2, 0, 0x80, 0x02, 1, 1]);
    expect(() => signatureToDer(new Uint8Array(63))).toThrow();
  });
  it.each(["", "plaintext", bytesToBase64(new Uint8Array(31)), bytesToBase64(new Uint8Array(33)), bytesToBase64(new Uint8Array(32)).replace(/=$/, "")])("rejects malformed or non-32-byte challenges %#", value => { expect(() => decodeChallenge(value)).toThrow(); });
});
