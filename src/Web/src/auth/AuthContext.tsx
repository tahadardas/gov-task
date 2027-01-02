import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiClient, ApiError } from "../api/client";
import { parseSession, type Session } from "../api/contracts";
import { collectWebDeviceMetadata, getDeviceIdentity, proveDevice } from "./device";

type Auth = { api: ApiClient; session: Session | null; loading: boolean; error: unknown; refresh: () => void; login: (fields: { userName: string; password: string; totp: string; backupCode?: string }) => Promise<void>; logout: () => Promise<void> };
const Context = createContext<Auth | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const recoveryFlight = useRef<Promise<boolean> | null>(null);
  const api = useMemo(() => new ApiClient(window.location.origin, () => { setSession(null); setError(null); }), []);
  useEffect(() => {
    api.setRecovery(() => {
      if (recoveryFlight.current) return recoveryFlight.current;
      const recover = async () => {
        try {
          if (!navigator.locks || localStorage.getItem("gov-task-session-present") !== "1") return false;
          const identity = await getDeviceIdentity();
          return await navigator.locks.request(`gov-task-cookie-refresh:${identity.deviceId}`, async () => {
            // A second tab checks the rotated access cookie *inside* the device lock before any POST.
            try { const current = parseSession(await api.request("/api/v1/auth/me", { allowUnauthorized: true })); if (current.deviceId !== identity.deviceId) return false; setSession(current); return true; } catch (reason) { if (!(reason instanceof ApiError && reason.status === 401)) return false; }
            const marker = `gov-task-refresh-uncertain:${identity.deviceId}`;
            if (localStorage.getItem(marker) === "1") return false;
            const proof = await proveDevice(api, identity);
            // Only a non-secret uncertainty flag is shared across tabs. No cookie/token is readable here.
            localStorage.setItem(marker, "1");
            await api.request("/api/v1/auth/refresh", { method: "POST", allowUnauthorized: true, body: { client: "web", deviceId: identity.deviceId, ...proof } });
            api.resetCsrf();
            const authenticated = parseSession(await api.request("/api/v1/auth/me", { allowUnauthorized: true })); if (authenticated.deviceId !== identity.deviceId) return false; localStorage.removeItem(marker); setSession(authenticated); return true;
          });
        } catch { return false; } // Never retry an uncertain consumed refresh cookie; fresh login is required.
      };
      const flight = recover(); recoveryFlight.current = flight; void flight.finally(() => { if (recoveryFlight.current === flight) recoveryFlight.current = null; }); return flight;
    }); return () => api.setRecovery(null);
  }, [api]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    api.request("/api/v1/auth/me", { signal: controller.signal }).then(value => { if (!controller.signal.aborted) { setSession(parseSession(value)); localStorage.setItem("gov-task-session-present", "1"); } }).catch(reason => {
      if (!controller.signal.aborted) { setSession(null); if (!(reason instanceof ApiError && reason.status === 401)) setError(reason); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, attempt]);
  useEffect(() => {
    if (!session) return;
    void api.request("/api/v1/auth/devices/metadata", { method: "POST", body: collectWebDeviceMetadata() }).catch(() => undefined);
  }, [api, session?.deviceId]);
  async function login(fields: { userName: string; password: string; totp: string; backupCode?: string }) {
    const identity = await getDeviceIdentity();
    const proof = await proveDevice(api, identity);
    await api.request("/api/v1/auth/login", { method: "POST", body: { ...fields, deviceId: identity.deviceId, ...proof, client: "web" }, allowUnauthorized: true });
    api.resetCsrf();
    // The cookie, not a response bearer token, must authenticate the next request.
    const authenticated = parseSession(await api.request("/api/v1/auth/me"));
    localStorage.setItem("gov-task-session-present", "1"); localStorage.removeItem(`gov-task-refresh-uncertain:${identity.deviceId}`);
    setSession(authenticated); setError(null);
  }
  async function logout() { await api.request("/api/v1/auth/logout", { method: "POST" }); api.resetCsrf(); localStorage.removeItem("gov-task-session-present"); if (session) localStorage.removeItem(`gov-task-refresh-uncertain:${session.deviceId}`); setSession(null); setError(null); }
  return <Context.Provider value={{ api, session, loading, error, refresh: () => setAttempt(n => n + 1), login, logout }}>{children}</Context.Provider>;
}
export function useAuth(): Auth { const auth = useContext(Context); if (!auth) throw new Error("AuthProvider required"); return auth; }
