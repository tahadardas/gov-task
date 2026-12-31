import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { matchesDomainProof } from "../src/e2ee/domainProof";
import { safeDownloadName } from "../src/e2ee/downloadName";
import { newMfaSeed } from "../src/auth/mfa";
import type { Message, Packet } from "../src/e2ee/types";
describe("authoritative domain control proof", () => {
  it("requires transition actor, ciphertext, message/packet ID, epoch, revision and phase", () => {
    const taskId = randomUUID(), messageId = randomUUID(), actor = randomUUID(); const packet: Packet = { id: randomUUID(), messageId, epoch: 2, sequence: 9, ciphertextBase64: "cipher", senderDevice: randomUUID() };
    const message: Message = { payload: { type: "task.decision", taskId, channel: "WORK", messageId, phase: 3, expectedRevision: 4, reason: "encrypted reason" }, ciphertext: "cipher", epoch: 2, sequence: 9, senderDevice: packet.senderDevice, senderUserId: actor, status: "received" };
    const record = { messageId, packetId: packet.id, epoch: 2, actorId: actor, encryptedReason: "cipher", revision: 5, to: "review" };
    expect(matchesDomainProof(message, packet, record)).toBe(true);
    for (const mutation of [{ actorId: randomUUID() }, { packetId: randomUUID() }, { messageId: randomUUID() }, { epoch: 3 }, { revision: 4 }, { to: "closed" }, { encryptedReason: "other cipher" }]) expect(matchesDomainProof(message, packet, { ...record, ...mutation })).toBe(false);
  });
  it("does not accept expense details attributed to someone other than the MLS sender", () => { const id = randomUUID(), actor = randomUUID(); const packet = { id: randomUUID(), messageId: id, senderDevice: randomUUID(), epoch: 1, sequence: 1, ciphertextBase64: "cipher" }; const message: Message = { payload: { type: "expense.details", taskId: randomUUID(), channel: "FINANCE", messageId: id, expenseId: id, amount: "80", currency: "USD", beneficiary: "test" }, senderDevice: packet.senderDevice, senderUserId: actor, epoch: 1, sequence: 1, ciphertext: "cipher", status: "received" }; expect(matchesDomainProof(message, packet, { id, submittedBy: actor, encryptedDetails: "cipher" })).toBe(true); expect(matchesDomainProof(message, packet, { id, submittedBy: randomUUID(), encryptedDetails: "cipher" })).toBe(false); });
  it("only accepts task details from the authoritative owner", () => { const id = randomUUID(), actor = randomUUID(); const packet = { id: randomUUID(), messageId: randomUUID(), senderDevice: randomUUID(), epoch: 1, sequence: 1, ciphertextBase64: "cipher" }; const message: Message = { payload: { type: "task.details", taskId: id, channel: "WORK", messageId: packet.messageId, title: "test", description: "test" }, senderDevice: packet.senderDevice, senderUserId: actor, epoch: 1, sequence: 1, ciphertext: "cipher", status: "received" }; expect(matchesDomainProof(message, packet, { id, ownerId: actor })).toBe(true); expect(matchesDomainProof(message, packet, { id, ownerId: randomUUID() })).toBe(false); });
});
describe("safe client output and MFA seed", () => {
  it("forces the authenticated MIME extension and neutralizes executable/bidi filename tricks", () => { expect(safeDownloadName("invoice.html", "application/pdf")).toBe("invoice.pdf"); expect(safeDownloadName("CON.exe", "image/png")).toBe("_CON.png"); expect(safeDownloadName("x\u202eexe.jpg", "image/jpeg")).not.toContain("\u202e"); expect(() => safeDownloadName("x", "text/html")).toThrow(); });
  it("generates actual fresh 160-bit Base32 MFA material without a default seed", () => { const first = newMfaSeed(), second = newMfaSeed(); expect(first).toMatch(/^[A-Z2-7]{32}$/); expect(first).not.toBe(second); });
});
