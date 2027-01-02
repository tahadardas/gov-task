import { useMemo, useState } from "react";
import { BarChart3, Calculator, FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { ApiError, errorMessage, isRecord } from "../api/client";
import { useResource, useMutation } from "../api/resources";
import { ErrorState } from "../components/States";
import { useAuth } from "../auth/AuthContext";
import { permitted, priorities } from "../api/contracts";
import { useDirectory } from "../api/directory";
import { parseExpenseQueue } from "../api/queues";
import { useE2EE } from "../e2ee/Context";
import { MutationState } from "../components/MutationState";
import { SkeletonCards } from "../ui/Skeleton";
import { useToast } from "../ui/Toast";
import { dayKey, formatDateTime, formatLongDate, formatNumber } from "../ui/format";
import { loadLedgers, mergeTotals } from "../finance/ledger";
import { aggregateExpenses, formatMinorUnits } from "../finance/money";
import { TotalsView } from "./FinancePage";
import type { ReportSection } from "../reports/export";

export const reportFields = [["opening", "رصيد البداية"], ["newTasks", "مهمات جديدة"], ["closed", "مغلقة"], ["cancelled", "ملغاة"], ["closing", "رصيد النهاية"], ["due", "مستحقة"], ["overdue", "متأخرة"], ["unacknowledged", "غير مستلمة"], ["openObstacles", "عوائق مفتوحة"]] as const;
type Breakdown = { phases: Record<string, number>; openByPriority: number[]; urgentObstacles: number; pendingExpenses: number; closedOnTime: number };
type Report = { period: string; start: string; end: string; counts: Record<string, number>; breakdown?: Breakdown };
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export function parseReport(value: unknown): Report {
  if (!isRecord(value) || !["daily", "weekly", "monthly"].includes(value.period as string) || typeof value.start !== "string" || typeof value.end !== "string" || !Number.isFinite(Date.parse(value.start)) || !Number.isFinite(Date.parse(value.end)) || Date.parse(value.start) >= Date.parse(value.end)) throw new ApiError(502, "عقد التقرير غير صالح.");
  const counts: Record<string, number> = {};
  for (const [key] of reportFields) { const item = value[key]; if (!count(item)) throw new ApiError(502, "عقد التقرير غير صالح."); counts[key] = item; }
  let breakdown: Breakdown | undefined;
  const b = value.breakdown;
  if (isRecord(b) && isRecord(b.phases) && Array.isArray(b.openByPriority) && b.openByPriority.length === 4 && b.openByPriority.every(count) && count(b.urgentObstacles) && count(b.pendingExpenses) && count(b.closedOnTime) && Object.values(b.phases).every(count)) breakdown = { phases: b.phases as Record<string, number>, openByPriority: b.openByPriority as number[], urgentObstacles: b.urgentObstacles, pendingExpenses: b.pendingExpenses, closedOnTime: b.closedOnTime };
  return { period: value.period as string, start: value.start, end: value.end, counts, ...(breakdown ? { breakdown } : {}) };
}
export function reportPath(period: string, date: string, filters: { person?: string; priority?: string } = {}) {
  if (!["daily", "weekly", "monthly"].includes(period) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date) throw new ApiError(400, "الفترة أو التاريخ غير صالح.");
  const query = new URLSearchParams({ period, at: `${date}T12:00:00Z` });
  if (filters.person) query.set("person", filters.person);
  if (filters.priority) { if (!/^[1-4]$/.test(filters.priority)) throw new ApiError(400, "الأولوية غير صالحة."); query.set("priority", filters.priority); }
  return `/api/v1/reports?${query}`;
}
const periodLabels: Record<string, string> = { daily: "تقرير يومي", weekly: "تقرير أسبوعي", monthly: "تقرير شهري" };
const phaseLabels: [string, string][] = [["draft", "مسودة"], ["assigned", "مسندة"], ["active", "قيد التنفيذ"], ["review", "للمراجعة"], ["closed", "مغلقة"], ["cancelled", "ملغاة"]];

export function ReportsPage() {
  const { session } = useAuth(); if (!permitted(session, "reports.read")) return <p className="state" role="alert">قراءة التقارير تتطلب صلاحية «عرض التقارير».</p>; return <AuthorizedReports />;
}

function AuthorizedReports() {
  const { api, session } = useAuth(); const { engine } = useE2EE(); const directory = useDirectory(); const mutation = useMutation(); const toast = useToast();
  const [period, setPeriod] = useState("weekly");
  const [date, setDate] = useState(() => dayKey(new Date()));
  const [person, setPerson] = useState(""); const [priority, setPriority] = useState("");
  const path = useMemo(() => { try { return reportPath(period, date, { person, priority }); } catch { return reportPath(period, dayKey(new Date())); } }, [period, date, person, priority]);
  const report = useResource(path, parseReport);
  const expenses = useResource("/api/v1/queues/expenses?limit=100", parseExpenseQueue);
  const [money, setMoney] = useState<{ totals: ReturnType<typeof aggregateExpenses>; failed: number; key: string } | null>(null);
  const [computing, setComputing] = useState(false);
  const [preparedFile, setPreparedFile] = useState<{ bytes: Uint8Array<ArrayBuffer>; name: string; mime: string } | null>(null); const [consent, setConsent] = useState(false);
  const picker = (window as Window & { showSaveFilePicker?: (options: unknown) => Promise<{ createWritable(): Promise<{ write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void> }> }> }).showSaveFilePicker;
  const data = report.data;
  const moneyKey = `${data?.start}|${data?.end}|${person}`;
  const inPeriod = (expenses.data ?? []).filter(row => data && Date.parse(row.createdAt) >= Date.parse(data.start) && Date.parse(row.createdAt) < Date.parse(data.end) && (!person || row.submittedBy === person));
  const filtersText = [person ? `الموظف: ${directory.name(person)}` : "", priority ? `الأولوية: ${priorities[Number(priority)]}` : ""].filter(Boolean).join(" · ") || "كل المهمات المصرح بها";
  const completion = data && data.counts.closed + data.counts.closing > 0 ? Math.round(100 * data.counts.closed / (data.counts.closed + data.counts.closing)) : null;

  async function computeMoney() {
    if (!engine || !data) return; setComputing(true);
    try {
      const ids = [...new Set(inPeriod.map(row => row.taskId))].slice(0, 20); const wanted = new Set(inPeriod.map(row => row.id));
      const ledgers = await loadLedgers(api, engine, ids); const totals = { approved: new Map<string, bigint>(), pending: new Map<string, bigint>() }; let failed = 0;
      for (const rows of ledgers.values()) { if (rows instanceof Error) { failed++; continue; } mergeTotals(totals, aggregateExpenses(rows.filter(row => wanted.has(row.expense.id) && row.details && (row.approved || ["draft", "submitted"].includes(row.expense.state))).map(row => ({ amount: row.details!.amount, currency: row.details!.currency, state: row.approved ? "approved" as const : "pending" as const })))); }
      setMoney({ totals, failed, key: moneyKey });
    } catch (reason) { toast(errorMessage(reason), "danger"); } finally { setComputing(false); }
  }

  function sections(): ReportSection[] {
    if (!data) return [];
    const result: ReportSection[] = [];
    if (data.breakdown) {
      result.push({ title: "المهمات حسب الحالة", rows: phaseLabels.map(([key, label]) => [label, data.breakdown!.phases[key] ?? 0]) });
      result.push({ title: "المهمات المفتوحة حسب الأولوية", rows: [1, 2, 3, 4].map(level => [priorities[level], data.breakdown!.openByPriority[level - 1]]) });
      result.push({ title: "المتابعة", rows: [["مغلقة في موعدها خلال الفترة", data.breakdown.closedOnTime], ["معوقات عاجلة مفتوحة", data.breakdown.urgentObstacles], ["مصروفات بانتظار الاعتماد", data.breakdown.pendingExpenses], ...(completion !== null ? [["نسبة الإنجاز", `${completion}%`] as [string, string]] : [])] });
    }
    if (money && money.key === moneyKey) {
      const currencies = [...new Set([...money.totals.approved.keys(), ...money.totals.pending.keys()])].sort();
      result.push({ title: "المصروفات حسب العملة (محسوبة على جهاز المُصدِر)", rows: currencies.flatMap(currency => [[`معتمد · ${currency}`, formatMinorUnits(money.totals.approved.get(currency) ?? 0n, currency)], [`بانتظار الاعتماد · ${currency}`, formatMinorUnits(money.totals.pending.get(currency) ?? 0n, currency)]] as [string, string][]) });
    }
    return result;
  }
  async function exportFile(format: "pdf" | "xlsx") {
    if (!data || !permitted(session, "reports.export")) return;
    await mutation.run(async () => {
      const receipt = await api.request("/api/v1/reports/exports", { method: "POST", body: { period, format, at: `${date}T12:00:00Z` } }); if (!isRecord(receipt) || typeof receipt.id !== "string") throw new ApiError(502, "لم تؤكد الخدمة صلاحية وحدث طلب التصدير.");
      const tools = await import("../reports/export");
      const logo = format === "pdf" ? new Uint8Array(await (await fetch("/eagle-gold.png", { cache: "force-cache" })).arrayBuffer()) : undefined;
      const meta = { title: `${periodLabels[period]} — منظومة المهمات`, periodLabel: periodLabels[period], range: `${formatLongDate(data.start)} — ${formatLongDate(new Date(Date.parse(data.end) - 1))}`, issuedAt: formatDateTime(new Date()), issuedBy: session?.displayName ?? "مستخدم مخول", classification: "للاستخدام الرسمي — سري", filters: filtersText, sections: sections(), ...(logo ? { logo } : {}) };
      let bytes: Uint8Array<ArrayBuffer>; if (format === "pdf") { const font = await tools.loadExportFont(); bytes = await tools.reportPdf({ ...data, meta }, font.bytes, font.license); } else bytes = tools.reportXlsx({ ...data, meta });
      setPreparedFile({ bytes, name: `report-${period}-${date}.${format}`, mime: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }); setConsent(false);
    });
  }
  async function savePrepared() { if (!preparedFile || !consent || !picker) return; const file = preparedFile; await mutation.run(async () => { const handle = await picker.call(window, { suggestedName: file.name, types: [{ description: "تقرير مؤسسي", accept: { [file.mime]: [file.name.endsWith(".pdf") ? ".pdf" : ".xlsx"] } }] }); const writable = await handle.createWritable(); await writable.write(file.bytes); await writable.close(); file.bytes.fill(0); setPreparedFile(null); toast("حُفظ التقرير في الموقع الذي اخترته."); }); }
  async function printReport() { if (!data || !permitted(session, "reports.export")) return; await mutation.run(async () => { const receipt = await api.request("/api/v1/reports/exports", { method: "POST", body: { period, format: "pdf", at: `${date}T12:00:00Z` } }); if (!isRecord(receipt) || typeof receipt.id !== "string") throw new ApiError(502, "لم تؤكد الخدمة حدث طلب الطباعة."); await document.fonts.ready; window.print(); }); }

  return <>
    <div className="page-head"><div><h1>التقارير</h1><p>مؤشرات وصفية ضمن صلاحياتك بتوقيت دمشق. تُحتسب كل مهمة مرة واحدة مهما تعدد المشاركون.</p></div>
      {permitted(session, "reports.export") && <div className="page-actions no-print"><button className="btn btn-secondary" disabled={mutation.pending || !data} onClick={() => void printReport()}><Printer size={16} aria-hidden="true" />طباعة</button>{picker && <><button className="btn btn-secondary" disabled={mutation.pending || !data} onClick={() => void exportFile("xlsx")}><FileSpreadsheet size={16} aria-hidden="true" />Excel</button><button className="btn btn-primary" disabled={mutation.pending || !data} onClick={() => void exportFile("pdf")}><FileDown size={16} aria-hidden="true" />PDF</button></>}</div>}
    </div>
    <section className="card card-flush no-print">
      <div className="toolbar table-toolbar">
        <div className="segmented" role="group" aria-label="الفترة">{[["daily", "يومي"], ["weekly", "أسبوعي"], ["monthly", "شهري"]].map(([key, label]) => <button key={key} aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>)}</div>
        <label className="field">التاريخ المرجعي<input type="date" value={date} onChange={event => { if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) setDate(event.target.value); }} /></label>
        {directory.people && <label className="field">الموظف<select value={person} onChange={event => setPerson(event.target.value)}><option value="">الكل</option>{directory.people.map(p => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></label>}
        <label className="field">الأولوية<select value={priority} onChange={event => setPriority(event.target.value)}><option value="">الكل</option>{[1, 2, 3, 4].map(level => <option key={level} value={level}>{priorities[level]}</option>)}</select></label>
      </div>
    </section>
    {preparedFile && <div className="alert alert-success no-print" role="status"><div className="stack-sm"><strong>الملف جاهز في الذاكرة: <bdi>{preparedFile.name}</bdi></strong><label className="check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />أوافق على حفظه في موقع محمي أختاره</label><span className="row"><button className="btn btn-primary btn-sm" disabled={!consent || mutation.pending} onClick={() => void savePrepared()}>حفظ الملف</button><button className="btn btn-ghost btn-sm" onClick={() => { preparedFile.bytes.fill(0); setPreparedFile(null); }}>تجاهل</button></span></div></div>}
    <MutationState error={mutation.error} success={false} />
    {report.loading ? <SkeletonCards /> : report.error ? <ErrorState error={report.error} retry={report.refresh} /> : data && <div className="report-body">
      <header className="print-only report-print-head"><img src="/eagle-gold.png" alt="" /><div><h1>{periodLabels[period]} — منظومة المهمات</h1><p>{filtersText} · صادر عن {session?.displayName} · {formatDateTime(new Date())} · للاستخدام الرسمي</p></div></header>
      <p className="subtle">الفترة: {formatLongDate(data.start)} — {formatLongDate(new Date(Date.parse(data.end) - 1))} · {filtersText}</p>
      <section className="stat-grid" aria-label="المؤشرات الرئيسية">
        {[["newTasks", "مهمات جديدة"], ["closed", "أُغلقت خلال الفترة"], ["overdue", "متأخرة الآن"], ["unacknowledged", "بانتظار الاستلام"]].map(([key, label]) => <div key={key} className="stat"><span className={`stat-icon ${key === "overdue" ? "danger" : key === "unacknowledged" ? "warning" : ""}`} aria-hidden="true"><BarChart3 /></span><span className="stack-sm"><span className="stat-value">{formatNumber(data.counts[key])}</span><span className="stat-label">{label}</span></span></div>)}
      </section>
      <div className="dash-grid">
        <section className="card"><div className="card-head"><h2>الحركة خلال الفترة</h2>{completion !== null && <span className="badge badge-success">نسبة الإنجاز {completion}%</span>}</div>
          <table className="table"><tbody>{reportFields.map(([key, label]) => <tr key={key}><th scope="row">{label}</th><td className="num">{formatNumber(data.counts[key])}</td></tr>)}</tbody></table></section>
        {data.breakdown && <section className="card"><div className="card-head"><h2>حسب الحالة الحالية</h2></div>
          <div className="bars">{phaseLabels.map(([key, label]) => { const value = data.breakdown!.phases[key] ?? 0; const max = Math.max(1, ...Object.values(data.breakdown!.phases)); return <div key={key} className="bar-row"><span>{label}</span><span className="bar" aria-hidden="true"><i style={{ width: `${(value / max) * 100}%` }} /></span><span className="num">{value}</span></div>; })}</div></section>}
        {data.breakdown && <section className="card"><div className="card-head"><h2>المفتوحة حسب الأولوية</h2></div>
          <table className="table"><tbody>{[1, 2, 3, 4].map(level => <tr key={level}><th scope="row">{priorities[level]}</th><td className="num">{data.breakdown!.openByPriority[level - 1]}</td></tr>)}<tr><th scope="row">معوقات عاجلة مفتوحة</th><td className="num">{data.breakdown.urgentObstacles}</td></tr><tr><th scope="row">مصروفات بانتظار الاعتماد</th><td className="num">{data.breakdown.pendingExpenses}</td></tr><tr><th scope="row">مغلقة في موعدها</th><td className="num">{data.breakdown.closedOnTime}</td></tr></tbody></table></section>}
        <section className="card dash-wide"><div className="card-head"><h2>المصروفات حسب العملة</h2><button className="btn btn-secondary btn-sm no-print" onClick={() => void computeMoney()} disabled={!engine || computing || !inPeriod.length} aria-busy={computing}><Calculator size={14} aria-hidden="true" />{computing ? "جارٍ فك القنوات المالية…" : "حساب على هذا الجهاز"}</button></div>
          {!inPeriod.length ? <p className="subtle">لا توجد مصروفات مسجلة خلال الفترة ضمن قنواتك المالية.</p> : money && money.key === moneyKey ? <><TotalsView totals={money.totals} />{money.failed > 0 && <p className="alert alert-warning">تعذر فك {money.failed} قناة مالية؛ الإجمالي لا يشملها.</p>}</> : <p className="subtle">{inPeriod.length} مصروفاً خلال الفترة. المبالغ مشفرة؛ احسبها على هذا الجهاز لتضمينها في التقرير. لا تُجمع العملات المختلفة.</p>}
        </section>
      </div>
    </div>}
  </>;
}
