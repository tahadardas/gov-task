import { useEffect, useState } from "react";
import { ApiError, isRecord } from "./client";
import { validUuid } from "./management";
import { useAuth } from "../auth/AuthContext";

export type Person = { id: string; displayName: string; role: string | null };
export function parseDirectory(value: unknown): Person[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 500) throw new ApiError(502, "استجابة دليل الموظفين غير صالحة.");
  return value.items.map(item => {
    if (!isRecord(item) || !validUuid(item.id) || typeof item.displayName !== "string" || item.displayName.length > 150 || (item.role !== null && typeof item.role !== "string")) throw new ApiError(502, "استجابة دليل الموظفين غير صالحة.");
    return { id: item.id, displayName: item.displayName, role: item.role as string | null };
  });
}

// One in-flight/settled request per session scope; names are non-secret directory metadata held in memory only.
let cached: { scope: string; promise: Promise<Person[]> } | null = null;
export function invalidateDirectory() { cached = null; }

export function useDirectory() {
  const { api, session } = useAuth();
  const scope = session ? `${session.userId}:${session.sessionId}` : "";
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!scope) return;
    let active = true;
    if (!cached || cached.scope !== scope) cached = { scope, promise: api.request("/api/v1/auth/directory").then(parseDirectory) };
    const current = cached;
    current.promise.then(list => { if (active) { setPeople(list); setError(null); } }).catch(reason => { if (cached === current) cached = null; if (active) setError(reason); });
    return () => { active = false; };
  }, [api, scope]);
  const byId = new Map((people ?? []).map(person => [person.id, person]));
  const name = (id: string | null | undefined) => !id ? "—" : id === session?.userId ? (session.displayName ? `${session.displayName} (أنت)` : "أنت") : byId.get(id)?.displayName ?? "موظف غير معروف";
  return { people, error, name };
}
