import { ApiError, isRecord } from "./client";
import { validUuid } from "./management";

const fail = (): never => { throw new ApiError(502, "استجابة قائمة المتابعة غير صالحة."); };
const date = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const optionalDate = (value: unknown): value is string | null => value === null || date(value);
const reference = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64;
function items(value: unknown): Record<string, unknown>[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100 || !value.items.every(isRecord)) return fail();
  return value.items;
}

export type ObstacleRow = { id: string; taskId: string; publicReference: string; severity: number; followUpAt: string | null; responsibleId: string | null; createdBy: string; createdAt: string; resolvedAt: string | null; revision: number };
export function parseObstacleQueue(value: unknown): ObstacleRow[] {
  return items(value).map(item => {
    if (!validUuid(item.id) || !validUuid(item.taskId) || !reference(item.publicReference) || typeof item.severity !== "number" || item.severity < 1 || item.severity > 4 || !optionalDate(item.followUpAt) || (item.responsibleId !== null && !validUuid(item.responsibleId)) || !validUuid(item.createdBy) || !date(item.createdAt) || !optionalDate(item.resolvedAt) || typeof item.revision !== "number") return fail();
    return { id: item.id, taskId: item.taskId, publicReference: item.publicReference, severity: item.severity, followUpAt: item.followUpAt, responsibleId: item.responsibleId as string | null, createdBy: item.createdBy, createdAt: item.createdAt, resolvedAt: item.resolvedAt, revision: item.revision };
  });
}

export const expenseStates = { draft: "مسودة", submitted: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", paid: "مدفوع", cancelled: "ملغى" } as const;
export type ExpenseState = keyof typeof expenseStates;
export type ExpenseRow = { id: string; taskId: string; publicReference: string; state: ExpenseState; submittedBy: string; createdAt: string; revision: number; own: boolean };
export function parseExpenseQueue(value: unknown): ExpenseRow[] {
  return items(value).map(item => {
    if (!validUuid(item.id) || !validUuid(item.taskId) || !reference(item.publicReference) || typeof item.state !== "string" || !(item.state in expenseStates) || !validUuid(item.submittedBy) || !date(item.createdAt) || typeof item.revision !== "number" || typeof item.own !== "boolean") return fail();
    return { id: item.id, taskId: item.taskId, publicReference: item.publicReference, state: item.state as ExpenseState, submittedBy: item.submittedBy, createdAt: item.createdAt, revision: item.revision, own: item.own };
  });
}

export const reminderKinds: Record<string, string> = { scheduled: "موعد محدد", due: "قبل الاستحقاق", unacknowledged: "عدم تأكيد الاستلام", obstacle: "متابعة معوق", review: "مراجعة المهمة", expense: "اعتماد مصروف", escalation: "تصعيد" };
export type ReminderRow = { id: string; taskId: string; publicReference: string; kind: string; nextAt: string; recipientId: string; recurring: boolean; mine: boolean };
export function parseReminderQueue(value: unknown): ReminderRow[] {
  return items(value).map(item => {
    if (!validUuid(item.id) || !validUuid(item.taskId) || !reference(item.publicReference) || typeof item.kind !== "string" || !(item.kind in reminderKinds) || !date(item.nextAt) || !validUuid(item.recipientId) || typeof item.recurring !== "boolean" || typeof item.mine !== "boolean") return fail();
    return { id: item.id, taskId: item.taskId, publicReference: item.publicReference, kind: item.kind, nextAt: item.nextAt, recipientId: item.recipientId, recurring: item.recurring, mine: item.mine };
  });
}

export type ChannelRow = { taskId: string; publicReference: string; channel: "CHAT" | "FINANCE"; phase: string; lastSequence: number; lastAt: string | null; ownerId: string | null };
export function parseChannelQueue(value: unknown): ChannelRow[] {
  return items(value).map(item => {
    if (!validUuid(item.taskId) || !reference(item.publicReference) || (item.channel !== "CHAT" && item.channel !== "FINANCE") || typeof item.phase !== "string" || typeof item.lastSequence !== "number" || !Number.isSafeInteger(item.lastSequence) || item.lastSequence < 0 || !optionalDate(item.lastAt)) return fail();
    return { taskId: item.taskId, publicReference: item.publicReference, channel: item.channel, phase: item.phase, lastSequence: item.lastSequence, lastAt: item.lastAt, ownerId: validUuid(item.ownerId) ? item.ownerId : null };
  });
}

export const severities = ["", "منخفضة", "متوسطة", "عالية", "حرجة"];
