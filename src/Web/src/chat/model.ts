import type { GroupView } from "../e2ee/engine";
import type { Message, Payload } from "../e2ee/types";
import { dayKey } from "../ui/format";

export type ChatPayload = Extract<Payload, { type: "chat.message" }>;
export type ChatMessage = Message & { payload: ChatPayload };
export type Delivery = { state: "pending" | "uncertain" | "stored" | "partial" | "delivered" | "partialRead" | "read" | "failed"; delivered: number; expected: number; read: number };

export const isChat = (message: Message): message is ChatMessage => message.payload.type === "chat.message";

/** Authenticated order: server sequence first, then local pending messages by compose time. */
export function chatMessages(view: Pick<GroupView, "messages">): ChatMessage[] {
  return view.messages.filter(isChat).slice().sort((a, b) => {
    if (a.sequence !== null && b.sequence !== null) return a.sequence - b.sequence;
    if (a.sequence !== null) return -1; if (b.sequence !== null) return 1;
    return (a.at ?? "").localeCompare(b.at ?? "");
  });
}

type EventPayload<T extends Payload["type"]> = Extract<Payload, { type: T }>;
const sequenced = (view: Pick<GroupView, "messages">) => view.messages.slice().sort((a, b) => (a.sequence ?? Number.MAX_SAFE_INTEGER) - (b.sequence ?? Number.MAX_SAFE_INTEGER) || (a.at ?? "").localeCompare(b.at ?? ""));

export type ConversationState = {
  edits: Map<string, { text: string; at?: string; count: number }>;
  deleted: Map<string, { byUserId: string; at?: string }>;
  pinned: string[];
  /** Highest message sequence each other device has reported reading. */
  readUpTo: Map<string, number>;
};

/**
 * Applies appended conversation events with authorisation checks on authenticated MLS senders:
 * edits only by the original author; deletions by the author or the task owner; pins by any member.
 * Nothing is removed from the local encrypted history; events only change how it is presented.
 */
export function conversationState(view: Pick<GroupView, "messages" | "members">, ownerId: string | null = null): ConversationState {
  const originals = new Map(view.messages.filter(isChat).map(row => [row.payload.messageId, row]));
  const edits = new Map<string, { text: string; at?: string; count: number }>(); const deleted = new Map<string, { byUserId: string; at?: string }>();
  const pins = new Map<string, boolean>(); const readUpTo = new Map<string, number>();
  for (const row of sequenced(view)) {
    const payload = row.payload;
    if (payload.type === "chat.edit" || payload.type === "chat.delete" || payload.type === "chat.pin" || payload.type === "chat.read") {
      const target = originals.get(payload.targetMessageId); if (!target) continue;
      if (payload.type === "chat.edit" && row.senderUserId === target.senderUserId && !deleted.has(target.payload.messageId)) { const previous = edits.get(target.payload.messageId); edits.set(target.payload.messageId, { text: (payload as EventPayload<"chat.edit">).text, at: row.at, count: (previous?.count ?? 0) + 1 }); }
      if (payload.type === "chat.delete" && (row.senderUserId === target.senderUserId || (ownerId !== null && row.senderUserId === ownerId))) deleted.set(target.payload.messageId, { byUserId: row.senderUserId, at: row.at });
      if (payload.type === "chat.pin" && view.members.includes(row.senderDevice)) pins.set(target.payload.messageId, (payload as EventPayload<"chat.pin">).pinned);
      if (payload.type === "chat.read" && target.sequence !== null && view.members.includes(row.senderDevice)) readUpTo.set(row.senderDevice, Math.max(readUpTo.get(row.senderDevice) ?? 0, target.sequence));
    }
  }
  return { edits, deleted, pinned: [...pins].filter(([id, on]) => on && !deleted.has(id)).map(([id]) => id), readUpTo };
}

/**
 * Delivery and read state from authenticated receipts and read events. A receipt counts only when its
 * MLS sender is the device and user it names. Delivered means "stored on an authorised device"; read
 * means that device's user opened the conversation past this message with read receipts enabled.
 */
export function delivery(view: Pick<GroupView, "messages" | "members">, message: Message, ownDevice: string, state?: ConversationState): Delivery {
  const expected = Math.max(0, view.members.filter(id => id !== ownDevice).length);
  if (message.status === "pending") return { state: "pending", delivered: 0, expected, read: 0 };
  if (message.status === "uncertain") return { state: "uncertain", delivered: 0, expected, read: 0 };
  if (message.status === "rejected") return { state: "failed", delivered: 0, expected, read: 0 };
  const devices = new Set<string>();
  for (const row of view.messages) {
    const payload = row.payload;
    if (payload.type !== "message.receipt" || payload.targetMessageId !== message.payload.messageId || payload.targetSenderDevice !== ownDevice) continue;
    if (row.senderDevice !== payload.recipientDevice || row.senderUserId !== payload.recipientUser || row.senderDevice === ownDevice) continue;
    if (view.members.includes(row.senderDevice)) devices.add(row.senderDevice);
  }
  let read = 0;
  if (state && message.sequence !== null) for (const [device, upTo] of state.readUpTo) if (device !== ownDevice && upTo >= message.sequence) { read++; devices.add(device); }
  const delivered = devices.size;
  const kind: Delivery["state"] = read > 0 && read >= expected ? "read" : read > 0 ? "partialRead" : delivered === 0 ? "stored" : delivered >= expected ? "delivered" : "partial";
  return { state: kind, delivered, expected, read };
}

export const deliveryLabels: Record<Delivery["state"], string> = { pending: "قيد التشفير والإرسال", uncertain: "قيد التأكد من الحفظ", stored: "محفوظة على الخادم", partial: "مستلمة على بعض الأجهزة", delivered: "مستلمة على كل الأجهزة المخولة", partialRead: "مقروءة من بعض المشاركين", read: "مقروءة", failed: "فشل الإرسال" };

/** Messages from other devices that this device has not yet acknowledged with a receipt. */
export function pendingReceipts(view: Pick<GroupView, "messages">, ownDevice: string, limit = 10): ChatMessage[] {
  const acknowledged = new Set(view.messages.filter(row => row.payload.type === "message.receipt" && row.senderDevice === ownDevice).map(row => (row.payload as Extract<Payload, { type: "message.receipt" }>).targetMessageId));
  return chatMessages(view).filter(row => row.status === "received" && row.senderDevice !== ownDevice && !acknowledged.has(row.payload.messageId)).slice(-limit);
}

export type Row = { kind: "date"; key: string; day: string } | { kind: "unread"; key: string } | { kind: "message"; key: string; message: ChatMessage; first: boolean; last: boolean };
/** Date separators, an unread divider, and sender grouping (same sender within 5 minutes). */
export function layoutRows(messages: readonly ChatMessage[], unreadFromSequence: number | null): Row[] {
  const rows: Row[] = []; let lastDay = ""; let unreadPlaced = false;
  messages.forEach((message, index) => {
    const day = message.at ? dayKey(message.at) : lastDay;
    if (day && day !== lastDay) { rows.push({ kind: "date", key: `d:${day}`, day }); lastDay = day; }
    if (!unreadPlaced && unreadFromSequence !== null && message.sequence !== null && message.sequence > unreadFromSequence && message.status === "received") { rows.push({ kind: "unread", key: "unread" }); unreadPlaced = true; }
    const previous = messages[index - 1]; const next = messages[index + 1];
    const near = (a?: ChatMessage, b?: ChatMessage) => !!a && !!b && a.senderUserId === b.senderUserId && (!a.at || !b.at || Math.abs(Date.parse(a.at) - Date.parse(b.at)) < 5 * 60 * 1000 && dayKey(a.at) === dayKey(b.at));
    rows.push({ kind: "message", key: message.payload.messageId, message, first: !near(previous, message), last: !near(message, next) });
  });
  return rows;
}

const urlPattern = /(https?:\/\/[^\s<>"']+)/g;
/** Splits text into plain and link segments; links are rendered as inert anchors without previews. */
export function linkify(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = []; let last = 0;
  for (const match of text.matchAll(urlPattern)) {
    const index = match.index ?? 0; if (index > last) parts.push({ text: text.slice(last, index) });
    let href = match[0].replace(/[).,،؛]+$/, ""); try { const url = new URL(href); if (url.protocol !== "https:" && url.protocol !== "http:") href = ""; } catch { href = ""; }
    parts.push(href ? { text: href, href } : { text: match[0] }); last = index + (href ? href.length : match[0].length);
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export const attachmentKind = (mime: string) => mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : mime === "application/pdf" ? "pdf" : "file";
export function formatBytes(size: number) { return size < 1024 ? `${size} بايت` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} ك.ب` : `${(size / 1024 / 1024).toFixed(1)} م.ب`; }

/** The latest received message this device has not yet reported as read (read receipts are a per-device preference). */
export function pendingRead(view: Pick<GroupView, "messages">, ownDevice: string): ChatMessage | null {
  const latest = chatMessages(view).filter(row => row.status === "received" && row.senderDevice !== ownDevice && row.sequence !== null).at(-1); if (!latest) return null;
  const sequences = new Map(view.messages.filter(isChat).map(row => [row.payload.messageId, row.sequence ?? 0]));
  const reported = view.messages.filter(row => row.payload.type === "chat.read" && row.senderDevice === ownDevice).reduce((max, row) => Math.max(max, sequences.get((row.payload as EventPayload<"chat.read">).targetMessageId) ?? 0), 0);
  return (latest.sequence ?? 0) > reported ? latest : null;
}
const readKey = "govtask.ui.chat.readReceipts";
export const readReceiptsEnabled = () => { try { return localStorage.getItem(readKey) !== "off"; } catch { return true; } };
export const setReadReceipts = (on: boolean) => { try { localStorage.setItem(readKey, on ? "on" : "off"); } catch { /* preference only */ } };
