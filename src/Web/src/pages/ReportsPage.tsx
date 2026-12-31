import { useState } from "react";
import { ApiError, isRecord } from "../api/client";
import { useResource } from "../api/resources";
import { ErrorState, Loading } from "../components/States";
import { useAuth } from "../auth/AuthContext";
import { permitted } from "../api/contracts";
import { useMutation } from "../api/resources";
import { MutationState } from "../components/MutationState";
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
  const { session } = useAuth(); if (!permitted(session, "reports.read")) return <p className="state" role="alert">قراءة التقارير تتطلب reports.read.</p>; return <AuthorizedReports />;
}
function AuthorizedReports() {
  const { api, session } = useAuth(); const mutation = useMutation();
  const [period, setPeriod] = useState("daily");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const report = useResource(reportPath(period, date), parseReport);
  const [preparedFile, setPreparedFile] = useState<{ bytes: Uint8Array<ArrayBuffer>; name: string; mime: string } | null>(null); const [consent, setConsent] = useState(false); const [written, setWritten] = useState(false);
  const picker = (window as Window & { showSaveFilePicker?: (options: unknown) => Promise<{ createWritable(): Promise<{ write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void> }> }> }).showSaveFilePicker;
  async function exportFile(format: "pdf" | "xlsx") {
    if (!report.data || !permitted(session, "reports.export")) return;
    await mutation.run(async () => {
      const receipt = await api.request("/api/v1/reports/exports", { method: "POST", body: { period, format, at: `${date}T12:00:00Z` } }); if (!isRecord(receipt) || typeof receipt.id !== "string") throw new ApiError(502, "لم تؤكد الخدمة صلاحية وحدث طلب التصدير.");
      const tools = await import("../reports/export"); let bytes: Uint8Array<ArrayBuffer>; if (format === "pdf") { const font = await tools.loadExportFont(); bytes = await tools.reportPdf(report.data!, font.bytes, font.license); } else bytes = tools.reportXlsx(report.data!);
      setPreparedFile({ bytes, name: `report-${period}-${date}.${format}`, mime: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }); setConsent(false); setWritten(false);
    });
  }
  async function savePrepared() { if (!preparedFile || !consent || !picker) return; const file = preparedFile; await mutation.run(async () => { const handle = await picker.call(window, { suggestedName: file.name, types: [{ description: "تقرير مؤسسي", accept: { [file.mime]: [file.name.endsWith(".pdf") ? ".pdf" : ".xlsx"] } }] }); const writable = await handle.createWritable(); await writable.write(file.bytes); await writable.close(); file.bytes.fill(0); setPreparedFile(null); setWritten(true); }); }
  async function printReport() { if (!report.data || !permitted(session, "reports.export")) return; await mutation.run(async () => { const receipt = await api.request("/api/v1/reports/exports", { method: "POST", body: { period, format: "pdf", at: `${date}T12:00:00Z` } }); if (!isRecord(receipt) || typeof receipt.id !== "string") throw new ApiError(502, "لم تؤكد الخدمة حدث طلب الطباعة."); await document.fonts.ready; window.print(); }); }
  return <><div className="page-head"><h1>التقارير</h1></div><section className="priority-card"><div className="report-filters"><label>الفترة<select value={period} onChange={event => setPeriod(event.target.value)}><option value="daily">يومي</option><option value="weekly">أسبوعي</option><option value="monthly">شهري</option></select></label><label>التاريخ المرجعي (UTC)<input type="date" value={date} onChange={event => { if (event.target.value && Number.isFinite(Date.parse(event.target.value))) setDate(event.target.value); }} /></label></div>
    {report.loading ? <Loading /> : report.error ? <ErrorState error={report.error} retry={report.refresh} /> : report.data && <><p>نطاق الخدمة: <time dateTime={report.data.start}>{report.data.start}</time> — <time dateTime={report.data.end}>{report.data.end}</time> (النهاية غير مشمولة)</p><dl className="metadata">{reportFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{report.data!.counts[key]}</dd></div>)}</dl><p className="muted">إحصاءات وصفية من الخادم ضمن صلاحياتك؛ لا توجد مجاميع مالية على الخادم.</p>{permitted(session, "reports.export") && <div className="actions"><button className="outline" disabled={mutation.pending} onClick={() => void printReport()}>إعداد طلب مدقّق وفتح حوار الطباعة</button>{picker && <><button className="outline" disabled={mutation.pending} onClick={() => void exportFile("pdf")}>إعداد PDF محلي مدقّق</button><button className="outline" disabled={mutation.pending} onClick={() => void exportFile("xlsx")}>إعداد Excel محلي مدقّق</button></>}</div>}{preparedFile && <div className="capability"><p>أُعد الملف في الذاكرة فقط. اختر وسيطاً مؤسسياً خاصاً؛ المتصفح لا يتحقق من ACL أو اعتماد المجلد ولا ينزل تلقائياً إلى مجلد عام.</p><label className="permission-choice"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /> تحققت من حماية الوسيط المختار وفق سياسة الجهة</label><button className="outline" disabled={!consent || mutation.pending} onClick={() => void savePrepared()}>اختيار ملف خاص وكتابة التقرير</button></div>}{!picker && <p>الحفظ الخاص عبر File System Access غير متاح في هذا المتصفح؛ لا يوجد بديل تنزيل تلقائي. حوار الطباعة متاح.</p>}{written && <p role="status">اكتملت كتابة الملف الذي اخترته وإغلاقه؛ حماية المجلد على مستوى النظام ليست قابلة للتحقق من المتصفح.</p>}<p className="muted">حدث التدقيق يؤكد طلب التصدير فقط؛ لا يدّعي أن الملف حُفظ أو طُبع.</p><MutationState {...mutation} /></>}
  </section></>;
}
