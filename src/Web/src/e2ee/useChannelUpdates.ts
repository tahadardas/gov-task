import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { isRecord } from "../api/client";
import type { Channel } from "./types";
export function useChannelUpdates(taskId: string, channel: Channel, synchronize: () => void) {
  const { api, session } = useAuth(); const callback = useRef(synchronize); callback.current = synchronize;
  const [state, setState] = useState<"connecting" | "connected" | "disconnected">("disconnected");
  useEffect(() => {
    if (!session) return; let active = true; let connection: import("@microsoft/signalr").HubConnection | null = null; let notification: ReturnType<typeof setTimeout> | null = null; setState("connecting");
    void (async () => {
      const csrf = await api.request("/api/v1/auth/csrf"); if (!isRecord(csrf) || typeof csrf.token !== "string") throw new Error("Realtime CSRF token unavailable");
      const sdk = await import("@microsoft/signalr"); if (!active) return;
      connection = new sdk.HubConnectionBuilder().withUrl("/api/v1/updates", { withCredentials: true, headers: { "X-CSRF-Token": csrf.token } }).configureLogging(sdk.LogLevel.None).withAutomaticReconnect().build();
      // A transaction may emit several generic notices. Coalesce them; persisted cursors,
      // not event counts, determine content. Do not amplify them into an API request burst.
      connection.on("Updated", () => { if (!active || notification) return; notification = setTimeout(() => { notification = null; if (active) callback.current(); }, 750); });
      connection.onreconnecting(() => { if (active) setState("connecting"); });
      connection.onreconnected(() => { void (async () => { await connection!.invoke("Subscribe", taskId, channel); if (active) { setState("connected"); callback.current(); } })().catch(() => { if (active) setState("disconnected"); }); });
      connection.onclose(() => { if (active) setState("disconnected"); });
      await connection.start(); if (!active) { await connection.stop(); return; } await connection.invoke("Subscribe", taskId, channel); if (active) setState("connected");
    })().catch(() => { if (active) setState("disconnected"); void connection?.stop(); });
    return () => { active = false; if (notification) clearTimeout(notification); void connection?.stop(); };
  }, [api, session?.sessionId, taskId, channel]);
  return state;
}
