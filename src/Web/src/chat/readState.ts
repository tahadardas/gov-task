/** Per-user read markers: only channel keys and sequence numbers are stored, never content. */
const key = (userId: string) => `govtask.ui.chat.read:${userId}`;
export function loadRead(userId: string): Record<string, number> {
  try { const value: unknown = JSON.parse(localStorage.getItem(key(userId)) ?? "{}"); if (value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === "number")) as Record<string, number>; } catch { /* reset */ }
  return {};
}
export function markRead(userId: string, channelKey: string, sequence: number) {
  const current = loadRead(userId); if ((current[channelKey] ?? 0) >= sequence) return current;
  const next = { ...current, [channelKey]: sequence };
  try { localStorage.setItem(key(userId), JSON.stringify(next)); } catch { /* preference only */ }
  window.dispatchEvent(new CustomEvent("govtask:chat-read"));
  return next;
}
/** Marks a conversation unread again by moving the marker just before the given sequence. */
export function markUnread(userId: string, channelKey: string, sequence: number) {
  const next = { ...loadRead(userId), [channelKey]: Math.max(0, sequence - 1) };
  try { localStorage.setItem(key(userId), JSON.stringify(next)); } catch { /* preference only */ }
  window.dispatchEvent(new CustomEvent("govtask:chat-read"));
  return next;
}
