import { isRecord, ApiError, type ApiClient } from "../api/client";
import { validUuid } from "../api/management";

export type AppNotification = { id: number; taskId: string | null; createdAt: string; message: string };
const fail = (): never => { throw new ApiError(502, "استجابة الإشعارات غير صالحة."); };

export function parseNotifications(value: unknown): AppNotification[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) return fail();
  return value.items.map(item => {
    if (!isRecord(item) || typeof item.id !== "number" || !Number.isSafeInteger(item.id) || item.id < 1 || (item.taskId !== null && !validUuid(item.taskId)) || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt)) || typeof item.message !== "string" || item.message.length > 200) return fail();
    return { id: item.id, taskId: item.taskId as string | null, createdAt: item.createdAt, message: item.message };
  });
}

/** Read state holds only numeric ids scoped to the user; it never contains content. */
export type ReadState = { upTo: number; ids: number[] };
const key = (userId: string) => `govtask.ui.notifications.read:${userId}`;
export function loadReadState(userId: string, storage: Pick<Storage, "getItem"> = localStorage): ReadState {
  try {
    const value: unknown = JSON.parse(storage.getItem(key(userId)) ?? "null");
    if (isRecord(value) && typeof value.upTo === "number" && Array.isArray(value.ids) && value.ids.every(id => typeof id === "number")) return { upTo: value.upTo, ids: (value.ids as number[]).slice(-200) };
  } catch { /* corrupt preference: start unread */ }
  return { upTo: 0, ids: [] };
}
export function saveReadState(userId: string, state: ReadState, storage: Pick<Storage, "setItem"> = localStorage) {
  try { storage.setItem(key(userId), JSON.stringify({ upTo: state.upTo, ids: state.ids.filter(id => id > state.upTo).slice(-200) })); } catch { /* storage disabled: in-memory state still applies */ }
}
export const isRead = (state: ReadState, id: number) => id <= state.upTo || state.ids.includes(id);

/** Newest window first; subsequent polls page forward from the highest seen id. */
export async function fetchLatestNotifications(api: ApiClient, signal: AbortSignal): Promise<AppNotification[]> {
  return parseNotifications(await api.request("/api/v1/notifications?latest=true", { signal }));
}
export async function fetchNotificationsAfter(api: ApiClient, after: number, signal: AbortSignal): Promise<AppNotification[]> {
  return parseNotifications(await api.request(`/api/v1/notifications?after=${after}`, { signal })).reverse();
}
