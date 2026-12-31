import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export function useResource<T>(path: string, parse: (value: unknown) => T) {
  const { api } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ path: string; data: T | null; error: unknown; loading: boolean }>({ path, data: null, error: null, loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setResult({ path, data: null, error: null, loading: true });
    api.request(path, { signal: controller.signal }).then(value => {
      const data = parse(value);
      if (!controller.signal.aborted) setResult({ path, data, error: null, loading: false });
    }).catch(error => { if (!controller.signal.aborted) setResult({ path, data: null, error, loading: false }); });
    return () => controller.abort();
  }, [api, path, parse, attempt]);
  return { ...(result.path === path ? result : { data: null, error: null, loading: true }), refresh: () => setAttempt(n => n + 1) };
}

export function useMutation() {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState(false);
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true; setPending(true); setError(null); setSuccess(false);
    try { await action(); setSuccess(true); return true; }
    catch (reason) { setError(reason); return false; }
    finally { busy.current = false; setPending(false); }
  }
  return { pending, error, success, run };
}
