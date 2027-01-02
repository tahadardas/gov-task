import { isRecord } from "../api/client";
import { validUuid } from "../api/management";
import { parseMinorUnits } from "../finance/money";
import type { Channel, Commit, Payload, Packet, TransportPacket } from "./types";
export const utf8 = (value: string) => new TextEncoder().encode(value);
export function base64(bytes: Uint8Array): string {
  let result = ""; for (let i = 0; i < bytes.length; i += 32768) result += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(result);
}
export function binary(value: string, max = 4 * 1024 * 1024): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || value.length > Math.ceil(max / 3) * 4 || value.length % 4 !== 0) throw new Error("Invalid binary envelope");
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0; const end = value.length - padding;
  for (let i = 0; i < end; i += 65536) if (!/^[A-Za-z0-9+/]+$/.test(value.slice(i, Math.min(end, i + 65536)))) throw new Error("Invalid binary envelope");
  const result = Uint8Array.from(atob(value), c => c.charCodeAt(0)); if (result.length > max || base64(result) !== value) throw new Error("Invalid binary envelope"); return result;
}
export function groupId(taskId: string, channel: Channel): string {
  if (!validUuid(taskId) || !["WORK", "CHAT", "FINANCE"].includes(channel)) throw new Error("Invalid or restricted channel");
  return `${taskId}:${channel}`;
}
export function messageAad(taskId: string, channel: Channel, messageId: string): string { groupId(taskId, channel); if (!validUuid(messageId)) throw new Error("Invalid message ID"); return base64(utf8(JSON.stringify([1, taskId, channel, messageId]))); }
export function fileAad(taskId: string, channel: Channel, id: string): string { groupId(taskId, channel); if (!validUuid(id)) throw new Error("Invalid file ID"); return base64(utf8(JSON.stringify([2, taskId, channel, id]))); }
export function validateAttachment(file: unknown): void { if (!isRecord(file) || !validUuid(file.id) || typeof file.name !== "string" || utf8(file.name).length > 512 || !["image/png", "image/jpeg", "application/pdf", "audio/wav", "audio/ogg", "audio/mpeg"].includes(file.mime as string) || !Number.isSafeInteger(file.size) || Number(file.size) < 1 || Number(file.size) > 26207981 || typeof file.key !== "string" || binary(file.key, 32).length !== 32) throw new Error("Invalid attachment metadata"); }
export function validatePayload(value: unknown, taskId: string, channel: Channel, messageId: string): Payload {
  if (!isRecord(value) || value.taskId !== taskId || value.channel !== channel || value.messageId !== messageId) throw new Error("Authenticated payload context mismatch");
  messageAad(taskId, channel, messageId);
  const text = (v: unknown, limit: number): v is string => typeof v === "string" && utf8(v).length <= limit;
  if (channel === "WORK" && value.type === "task.details" && text(value.title, 1024) && value.title.trim() && text(value.description, 64000)) return value as Payload;
  if (channel === "WORK" && value.type === "task.decision" && Number.isInteger(value.phase) && Number(value.phase) >= 0 && Number(value.phase) <= 5 && Number.isSafeInteger(value.expectedRevision) && Number(value.expectedRevision) >= 0 && text(value.reason, 16000)) return value as Payload;
  if (channel === "WORK" && value.type === "obstacle.details" && value.messageId === value.obstacleId && validUuid(value.obstacleId) && text(value.description, 64000) && value.description.trim() && Number.isInteger(value.severity) && Number(value.severity) >= 1 && Number(value.severity) <= 4 && (value.followUpAt === null || typeof value.followUpAt === "string" && Number.isFinite(Date.parse(value.followUpAt))) && (value.responsibleId === null || validUuid(value.responsibleId))) return value as Payload;
  if (channel === "WORK" && value.type === "obstacle.resolution" && validUuid(value.obstacleId) && Number.isSafeInteger(value.expectedRevision) && Number(value.expectedRevision) >= 0 && text(value.resolution, 16000) && value.resolution.trim()) return value as Payload;
  if (channel === "CHAT" && value.type === "chat.message" && text(value.text, 16000) && (value.text.trim() || value.attachment) && (value.replyTo === null || validUuid(value.replyTo))) {
    if (value.attachment !== undefined) validateAttachment(value.attachment);
    if (value.mentions !== undefined && (!Array.isArray(value.mentions) || value.mentions.length > 20 || !value.mentions.every(validUuid) || new Set(value.mentions).size !== value.mentions.length)) throw new Error("Invalid mentions");
    return value as Payload;
  }
  const target = validUuid(value.targetMessageId) && value.targetMessageId !== messageId;
  if (channel === "CHAT" && target && value.type === "chat.edit" && text(value.text, 16000) && value.text.trim()) return value as Payload;
  if (channel === "CHAT" && target && (value.type === "chat.delete" || value.type === "chat.read")) return value as Payload;
  if (channel === "CHAT" && target && value.type === "chat.pin" && typeof value.pinned === "boolean") return value as Payload;
  if (channel === "FINANCE" && value.type === "expense.details" && validUuid(value.expenseId) && text(value.amount, 104) && text(value.currency, 3) && text(value.beneficiary, 1024)) { parseMinorUnits(value.amount, value.currency); return value as Payload; }
  if (channel === "FINANCE" && value.type === "expense.invoice" && validUuid(value.expenseId)) { validateAttachment(value.attachment); return value as Payload; }
  if (channel === "FINANCE" && value.type === "expense.decision" && validUuid(value.expenseId) && Number.isSafeInteger(value.expectedRevision) && Number(value.expectedRevision) >= 0 && ["submitted", "approved", "rejected", "paid", "cancelled"].includes(value.state as string) && text(value.reason, 16000)) return value as Payload;
  if (value.type === "message.receipt" && validUuid(value.targetMessageId) && value.targetMessageId !== messageId && validUuid(value.targetSenderDevice) && validUuid(value.recipientDevice) && validUuid(value.recipientUser)) return value as Payload;
  throw new Error("Unsupported authenticated payload");
}
export function parsePackets(value: unknown): TransportPacket[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) throw new Error("Invalid packets response");
  return value.items.map(item => { if (!isRecord(item) || !validUuid(item.id) || !validUuid(item.messageId) || !validUuid(item.senderDevice) || !Number.isSafeInteger(item.epoch) || Number(item.epoch) < 0 || !Number.isSafeInteger(item.sequence) || Number(item.sequence) < 1 || typeof item.ciphertextBase64 !== "string") throw new Error("Invalid packet metadata"); binary(item.ciphertextBase64); return { id: item.id, messageId: item.messageId, senderDevice: item.senderDevice, epoch: item.epoch as number, sequence: item.sequence as number, ciphertextBase64: item.ciphertextBase64, ...(typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt)) ? { createdAt: item.createdAt } : {}) }; });
}
export function parseCommits(value: unknown): Commit[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) throw new Error("Invalid commits response");
  return value.items.map(item => { if (!isRecord(item) || !validUuid(item.id) || !validUuid(item.senderDevice) || !Number.isSafeInteger(item.baseEpoch) || Number(item.baseEpoch) < 0 || item.epoch !== Number(item.baseEpoch) + 1 || typeof item.commit !== "string" || !Array.isArray(item.devices) || item.devices.length < 1 || item.devices.length > 50 || !item.devices.every(validUuid) || new Set(item.devices).size !== item.devices.length || !Array.isArray(item.writers) || new Set(item.writers).size !== item.writers.length || !item.writers.every(id => item.devices && (item.devices as string[]).includes(id))) throw new Error("Invalid membership metadata"); binary(item.commit); return { id: item.id, senderDevice: item.senderDevice, baseEpoch: item.baseEpoch as number, epoch: item.epoch as number, commit: item.commit, devices: [...item.devices] as string[], writers: [...item.writers] as string[] }; });
}
export function sniffFile(bytes: Uint8Array): string {
  if (!bytes.length || bytes.length > 26207981) throw new Error("File exceeds the 25 MiB encrypted-envelope limit");
  const prefix = (magic: number[]) => magic.every((byte, i) => bytes[i] === byte);
  if (prefix([0x4d, 0x5a]) || prefix([0x7f, 0x45, 0x4c, 0x46]) || prefix([0x50, 0x4b]) || [[0xfe,0xed,0xfa,0xce],[0xce,0xfa,0xed,0xfe],[0xfe,0xed,0xfa,0xcf],[0xcf,0xfa,0xed,0xfe],[0xca,0xfe,0xba,0xbe],[0xbe,0xba,0xfe,0xca]].some(prefix)) throw new Error("Executable/archive files are forbidden");
  if (prefix([137,80,78,71,13,10,26,10])) return "image/png";
  if (prefix([255,216,255])) return "image/jpeg";
  if (prefix([37,80,68,70,45])) return "application/pdf";
  if (prefix([82,73,70,70]) && String.fromCharCode(...bytes.subarray(8,12)) === "WAVE") return "audio/wav";
  if (prefix([79,103,103,83])) return "audio/ogg";
  if (prefix([73,68,51]) || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  throw new Error("Only PNG/JPEG/PDF/WAV/OGG/MP3 signatures are allowed");
}
