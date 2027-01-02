import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthContext";
import { WorkerCrypto } from "../crypto/WorkerCrypto";
import { EncryptedEngine } from "./engine";
type Value = { engine: EncryptedEngine | null; error: unknown; loading: boolean };
const Context = createContext<Value>({ engine: null, error: null, loading: true });
export function E2EEProvider({ children }: { children: ReactNode }) {
  const { session, api } = useAuth(); const [value, setValue] = useState<Value>({ engine: null, error: null, loading: false });
  useEffect(() => {
    if (!session) { setValue({ engine: null, error: null, loading: false }); return; }
    let active = true; let engine: EncryptedEngine | null = null; let worker: WorkerCrypto | null = null;
    setValue({ engine: null, error: null, loading: true });
    (async () => { try { const current = await api.request("/api/v1/auth/me"); if (!current || typeof current !== "object" || !("userId" in current) || current.userId !== session.userId || !("deviceId" in current) || current.deviceId !== session.deviceId) throw new Error("Authenticated crypto scope mismatch"); worker = new WorkerCrypto(); await worker.initialize(`${session.userId}:${session.deviceId}`); engine = new EncryptedEngine(worker, api, session); if (active) setValue({ engine, error: null, loading: false }); else engine.close(); } catch (error) { worker?.close(); if (active) setValue({ engine: null, error, loading: false }); } })();
    return () => { active = false; engine?.close(); worker?.close(); };
  }, [session?.userId, session?.deviceId, api]);
  useEffect(() => { if (session && value.engine) value.engine.updateSession(session); }, [session, value.engine]);
  useEffect(() => {
    if (!session || !value.engine) return;
    const run = () => { if (document.visibilityState === "visible") void value.engine!.bootstrap().catch(() => undefined); };
    void value.engine.bootstrap().catch(() => undefined);
    const timer = window.setInterval(run, 30_000);
    document.addEventListener("visibilitychange", run);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", run); };
  }, [session?.userId, session?.deviceId, value.engine]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useE2EE() { return useContext(Context); }
