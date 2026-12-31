import { useEffect, useState } from "react";
import { ApiError, isRecord } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { CryptoBlocker, ErrorState, Loading } from "../components/States";

const fields = [["active", "قيد التنفيذ"], ["dueToday", "تستحق اليوم"], ["overdue", "متأخرة"], ["awaitingReceipt", "بانتظار الاستلام"], ["awaitingReview", "بانتظار المراجعة"], ["urgentObstacles", "عوائق عاجلة"]] as const;
export function parseDashboard(value: unknown): Record<string, number> {
  if (!isRecord(value)) throw new ApiError(502, "استجابة لوحة القيادة غير صالحة.");
  const result: Record<string, number> = {};
  for (const [key] of fields) {
    const count = value[key];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new ApiError(502, "استجابة لوحة القيادة غير صالحة.");
    result[key] = count;
  }
  return result;
}
export function DashboardPage() {
  const { api } = useAuth();
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setCounts(null); setError(null); setLoading(true);
    api.request("/api/v1/dashboard", { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setCounts(parseDashboard(value)); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, attempt]);
  return <><div className="page-head"><div><h1>نظرة عامة</h1><p>إحصاءات فعلية للمهمات المسموح لك الوصول إليها</p></div><button className="outline" disabled={loading} onClick={() => setAttempt(n => n + 1)}>تحديث</button></div>{loading ? <Loading /> : error ? <ErrorState error={error} retry={() => setAttempt(n => n + 1)} /> : counts && <section className="metrics dashboard-metrics" aria-label="ملخص المهمات">{fields.map(([key, label]) => <article className={`metric ${key === "overdue" || key === "urgentObstacles" ? "red" : ""}`} key={key}><div><strong>{counts[key]}</strong><span>{label}</span></div></article>)}</section>}<CryptoBlocker /></>;
}
