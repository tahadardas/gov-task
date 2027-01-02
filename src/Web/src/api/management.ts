import { ApiError, isRecord } from "./client";
export const roles = ["principal", "manager", "employee", "technical"] as const;
export type User = { id: string; userName: string; displayName: string; role: string; enabled: boolean; revision: number };
export type Device = { id: string; userId: string; approved: boolean; revoked: boolean; managed: boolean; platform: string; deviceType: string; manufacturer: string | null; model: string | null; osName: string | null; osVersion: string | null; appVersion: string | null; browserName: string | null; browserVersion: string | null; lastSeenAt: string | null; metadataUpdatedAt: string | null };
export type Reminder = { id: string; kind: string; runAt: string; completed: boolean; cancelled: boolean };
export type TaskMember = { personId: string; acknowledgedAt: string | null; lead: boolean; chat: boolean; moneyAccess: "none" | "read" | "write" | "approve" };
export const uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
export function validUuid(value: unknown): value is string { return typeof value === "string" && new RegExp(`^${uuidPattern}$`).test(value) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value); }
const fail = (): never => { throw new ApiError(502, "استجابة البيانات الوصفية غير صالحة."); };
function items(value: unknown): Record<string, unknown>[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100 || !value.items.every(isRecord)) return fail();
  if (new Set(value.items.map(item => item.id)).size !== value.items.length) return fail();
  return value.items;
}
export function parseUsers(value: unknown): User[] { return items(value).map(item => {
  if (!validUuid(item.id) || typeof item.userName !== "string" || typeof item.displayName !== "string" || !roles.includes(item.role as typeof roles[number]) || typeof item.enabled !== "boolean" || typeof item.revision !== "number" || !Number.isSafeInteger(item.revision) || item.revision < 0) return fail();
  return { id: item.id, userName: item.userName, displayName: item.displayName, role: item.role as string, enabled: item.enabled, revision: item.revision };
}); }
export function parseDevices(value: unknown): Device[] { return items(value).map(item => {
  const optionalText = (key: string, max: number) => item[key] === undefined || item[key] === null ? null : typeof item[key] === "string" && item[key].length <= max ? item[key] as string : undefined;
  const manufacturer = optionalText("manufacturer", 100); const model = optionalText("model", 150); const osName = optionalText("osName", 64); const osVersion = optionalText("osVersion", 64); const appVersion = optionalText("appVersion", 64); const browserName = optionalText("browserName", 64); const browserVersion = optionalText("browserVersion", 64);
  const date = (key: string) => item[key] === undefined || item[key] === null ? null : typeof item[key] === "string" && Number.isFinite(Date.parse(item[key] as string)) ? item[key] as string : undefined;
  const lastSeenAt = date("lastSeenAt"); const metadataUpdatedAt = date("metadataUpdatedAt");
  const platform = item.platform === undefined ? "unknown" : item.platform; const deviceType = item.deviceType === undefined ? "unknown" : item.deviceType;
  if (!validUuid(item.id) || !validUuid(item.userId) || typeof item.approved !== "boolean" || typeof item.revoked !== "boolean" || typeof item.managed !== "boolean" || typeof platform !== "string" || platform.length > 16 || typeof deviceType !== "string" || deviceType.length > 32 || [manufacturer, model, osName, osVersion, appVersion, browserName, browserVersion, lastSeenAt, metadataUpdatedAt].some(value => value === undefined)) return fail();
  return { id: item.id, userId: item.userId, approved: item.approved, revoked: item.revoked, managed: item.managed, platform, deviceType, manufacturer: manufacturer!, model: model!, osName: osName!, osVersion: osVersion!, appVersion: appVersion!, browserName: browserName!, browserVersion: browserVersion!, lastSeenAt: lastSeenAt!, metadataUpdatedAt: metadataUpdatedAt! };
}); }
export function parseReminders(value: unknown): Reminder[] { return items(value).map(item => {
  if (!validUuid(item.id) || typeof item.kind !== "string" || typeof item.runAt !== "string" || !Number.isFinite(Date.parse(item.runAt)) || typeof item.completed !== "boolean" || typeof item.cancelled !== "boolean") return fail();
  return { id: item.id, kind: item.kind, runAt: item.runAt, completed: item.completed, cancelled: item.cancelled };
}); }
export function parseMembers(value: unknown): TaskMember[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) return fail();
  return value.items.map(item => { if (!isRecord(item) || !validUuid(item.personId) || (item.acknowledgedAt !== null && (typeof item.acknowledgedAt !== "string" || !Number.isFinite(Date.parse(item.acknowledgedAt)))) || typeof item.lead !== "boolean" || typeof item.chat !== "boolean" || !["none", "read", "write", "approve"].includes(item.moneyAccess as string)) return fail(); return { personId: item.personId, acknowledgedAt: item.acknowledgedAt as string | null, lead: item.lead, chat: item.chat, moneyAccess: item.moneyAccess as TaskMember["moneyAccess"] }; });
}
export async function validateDevicePublicKey(value: string): Promise<void> {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length > 256) throw new ApiError(400, "المفتاح العام يجب أن يكون SPKI Base64 لمنحنى P-256.");
  try {
    const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
    await crypto.subtle.importKey("spki", bytes, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch { throw new ApiError(400, "المفتاح العام يجب أن يكون SPKI Base64 لمنحنى P-256."); }
}
export function enrollmentFields(form: FormData) {
  const read = (key: string) => String(form.get(key) ?? "");
  const fields = { userName: read("userName").trim(), displayName: read("displayName").trim(), password: read("password"), role: read("role"), totpSecret: read("totpSecret").trim().toUpperCase(), deviceId: read("deviceId").trim(), devicePublicKey: read("devicePublicKey").trim() };
  if (fields.userName.length < 3 || fields.userName.length > 100 || fields.displayName.length < 1 || fields.displayName.length > 150 || fields.password.length < 14 || fields.password.length > 256 || !roles.includes(fields.role as typeof roles[number]) || !/^[A-Z2-7]{32,128}$/.test(fields.totpSecret) || !validUuid(fields.deviceId)) throw new ApiError(400, "تحقق من بيانات التسجيل: كلمة المرور 14–256 محرفاً وبذرة TOTP بصيغة Base32 لا تقل عن 32 محرفاً." );
  return fields;
}
