import { useState } from "react";
import { ApiError, isRecord } from "../api/client";
import { useResource } from "../api/resources";
import { ErrorState, Loading } from "../components/States";
export const reportFields = [["opening", "رصيد البداية"], ["newTasks", "مهمات جديدة"], ["closed", "مغلقة"], ["cancelled", "ملغاة"], ["closing", "رصيد النهاية"], ["due", "مستحقة"], ["overdue", "متأخرة"], ["unacknowledged", "غير مستلمة"], ["openObstacles", "عوائق مفتوحة"]] as const;
type Report = { period: string; start: string; end: string; counts: Record<string, number> };
export function parseReport(value: unknown): Report {
  if (!isRecord(value) || !["daily", "weekly", "monthly"].includes(value.period as string) || typeof value.start !== "string" || typeof value.end !== "string" || !Number.isFinite(Date.parse(value.start)) || !Number.isFinite(Date.parse(value.end)) || Date.parse(value.start) >= Date.parse(value.end)) throw new ApiError(502, "عقد التقرير غير صالح.");
  const counts: Record<string, number> = {};
  for (const [key] of reportFields) { const count = value[key]; if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new ApiError(502, "عقد التقرير غير صالح."); counts[key] = count; }
  return { period: value.period as string, start: value.start, end: value.end, counts };
}
export function reportPath(period: string, date: string) {
  if (!["daily", "weekly", "monthly"].includes(period) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date) throw new ApiError(400, "الفترة أو التاريخ غير صالح.");
  return `/api/v1/reports?${new URLSearchParams({ period, at: `${date}T12:00:00Z` })}`;
}
export function ReportsPage() {
  const [period, setPeriod] = useState("daily");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const report = useResource(reportPath(period, date), parseReport);
  return <><div className="page-head"><h1>التقارير</h1></div><section className="priority-card"><div className="report-filters"><label>الفترة<select value={period} onChange={event => setPeriod(event.target.value)}><option value="daily">يومي</option><option value="weekly">أسبوعي</option><option value="monthly">شهري</option></select></label><label>التاريخ المرجعي (UTC)<input type="date" value={date} onChange={event => { if (event.target.value && Number.isFinite(Date.parse(event.target.value))) setDate(event.target.value); }} /></label></div>
    {report.loading ? <Loading /> : report.error ? <ErrorState error={report.error} retry={report.refresh} /> : report.data && <><p>نطاق الخدمة: <time dateTime={report.data.start}>{report.data.start}</time> — <time dateTime={report.data.end}>{report.data.end}</time> (النهاية غير مشمولة)</p><dl className="metadata">{reportFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{report.data!.counts[key]}</dd></div>)}</dl><p className="muted">إحصاءات وصفية من الخادم ضمن صلاحياتك؛ لا توجد مجاميع مالية على الخادم.</p></>}
  </section></>;
}
