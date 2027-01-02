import { useState } from "react";
import { AlertOctagon, CheckCircle2, Clock } from "lucide-react";
import { parseObstacleQueue, severities } from "../api/queues";
import { useResource } from "../api/resources";
import { useDirectory } from "../api/directory";
import { ErrorState, EmptyState } from "../components/States";
import { Link } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { formatDateTime, formatRelative } from "../ui/format";

export function SeverityBadge({ severity }: { severity: number }) {
  return <span className={`badge ${severity >= 4 ? "badge-danger-solid" : severity === 3 ? "badge-danger" : severity === 2 ? "badge-warning" : "badge-outline"}`}><AlertOctagon aria-hidden="true" />{severities[severity]}</span>;
}

export function ObstaclesPage() {
  const [includeResolved, setIncludeResolved] = useState(false);
  const [severity, setSeverity] = useState("");
  const list = useResource(`/api/v1/queues/obstacles?limit=100${includeResolved ? "&resolved=true" : ""}`, parseObstacleQueue);
  const { name } = useDirectory();
  const now = Date.now();
  const rows = (list.data ?? []).filter(row => !severity || String(row.severity) === severity);
  return <>
    <div className="page-head"><div><h1>المعوقات</h1><p>المعوقات في المهمات التي تملك عضوية قناة العمل فيها. التفاصيل مشفرة وتظهر داخل المهمة.</p></div></div>
    <section className="card card-flush">
      <div className="toolbar table-toolbar">
        <div className="segmented" role="group" aria-label="الحالة"><button aria-pressed={!includeResolved} onClick={() => setIncludeResolved(false)}>المفتوحة</button><button aria-pressed={includeResolved} onClick={() => setIncludeResolved(true)}>الكل مع المعالجة</button></div>
        <label className="field">الخطورة<select value={severity} onChange={event => setSeverity(event.target.value)}><option value="">الكل</option>{[4, 3, 2, 1].map(value => <option key={value} value={value}>{severities[value]}</option>)}</select></label>
      </div>
      {list.loading ? <SkeletonRows rows={5} columns={6} /> : list.error ? <ErrorState error={list.error} retry={list.refresh} /> : !rows.length ? <EmptyState title={includeResolved ? "لا توجد معوقات" : "لا توجد معوقات مفتوحة"} icon={<CheckCircle2 />} /> :
        <div className="table-wrap"><table className="table"><caption className="sr-only">المعوقات</caption>
          <thead><tr><th scope="col">المهمة</th><th scope="col">الخطورة</th><th scope="col">تاريخ التسجيل</th><th scope="col">سجّله</th><th scope="col">المسؤول عن المعالجة</th><th scope="col">موعد المتابعة</th><th scope="col">الحالة</th><th scope="col"><span className="sr-only">الإجراءات</span></th></tr></thead>
          <tbody>{rows.map(row => { const late = !row.resolvedAt && row.followUpAt && Date.parse(row.followUpAt) < now; return <tr key={row.id}>
            <td><Link to={`/tasks/${row.taskId}?tab=obstacles`}><bdi>{row.publicReference}</bdi></Link></td>
            <td><SeverityBadge severity={row.severity} /></td>
            <td><time dateTime={row.createdAt} title={formatDateTime(row.createdAt)}>{formatRelative(row.createdAt, now)}</time></td>
            <td>{name(row.createdBy)}</td>
            <td>{row.responsibleId ? name(row.responsibleId) : <span className="subtle">غير محدد</span>}</td>
            <td>{row.followUpAt ? <span className={late ? "due late" : ""}>{late && <Clock size={14} aria-hidden="true" />}<time dateTime={row.followUpAt}>{formatDateTime(row.followUpAt)}</time>{late && " — متأخرة"}</span> : "—"}</td>
            <td>{row.resolvedAt ? <span className="badge badge-success"><CheckCircle2 aria-hidden="true" />عولج {formatRelative(row.resolvedAt, now)}</span> : <span className="badge badge-warning"><Clock aria-hidden="true" />مفتوح</span>}</td>
            <td><Link to={`/tasks/${row.taskId}?tab=obstacles`} className="btn btn-secondary btn-sm">{row.resolvedAt ? "عرض السجل" : "متابعة"}</Link></td>
          </tr>; })}</tbody></table></div>}
    </section>
  </>;
}
