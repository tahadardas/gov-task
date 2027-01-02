import { useState } from "react";
import { Calculator, Hourglass, Wallet } from "lucide-react";
import { expenseStates, parseExpenseQueue, type ExpenseState } from "../api/queues";
import { useResource } from "../api/resources";
import { useDirectory } from "../api/directory";
import { useAuth } from "../auth/AuthContext";
import { useE2EE } from "../e2ee/Context";
import { errorMessage } from "../api/client";
import { ErrorState, EmptyState } from "../components/States";
import { useRoute } from "../routing";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { formatDateTime } from "../ui/format";
import { formatMinorUnits } from "../finance/money";
import { ledgerTotals, loadLedgers, mergeTotals } from "../finance/ledger";

const tones: Record<ExpenseState, string> = { draft: "badge-outline", submitted: "badge-warning", approved: "badge-success", rejected: "badge-danger", paid: "badge-success", cancelled: "badge-outline" };
export function ExpenseStateBadge({ state }: { state: ExpenseState }) { return <span className={`badge ${tones[state]}`}>{state === "submitted" && <Hourglass aria-hidden="true" />}{expenseStates[state]}</span>; }

export function TotalsView({ totals }: { totals: { approved: Map<string, bigint>; pending: Map<string, bigint> } }) {
  const currencies = [...new Set([...totals.approved.keys(), ...totals.pending.keys()])].sort();
  if (!currencies.length) return <p className="subtle">لا توجد مبالغ قابلة للتحقق.</p>;
  return <div className="totals">{currencies.map(currency => <div key={currency} className="total-card">
    <span className="badge badge-brand">{currency}</span>
    <dl><div><dt>معتمد ومتحقق منه</dt><dd className="num ltr">{formatMinorUnits(totals.approved.get(currency) ?? 0n, currency)}</dd></div><div><dt>بانتظار الاعتماد</dt><dd className="num ltr">{formatMinorUnits(totals.pending.get(currency) ?? 0n, currency)}</dd></div></dl>
  </div>)}</div>;
}

export function FinancePage() {
  const { api } = useAuth(); const { engine } = useE2EE(); const { params } = useRoute(); const navigate = useNavigate(); const { name } = useDirectory();
  const state = params.get("state") && params.get("state")! in expenseStates ? params.get("state")! : "";
  const list = useResource(`/api/v1/queues/expenses?limit=100${state ? `&state=${state}` : ""}`, parseExpenseQueue);
  const [computing, setComputing] = useState<{ done: number; total: number } | null>(null);
  const [totals, setTotals] = useState<{ value: { approved: Map<string, bigint>; pending: Map<string, bigint> }; failed: number; tasks: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const taskIds = [...new Set((list.data ?? []).map(row => row.taskId))];
  async function compute() {
    if (!engine || computing) return;
    const ids = taskIds.slice(0, 20); setError(null); setComputing({ done: 0, total: ids.length });
    try {
      const ledgers = await loadLedgers(api, engine, ids, done => setComputing({ done, total: ids.length }));
      const value = { approved: new Map<string, bigint>(), pending: new Map<string, bigint>() }; let failed = 0;
      for (const rows of ledgers.values()) { if (rows instanceof Error) failed++; else mergeTotals(value, ledgerTotals(rows)); }
      setTotals({ value, failed, tasks: ids.length });
    } catch (reason) { setError(errorMessage(reason)); } finally { setComputing(null); }
  }
  return <>
    <div className="page-head"><div><h1>الفواتير والمصاريف</h1><p>المصروفات في القنوات المالية التي تملك عضويتها. المبالغ والمستفيدون مشفرة ولا تُعرض خارج قناة المالية.</p></div></div>
    <section className="card">
      <div className="card-head"><h2>الإجماليات حسب العملة</h2><button className="btn btn-secondary" onClick={() => void compute()} disabled={!engine || Boolean(computing) || !taskIds.length} aria-busy={Boolean(computing)}><Calculator size={16} aria-hidden="true" />{computing ? `جارٍ فك القنوات ${computing.done}/${computing.total}` : "حساب على هذا الجهاز"}</button></div>
      <p className="subtle">يُحسب الإجمالي محلياً بعد فك تشفير قنوات المالية تباعاً (حتى 20 مهمة في كل مرة). لا تُجمع العملات المختلفة، ولا تُحتسب الفواتير كمصروف مستقل، ولا يُحتسب اعتماد بلا قرار مشفّر متحقق منه.</p>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}
      {totals && <><TotalsView totals={totals.value} />{totals.failed > 0 && <p className="alert alert-warning" role="status">تعذر فك {totals.failed} من {totals.tasks} قناة مالية على هذا الجهاز؛ الإجمالي لا يشملها.</p>}</>}
    </section>
    <section className="card card-flush">
      <div className="toolbar table-toolbar"><div className="segmented" role="group" aria-label="حالة الاعتماد">{[["", "الكل"], ["submitted", "بانتظار الاعتماد"], ["approved", "معتمدة"], ["paid", "مدفوعة"], ["rejected", "مرفوضة"], ["draft", "مسودات"]].map(([key, label]) => <button key={key} aria-pressed={state === key} onClick={() => navigate(key ? `/finance?state=${key}` : "/finance")}>{label}</button>)}</div></div>
      {list.loading ? <SkeletonRows rows={5} columns={5} /> : list.error ? <ErrorState error={list.error} retry={list.refresh} /> : !list.data?.length ? <EmptyState title="لا توجد مصروفات ضمن هذا العرض" icon={<Wallet />} /> :
        <div className="table-wrap"><table className="table"><caption className="sr-only">المصروفات</caption>
          <thead><tr><th scope="col">المهمة</th><th scope="col">مقدم المصروف</th><th scope="col">تاريخ التسجيل</th><th scope="col">حالة الاعتماد والدفع</th><th scope="col"><span className="sr-only">الإجراءات</span></th></tr></thead>
          <tbody>{list.data.map(row => <tr key={row.id}>
            <td><Link to={`/tasks/${row.taskId}?tab=finance`}><bdi>{row.publicReference}</bdi></Link></td>
            <td>{name(row.submittedBy)}</td>
            <td><time dateTime={row.createdAt}>{formatDateTime(row.createdAt)}</time></td>
            <td><ExpenseStateBadge state={row.state} />{row.own && row.state === "submitted" && <span className="subtle"> · لا يمكنك اعتماد مصروفك</span>}</td>
            <td><Link to={`/tasks/${row.taskId}?tab=finance`} className="btn btn-secondary btn-sm">{row.state === "submitted" && !row.own ? "مراجعة واعتماد" : "فتح"}</Link></td>
          </tr>)}</tbody></table></div>}
    </section>
  </>;
}
