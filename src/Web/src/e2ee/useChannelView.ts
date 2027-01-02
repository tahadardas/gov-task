import { useCallback, useEffect, useState } from "react";
import { useE2EE } from "./Context";
import type { GroupView } from "./engine";
import type { Channel } from "./types";
import { useChannelUpdates } from "./useChannelUpdates";
import { retainVerifiedSnapshot } from "./refresh-policy";

/** Verified channel view: local state first, then authoritative sync; refreshed by realtime notices and reconnects. */
export function useChannelView(taskId: string, channel: Channel, enabled = true) {
  const { engine, loading: engineLoading, error: engineError } = useE2EE();
  const [view, setView] = useState<GroupView | null>(null); const [error, setError] = useState<unknown>(null); const [fetching, setFetching] = useState(false); const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt(n => n + 1), []);
  const updates = useChannelUpdates(taskId, channel, refresh);
  useEffect(() => { setView(null); }, [taskId, channel]);
  useEffect(() => {
    if (!engine || !enabled) return; let active = true; setFetching(true); setError(null);
    engine.read(taskId, channel).then(local => { if (active && local.epoch !== null) setView(current => current ?? local); }).catch(() => undefined);
    engine.sync(taskId, channel).then(result => { if (active) setView(result); }).catch(reason => { if (active) { setError(reason); if (!retainVerifiedSnapshot(reason)) setView(null); } }).finally(() => { if (active) setFetching(false); });
    const online = () => { if (active) refresh(); }; window.addEventListener("online", online);
    return () => { active = false; window.removeEventListener("online", online); };
  }, [engine, taskId, channel, attempt, enabled, refresh]);
  return { engine, view, setView, error: error ?? (engineLoading ? null : engine ? null : engineError), fetching: fetching || engineLoading, refresh, updates };
}
