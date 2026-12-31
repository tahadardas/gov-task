import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiClient, ApiError } from "../api/client";
import { parseSession, type Session } from "../api/contracts";
import { getDeviceIdentity, proveDevice } from "./device";

type Auth = { api: ApiClient; session: Session | null; loading: boolean; error: unknown; refresh: () => void; login: (fields: { userName: string; password: string; totp: string }) => Promise<void>; logout: () => Promise<void> };
const Context = createContext<Auth | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const api = useMemo(() => new ApiClient(window.location.origin, () => { setSession(null); setError(null); }), []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    api.request("/api/v1/auth/me", { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setSession(parseSession(value)); }).catch(reason => {
      if (!controller.signal.aborted) { setSession(null); if (!(reason instanceof ApiError && reason.status === 401)) setError(reason); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, attempt]);
  async function login(fields: { userName: string; password: string; totp: string }) {
    const identity = await getDeviceIdentity();
    const proof = await proveDevice(api, identity);
    await api.request("/api/v1/auth/login", { method: "POST", body: { ...fields, deviceId: identity.deviceId, ...proof, client: "web" }, allowUnauthorized: true });
    // The cookie, not a response bearer token, must authenticate the next request.
    const authenticated = parseSession(await api.request("/api/v1/auth/me"));
    setSession(authenticated); setError(null);
  }
  async function logout() { await api.request("/api/v1/auth/logout", { method: "POST" }); setSession(null); setError(null); }
  return <Context.Provider value={{ api, session, loading, error, refresh: () => setAttempt(n => n + 1), login, logout }}>{children}</Context.Provider>;
}
export function useAuth(): Auth { const auth = useContext(Context); if (!auth) throw new Error("AuthProvider required"); return auth; }
