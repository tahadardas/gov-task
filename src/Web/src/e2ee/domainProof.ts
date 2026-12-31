import { isRecord } from "../api/client";
import type { Message, Packet, Payload } from "./types";
const phases = ["draft", "assigned", "active", "review", "closed", "cancelled"];
export function isControl(payload: Payload): boolean { return ["task.decision", "obstacle.details", "obstacle.resolution", "expense.details", "expense.decision", "expense.invoice"].includes(payload.type); }
/** The record is business-authoritative; sender identity/ciphertext comes independently from MLS. */
export function matchesDomainProof(message: Message, packet: Packet, record: unknown): boolean {
  if (!isRecord(record)) return false;
  const payload = message.payload;
  if (payload.type === "task.details") return record.id === payload.taskId && record.ownerId === message.senderUserId;
  if (payload.type === "task.decision") return record.messageId === payload.messageId && record.packetId === packet.id && record.epoch === packet.epoch && record.actorId === message.senderUserId && record.encryptedReason === message.ciphertext && record.revision === payload.expectedRevision + 1 && record.to === phases[payload.phase];
  if (payload.type === "obstacle.details") return record.id === payload.obstacleId && record.messageId === payload.messageId && record.packetId === packet.id && record.epoch === packet.epoch && record.createdBy === message.senderUserId && record.encryptedDescription === message.ciphertext && record.severity === payload.severity && record.responsibleId === (payload.responsibleId ?? message.senderUserId) && (record.followUpAt === null ? payload.followUpAt === null : typeof record.followUpAt === "string" && payload.followUpAt !== null && Date.parse(record.followUpAt) === Date.parse(payload.followUpAt));
  if (payload.type === "obstacle.resolution") return record.messageId === payload.messageId && record.packetId === packet.id && record.epoch === packet.epoch && record.actorId === message.senderUserId && record.encryptedResolution === message.ciphertext && record.revision === payload.expectedRevision + 1;
  if (payload.type === "expense.details") return payload.messageId === payload.expenseId && record.id === payload.expenseId && record.submittedBy === message.senderUserId && record.encryptedDetails === message.ciphertext;
  if (payload.type === "expense.decision") return record.id === payload.messageId && record.actorId === message.senderUserId && record.encryptedReason === message.ciphertext && record.revision === payload.expectedRevision + 1 && record.toState === payload.state;
  if (payload.type === "expense.invoice") return record.id === payload.attachment.id && record.expenseId === payload.expenseId;
  return true;
}
