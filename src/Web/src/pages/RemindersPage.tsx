import { useMemo, useState } from "react";
import { Bell, Repeat } from "lucide-react";
import { parseReminderQueue, reminderKinds } from "../api/queues";
import { useResource } from "../api/resources";
import { useDirectory } from "../api/directory";
import { ErrorState, EmptyState } from "../components/States";
import { Link } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { dayKey, formatLongDate, formatTime, startOfOrgDay } from "../ui/format";

export function RemindersPage() {
  const [days, setDays] = useState(14); const [mine, setMine] = useState(false);
  // The range is fixed when the period changes so the request is not re-issued on every render.
  const path = useMemo(() => { const now = Date.now(); return `/api/v1/queues/reminders?${new URLSearchParams({ from: new Date(now).toISOString(), to: new Date(now + days * 86400000).toISOString(), limit: "100" })}`; }, [days]);
  const list = useResource(path, parseReminderQueue);
  const { name } = useDirectory();
  const rows = (list.data ?? []).filter(row => !mine || row.mine);
  const groups = new Map<string, typeof rows>(); for (const row of rows) { const key = dayKey(row.nextAt); groups.set(key, [...(groups.get(key) ?? []), row]); }
  return <>
    <div className="page-head"><div><h1>التذكيرات</h1><p>التذكيرات القادمة لك وللمهمات التي تملكها. أضف أو عدّل التذكيرات من تبويب «التذكيرات» في المهمة.</p></div></div>
    <section className="card card-flush">
      <div className="toolbar table-toolbar">
        <div className="segmented" role="group" aria-label="الفترة">{[[1, "اليوم"], [7, "7 أيام"], [14, "14 يوماً"], [31, "شهر"], [62, "شهران"]].map(([value, label]) => <button key={value} aria-pressed={days === value} onClick={() => setDays(value as number)}>{label}</button>)}</div>
        <label className="check"><input type="checkbox" checked={mine} onChange={event => setMine(event.target.checked)} />الموجهة إليّ فقط</label>
      </div>
      {list.loading ? <SkeletonRows rows={5} columns={3} /> : list.error ? <ErrorState error={list.error} retry={list.refresh} /> : !rows.length ? <EmptyState title="لا توجد تذكيرات في هذه الفترة" icon={<Bell />} /> :
        <div className="agenda">{[...groups].map(([key, items]) => <section key={key}><h3>{formatLongDate(startOfOrgDay(key))}</h3><ul className="record-list">{items.map(row => <li key={row.id}>
          <span className="row"><time className="cal-time" dateTime={row.nextAt}>{formatTime(row.nextAt)}</time><span className="stack-sm"><Link to={`/tasks/${row.taskId}?tab=reminders`}>{reminderKinds[row.kind]}</Link><span className="subtle"><bdi>{row.publicReference}</bdi> · {name(row.recipientId)}</span></span></span>
          {row.recurring && <span className="badge badge-outline"><Repeat aria-hidden="true" />متكرر</span>}
        </li>)}</ul></section>)}</div>}
      {list.data && list.data.length >= 100 && <p className="alert alert-warning conv-alert">تُعرض أول 100 تذكير فقط؛ ضيّق الفترة لرؤية البقية.</p>}
    </section>
  </>;
}
