import type { GroupView } from "../e2ee/engine";
import type { Message, Payload } from "../e2ee/types";
import { dayKey } from "../ui/format";

export type ChatPayload = Extract<Payload, { type: "chat.message" }>;
export type ChatMessage = Message & { payload: ChatPayload };
export type Delivery = { state: "pending" | "uncertain" | "stored" | "partial" | "delivered" | "failed"; delivered: number; expected: number };

export const isChat = (message: Message): message is ChatMessage => message.payload.type === "chat.message";

/** Authenticated order: server sequence first, then local pending messages by compose time. */
export function chatMessages(view: Pick<GroupView, "messages">): ChatMessage[] {
  return view.messages.filter(isChat).slice().sort((a, b) => {
    if (a.sequence !== null && b.sequence !== null) return a.sequence - b.sequence;
    if (a.sequence !== null) return -1; if (b.sequence !== null) return 1;
    return (a.at ?? "").localeCompare(b.at ?? "");
  });
}

/**
 * Delivery from authenticated receipts: a receipt counts only when its MLS sender is the device and
 * user it names, and it targets a message this device sent. Delivery means "stored on an authorised
 * device", never "read".
 */
export function delivery(view: Pick<GroupView, "messages" | "members">, message: Message, ownDevice: string): Delivery {
  const expected = Math.max(0, view.members.filter(id => id !== ownDevice).length);
  if (message.status === "pending") return { state: "pending", delivered: 0, expected };
  if (message.status === "uncertain") return { state: "uncertain", delivered: 0, expected };
  if (message.status === "rejected") return { state: "failed", delivered: 0, expected };
  const devices = new Set<string>();
  for (const row of view.messages) {
    const payload = row.payload;
    if (payload.type !== "message.receipt" || payload.targetMessageId !== message.payload.messageId || payload.targetSenderDevice !== ownDevice) continue;
    if (row.senderDevice !== payload.recipientDevice || row.senderUserId !== payload.recipientUser || row.senderDevice === ownDevice) continue;
    if (view.members.includes(row.senderDevice)) devices.add(row.senderDevice);
  }
  const delivered = devices.size;
  return { state: delivered === 0 ? "stored" : delivered >= expected ? "delivered" : "partial", delivered, expected };
}

export const deliveryLabels: Record<Delivery["state"], string> = { pending: "قيد التشفير والإرسال", uncertain: "قيد التأكد من الحفظ", stored: "محفوظة على الخادم", partial: "مستلمة على بعض الأجهزة", delivered: "مستلمة على كل الأجهزة المخولة", failed: "فشل الإرسال" };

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
