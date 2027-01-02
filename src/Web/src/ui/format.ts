/** Display formatting. Times are stored in UTC and shown in the organisation's zone. */
export const orgTimeZone = "Asia/Damascus";
const locale = "ar-SY-u-nu-latn";

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(options: Intl.DateTimeFormatOptions, timeZone = orgTimeZone) {
  const key = JSON.stringify([options, timeZone]);
  let value = cache.get(key); if (!value) { value = new Intl.DateTimeFormat(locale, { ...options, timeZone }); cache.set(key, value); }
  return value;
}
export const formatDateTime = (iso: string | Date) => fmt({ dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
export const formatDate = (iso: string | Date) => fmt({ dateStyle: "medium" }).format(new Date(iso));
export const formatLongDate = (iso: string | Date) => fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
export const formatTime = (iso: string | Date) => fmt({ hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const formatMonthYear = (date: Date) => fmt({ month: "long", year: "numeric" }).format(date);
export const formatWeekday = (date: Date, style: "short" | "long" = "short") => fmt({ weekday: style }).format(date);
export const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);

const userZone = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : orgTimeZone;
/** Shown only when the device zone differs from the organisation zone. */
export function localHint(iso: string): string | null {
  if (userZone === orgTimeZone) return null;
  const org = fmt({ hour: "2-digit", minute: "2-digit", day: "numeric" }).format(new Date(iso));
  const local = fmt({ hour: "2-digit", minute: "2-digit", day: "numeric" }, userZone).format(new Date(iso));
  return org === local ? null : `بتوقيت جهازك: ${local}`;
}

const relative = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return "الآن";
  if (abs < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), "hour");
  if (abs < 7 * 86400) return relative.format(Math.round(seconds / 86400), "day");
  return formatDate(iso);
}

/** Calendar day key (YYYY-MM-DD) in the organisation zone. */
export function dayKey(date: Date | string): string {
  const parts = fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(date));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Offset in minutes of the organisation zone at the given instant (e.g. +180 for UTC+3). */
export function zoneOffsetMinutes(at: Date): number {
  const parts = fmt({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** UTC instant of local midnight for a YYYY-MM-DD day in the organisation zone. */
export function startOfOrgDay(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const offset = zoneOffsetMinutes(guess);
  const first = new Date(guess.getTime() - offset * 60000);
  const corrected = zoneOffsetMinutes(first);
  return corrected === offset ? first : new Date(guess.getTime() - corrected * 60000);
}
export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}
export const weekdayOf = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "؟").slice(0, 2)).toUpperCase();
}

/** Interprets a datetime-local value ("YYYY-MM-DDTHH:mm") as wall time in the organisation zone. */
export function fromOrgLocal(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return new Date(NaN);
  const [, y, m, d, h, min] = match.map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - zoneOffsetMinutes(new Date(guess)) * 60000;
  return new Date(guess - zoneOffsetMinutes(new Date(first)) * 60000);
}
/** Inverse of fromOrgLocal, for prefilling datetime-local inputs. */
export function toOrgLocal(iso: string | Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: orgTimeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
