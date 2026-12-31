import { ApiError, isRecord } from "./client";

export type Session = { userId: string; deviceId: string; sessionId: string; role: string; permissions?: string[] };
export function permitted(session: Session | null, code: string): boolean { return session?.role === "principal" || session?.permissions?.includes(code) === true; }
export type Task = { id: string; publicReference: string; phase: number; priority: number; dueAt: string; revision: number };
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
  return { userId: value.userId as string, deviceId: value.deviceId as string, sessionId: value.sessionId as string, role: value.role as string, ...(value.permissions !== undefined ? { permissions: [...new Set(value.permissions as string[])] } : {}) };
}

export function parseTaskPage(value: unknown): TaskPage {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 50) return invalid();
  const items = value.items.map((item: unknown): Task => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || typeof item.publicReference !== "string" || !item.publicReference || !integer(item.phase, 0, 5) || !integer(item.priority, 1, 4) || !date(item.dueAt) || !integer(item.revision, 0)) return invalid();
    // Only explicitly public metadata crosses into the UI, never encrypted payloads.
    return { id: item.id, publicReference: item.publicReference, phase: item.phase, priority: item.priority, dueAt: item.dueAt, revision: item.revision };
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
