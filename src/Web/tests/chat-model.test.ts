import { describe, expect, it } from "vitest";
import { conversationState, delivery, layoutRows, linkify, chatMessages, pendingRead, pendingReceipts } from "../src/chat/model";
import { validatePayload } from "../src/e2ee/protocol";
import type { Message, Payload } from "../src/e2ee/types";

const task = "11111111-1111-4111-8111-111111111111";
const me = { device: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user: "a1a1a1a1-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const peer = { device: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", user: "b1b1b1b1-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const owner = { device: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", user: "c1c1c1c1-cccc-4ccc-8ccc-cccccccccccc" };
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
function msg(from: typeof me, payload: Omit<Payload, "taskId" | "channel"> & { type: Payload["type"] }, status: Message["status"] = from === me ? "sent" : "received"): Message {
  return { payload: { taskId: task, channel: "CHAT", ...payload } as Payload, senderDevice: from.device, senderUserId: from.user, sequence: seq, status, ciphertext: "x", epoch: 1, at: `2027-01-02T10:${String(seq).padStart(2, "0")}:00Z` };
}
const view = (messages: Message[]) => ({ messages, members: [me.device, peer.device, owner.device] });

describe("conversation events", () => {
  it("applies edits only from the original author and keeps the original", () => {
    const original = msg(me, { type: "chat.message", messageId: id(), text: "أصل", replyTo: null });
    const forged = msg(peer, { type: "chat.edit", messageId: id(), targetMessageId: original.payload.messageId, text: "تزوير" });
    const edit = msg(me, { type: "chat.edit", messageId: id(), targetMessageId: original.payload.messageId, text: "معدل" });
    const state = conversationState(view([original, forged, edit]));
    expect(state.edits.get(original.payload.messageId)?.text).toBe("معدل");
    expect(state.edits.get(original.payload.messageId)?.count).toBe(1);
    expect(chatMessages(view([original, forged, edit]))).toHaveLength(1);
  });
  it("allows deletion by the author or the task owner only", () => {
    const a = msg(peer, { type: "chat.message", messageId: id(), text: "أ", replyTo: null });
    const b = msg(peer, { type: "chat.message", messageId: id(), text: "ب", replyTo: null });
    const byOther = msg(me, { type: "chat.delete", messageId: id(), targetMessageId: a.payload.messageId });
    const byOwner = msg(owner, { type: "chat.delete", messageId: id(), targetMessageId: b.payload.messageId });
    const state = conversationState(view([a, b, byOther, byOwner]), owner.user);
    expect(state.deleted.has(a.payload.messageId)).toBe(false);
    expect(state.deleted.get(b.payload.messageId)?.byUserId).toBe(owner.user);
  });
  it("tracks the latest pin state and drops deleted pins", () => {
    const a = msg(me, { type: "chat.message", messageId: id(), text: "أ", replyTo: null });
    const pin = msg(peer, { type: "chat.pin", messageId: id(), targetMessageId: a.payload.messageId, pinned: true });
    expect(conversationState(view([a, pin])).pinned).toEqual([a.payload.messageId]);
    const unpin = msg(me, { type: "chat.pin", messageId: id(), targetMessageId: a.payload.messageId, pinned: false });
    expect(conversationState(view([a, pin, unpin])).pinned).toEqual([]);
  });
  it("distinguishes stored, partial delivery, delivery and read from authenticated events", () => {
    const mine = msg(me, { type: "chat.message", messageId: id(), text: "مرحبا", replyTo: null });
    const v0 = view([mine]);
    expect(delivery(v0, mine, me.device).state).toBe("stored");
    const receipt = msg(peer, { type: "message.receipt", messageId: id(), targetMessageId: mine.payload.messageId, targetSenderDevice: me.device, recipientDevice: peer.device, recipientUser: peer.user } as never);
    const spoofed = msg(owner, { type: "message.receipt", messageId: id(), targetMessageId: mine.payload.messageId, targetSenderDevice: me.device, recipientDevice: peer.device, recipientUser: peer.user } as never);
    expect(delivery(view([mine, receipt, spoofed]), mine, me.device)).toMatchObject({ state: "partial", delivered: 1, expected: 2 });
    const read = msg(peer, { type: "chat.read", messageId: id(), targetMessageId: mine.payload.messageId });
    const v1 = view([mine, receipt, read]);
    expect(delivery(v1, mine, me.device, conversationState(v1)).state).toBe("partialRead");
    const read2 = msg(owner, { type: "chat.read", messageId: id(), targetMessageId: mine.payload.messageId });
    const v2 = view([mine, receipt, read, read2]);
    expect(delivery(v2, mine, me.device, conversationState(v2)).state).toBe("read");
    expect(delivery(view([{ ...mine, status: "pending" }]), { ...mine, status: "pending" }, me.device).state).toBe("pending");
  });
  it("queues receipts and reads only for unacknowledged incoming messages", () => {
    const incoming = msg(peer, { type: "chat.message", messageId: id(), text: "وارد", replyTo: null });
    expect(pendingReceipts(view([incoming]), me.device)).toHaveLength(1);
    expect(pendingRead(view([incoming]), me.device)?.payload.messageId).toBe(incoming.payload.messageId);
    const read = msg(me, { type: "chat.read", messageId: id(), targetMessageId: incoming.payload.messageId });
    expect(pendingRead(view([incoming, read]), me.device)).toBeNull();
  });
  it("groups consecutive messages and inserts date separators", () => {
    const a = msg(peer, { type: "chat.message", messageId: id(), text: "1", replyTo: null });
    const b = msg(peer, { type: "chat.message", messageId: id(), text: "2", replyTo: null });
    const rows = layoutRows(chatMessages(view([a, b])), null);
    expect(rows[0].kind).toBe("date");
    expect(rows.filter(row => row.kind === "message").map(row => row.kind === "message" && [row.first, row.last])).toEqual([[true, false], [false, true]]);
  });
  it("links only http(s) URLs and never javascript:", () => {
    expect(linkify("انظر https://intranet.example/a، شكراً").find(part => part.href)?.href).toBe("https://intranet.example/a");
    expect(linkify("javascript:alert(1)").some(part => part.href)).toBe(false);
  });
  it("validates event payload shape and channel", () => {
    const target = id(); const messageId = id();
    expect(validatePayload({ type: "chat.edit", taskId: task, channel: "CHAT", messageId, targetMessageId: target, text: "ن" }, task, "CHAT", messageId).type).toBe("chat.edit");
    expect(() => validatePayload({ type: "chat.edit", taskId: task, channel: "CHAT", messageId, targetMessageId: messageId, text: "ن" }, task, "CHAT", messageId)).toThrow();
    expect(() => validatePayload({ type: "chat.pin", taskId: task, channel: "WORK", messageId, targetMessageId: target, pinned: true }, task, "WORK", messageId)).toThrow();
    expect(() => validatePayload({ type: "chat.message", taskId: task, channel: "CHAT", messageId, text: "x", replyTo: null, mentions: ["not-a-uuid"] }, task, "CHAT", messageId)).toThrow();
  });
});
