import { ApiError, isRecord } from "./client";

export type Session = { userId: string; deviceId: string; sessionId: string; role: string; displayName?: string; permissions?: string[] };
export function permitted(session: Session | null, code: string): boolean { return session?.role === "principal" || session?.permissions?.includes(code) === true; }
export type Task = { id: string; publicReference: string; phase: number; priority: number; dueAt: string; revision: number; ownerId?: string | null; updatedAt?: string; leadId?: string | null; members?: string[]; memberCount?: number };
export type Cursor = { dueAt: string; id: string };
export type TaskPage = { items: Task[]; nextCursor: Cursor | null };
export const phases = ["مسودة", "مسندة", "قيد التنفيذ", "للمراجعة", "مغلقة", "ملغاة"];
export const priorities = ["", "عادية", "عالية", "عاجلة", "حرجة"];
const invalid = (): never => { throw new ApiError(502, "استجابة الخدمة لا تطابق العقد المتوقع."); };
const date = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const integer = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

export function parseSession(value: unknown): Session {
  if (!isRecord(value) || ![value.userId, value.deviceId, value.sessionId, value.role].every(v => typeof v === "string" && v.length > 0) || !["principal", "manager", "employee", "technical"].includes(value.role as string)) return invalid();
  if (value.permissions !== undefined && (!Array.isArray(value.permissions) || !value.permissions.every(code => typeof code === "string" && /^[a-z]+\.[a-z]+$/.test(code)))) return invalid();
  if (value.displayName !== undefined && (typeof value.displayName !== "string" || value.displayName.length > 150)) return invalid();
  return { userId: value.userId as string, deviceId: value.deviceId as string, sessionId: value.sessionId as string, role: value.role as string, ...(typeof value.displayName === "string" && value.displayName ? { displayName: value.displayName } : {}), ...(value.permissions !== undefined ? { permissions: [...new Set(value.permissions as string[])] } : {}) };
}

export function parseTaskPage(value: unknown): TaskPage {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 50) return invalid();
  const items = value.items.map((item: unknown): Task => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || typeof item.publicReference !== "string" || !item.publicReference || !integer(item.phase, 0, 5) || !integer(item.priority, 1, 4) || !date(item.dueAt) || !integer(item.revision, 0)) return invalid();
    // Only explicitly public metadata crosses into the UI, never encrypted payloads.
    const extra: Partial<Task> = {};
    if (typeof item.ownerId === "string" || item.ownerId === null) extra.ownerId = item.ownerId as string | null;
    if (item.updatedAt !== undefined) { if (!date(item.updatedAt)) return invalid(); extra.updatedAt = item.updatedAt; }
    if (item.leadId !== undefined) { if (item.leadId !== null && typeof item.leadId !== "string") return invalid(); extra.leadId = item.leadId as string | null; }
    if (item.members !== undefined) { if (!Array.isArray(item.members) || item.members.length > 8 || !item.members.every(id => typeof id === "string")) return invalid(); extra.members = item.members as string[]; }
    if (item.memberCount !== undefined) { if (!integer(item.memberCount, 0, 10000)) return invalid(); extra.memberCount = item.memberCount; }
    return { id: item.id, publicReference: item.publicReference, phase: item.phase, priority: item.priority, dueAt: item.dueAt, revision: item.revision, ...extra };
  });
  let nextCursor: Cursor | null = null;
  if (value.nextCursor !== null) {
    if (!isRecord(value.nextCursor) || !date(value.nextCursor.dueAt) || typeof value.nextCursor.id !== "string" || !value.nextCursor.id) return invalid();
    nextCursor = { dueAt: value.nextCursor.dueAt, id: value.nextCursor.id };
  }
  if (new Set(items.map(item => item.id)).size !== items.length) return invalid();
  return { items, nextCursor };
}

export function parseTask(value: unknown): Task { return parseTaskPage({ items: [value], nextCursor: null }).items[0]; }
export type TaskDetail = Task & { ownerId: string | null };
export function parseTaskDetail(value: unknown): TaskDetail { const item = parseTask(value); if (!isRecord(value) || (value.ownerId !== null && (typeof value.ownerId !== "string" || !value.ownerId))) return invalid(); return { ...item, ownerId: value.ownerId as string | null }; }

export function taskPath(phase: string, cursor: Cursor | null): string {
  const query = new URLSearchParams({ limit: "50" });
  if (phase !== "") {
    if (!/^[0-5]$/.test(phase)) throw new Error("Invalid phase");
    query.set("phase", phase);
  }
  if (cursor) { query.set("afterDueAt", cursor.dueAt); query.set("afterId", cursor.id); }
  return `/api/v1/tasks?${query}`;
}

export const taskViews = { active: "قيد التنفيذ", dueToday: "تستحق اليوم", overdue: "متأخرة", awaitingReceipt: "بانتظار الاستلام", awaitingReview: "بانتظار المراجعة", open: "غير مغلقة" } as const;
export type TaskViewFilter = keyof typeof taskViews;
export type TaskFilters = { phase?: string; priority?: string; view?: string; q?: string; from?: string; to?: string; limit?: number; order?: "asc" | "desc" };
/** Server-side filters apply to public metadata only, across every page the caller is authorised to see. */
export function taskQueryPath(filters: TaskFilters, cursor: Cursor | null = null): string {
  const query = new URLSearchParams({ limit: String(filters.limit ?? 50) });
  if (filters.phase) { if (!/^[0-5]$/.test(filters.phase)) throw new Error("Invalid phase"); query.set("phase", filters.phase); }
  if (filters.priority) { if (!/^[1-4]$/.test(filters.priority)) throw new Error("Invalid priority"); query.set("priority", filters.priority); }
  if (filters.view) { if (!(filters.view in taskViews)) throw new Error("Invalid view"); query.set("view", filters.view); }
  const q = filters.q?.trim(); if (q) query.set("q", q.slice(0, 64));
  if (filters.order === "desc") query.set("order", "desc");
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (cursor) { query.set("afterDueAt", cursor.dueAt); query.set("afterId", cursor.id); }
  return `/api/v1/tasks?${query}`;
}
