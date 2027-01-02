import { useEffect, useState } from "react";
import type { EncryptedEngine } from "../e2ee/engine";
import type { GroupView } from "../e2ee/engine";

/**
 * Short-lived, memory-only cache of titles already decrypted by this device.
 * Nothing here is written to persistent storage; it is dropped on scope change or expiry.
 */
const ttlMs = 10 * 60 * 1000;
let scope = "";
const cache = new Map<string, { title: string; at: number }>();
export function resetTitleCache(nextScope = "") { scope = nextScope; cache.clear(); }
export function cachedTitle(id: string, now = Date.now()): string | undefined {
  const hit = cache.get(id); if (!hit) return undefined;
  if (now - hit.at > ttlMs) { cache.delete(id); return undefined; }
  return hit.title;
}
export function rememberTitle(id: string, title: string, now = Date.now()) { cache.set(id, { title, at: now }); if (cache.size > 500) cache.delete(cache.keys().next().value!); }
export function titleFrom(view: Pick<GroupView, "messages">): string | null {
  const payload = view.messages.filter(row => row.payload.type === "task.details").at(-1)?.payload;
  return payload?.type === "task.details" ? payload.title : null;
}

export type TitleState = "ready" | "pending" | "unavailable";
/**
 * Lazily resolves titles for the ids currently rendered: local verified state first (no network),
 * then a bounded sequential network synchronisation for the few still missing.
 */
export function useTaskTitles(engine: EncryptedEngine | null, scopeKey: string, ids: readonly string[], networkBudget = 8) {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [states, setStates] = useState<Record<string, TitleState>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (scope !== scopeKey) resetTitleCache(scopeKey);
    const initial: Record<string, string> = {}; for (const id of ids) { const hit = cachedTitle(id); if (hit) initial[id] = hit; }
    setTitles(initial);
    setStates(Object.fromEntries(ids.map(id => [id, initial[id] ? "ready" : engine ? "pending" : "unavailable"])));
    if (!engine) return;
    let active = true;
    void (async () => {
      let enrolled = false;
      try { enrolled = (await engine.status()).enrolled; } catch { enrolled = false; }
      const missing = ids.filter(id => !initial[id]);
      if (!enrolled) { if (active) setStates(current => ({ ...current, ...Object.fromEntries(missing.map(id => [id, "unavailable"])) })); return; }
      const network: string[] = [];
      for (const id of missing) {
        if (!active) return;
        try { const title = titleFrom(await engine.read(id, "WORK")); if (title) { rememberTitle(id, title); setTitles(current => ({ ...current, [id]: title })); setStates(current => ({ ...current, [id]: "ready" })); continue; } } catch { /* no local group for this task yet */ }
        network.push(id);
      }
      for (const [index, id] of network.entries()) {
        if (!active) return;
        if (index >= networkBudget) { setStates(current => ({ ...current, [id]: "unavailable" })); continue; }
        try {
          const title = titleFrom(await engine.sync(id, "WORK"));
          if (!active) return;
          if (title) { rememberTitle(id, title); setTitles(current => ({ ...current, [id]: title })); }
          setStates(current => ({ ...current, [id]: title ? "ready" : "unavailable" }));
        } catch { if (active) setStates(current => ({ ...current, [id]: "unavailable" })); }
      }
    })();
    return () => { active = false; };
  }, [engine, scopeKey, key, networkBudget]);
  return { titles, states };
}

/** Local-only match over titles this device decrypted during the current session window. */
export function searchCachedTitles(match: (title: string) => boolean, limit = 5, now = Date.now()): { id: string; title: string }[] {
  const hits: { id: string; title: string }[] = [];
  for (const [id, entry] of cache) { if (now - entry.at > ttlMs) continue; if (match(entry.title)) hits.push({ id, title: entry.title }); if (hits.length >= limit) break; }
  return hits;
}
