import { AlarmClock, AlertOctagon, CalendarClock, CheckCheck, ClipboardList, Hourglass, PackageOpen, PlayCircle, Plus, RefreshCw, Wallet } from "lucide-react";
import { ApiError, isRecord } from "../api/client";
import { parseTaskPage, permitted, taskQueryPath, type Task } from "../api/contracts";
import { parseExpenseQueue, parseObstacleQueue, parseReminderQueue, reminderKinds, severities } from "../api/queues";
import { useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { useE2EE } from "../e2ee/Context";
import { EmptyState, ErrorState } from "../components/States";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonCards, SkeletonRows } from "../ui/Skeleton";
import { PhaseBadge, PriorityBadge, DueLabel } from "../ui/Status";
import { formatDateTime, formatLongDate, formatNumber, formatRelative } from "../ui/format";
import { useTaskTitles, type TitleState } from "../tasks/titles";
import { roleLabels } from "../shell/navigation";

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

const primary = [
  { key: "active", label: "قيد التنفيذ", hint: "مهمات يجري العمل عليها", icon: PlayCircle, tone: "" },
  { key: "dueToday", label: "تستحق اليوم", hint: "بتوقيت دمشق", icon: CalendarClock, tone: "warning" },
  { key: "overdue", label: "متأخرة", hint: "تجاوزت موعد الاستحقاق", icon: AlarmClock, tone: "danger" },
  { key: "awaitingReview", label: "بانتظار الاعتماد", hint: "مرسلة للمراجعة والاعتماد", icon: Hourglass, tone: "info" }
] as const;

const identity = (value: unknown) => value;

export function TitleCell({ task, title, state }: { task: Task; title?: string; state?: TitleState }) {
  return <span className="cell-title">
    <Link to={`/tasks/${task.id}`}>{title ?? <bdi>{task.publicReference}</bdi>}</Link>
    <span className="subtle">{title ? <bdi>{task.publicReference}</bdi> : state === "pending" ? "جارٍ فك العنوان على هذا الجهاز…" : "العنوان غير متاح على هذا الجهاز"}</span>
  </span>;
}

export function DashboardPage() {
  const { session } = useAuth(); const { engine } = useE2EE(); const navigate = useNavigate();
  const counts = useResource("/api/v1/dashboard", parseDashboard);
  const open = useResource(taskQueryPath({ view: "open", limit: 50 }), parseTaskPage);
  const overdue = useResource(taskQueryPath({ view: "overdue", limit: 5 }), parseTaskPage);
  const reminders = useResource("/api/v1/queues/reminders?limit=6", parseReminderQueue);
  const obstacles = useResource("/api/v1/queues/obstacles?limit=5", parseObstacleQueue);
  const expenses = useResource("/api/v1/queues/expenses?state=submitted&limit=5", parseExpenseQueue);
  const activity = useResource("/api/v1/notifications?latest=true", identity);
  const priorityTasks = (open.data?.items ?? []).slice().sort((a, b) => b.priority - a.priority || Date.parse(a.dueAt) - Date.parse(b.dueAt)).slice(0, 6);
  const { titles, states } = useTaskTitles(engine, session ? `${session.userId}:${session.deviceId}` : "", [...priorityTasks, ...(overdue.data?.items ?? [])].map(task => task.id), 6);
  if (!session) return null;
  const manager = session.role === "principal" || session.role === "manager";
  const refresh = () => { counts.refresh(); open.refresh(); overdue.refresh(); reminders.refresh(); obstacles.refresh(); expenses.refresh(); activity.refresh(); };
  const pendingApproval = (expenses.data ?? []).filter(row => !row.own);

  return <>
    <div className="page-head">
      <div><h1>{manager ? "نظرة عامة" : `مرحباً${session.displayName ? `، ${session.displayName}` : ""}`}</h1><p>{formatLongDate(new Date())} · {roleLabels[session.role]}</p></div>
      <div className="page-actions">
        <button className="btn btn-secondary" onClick={refresh} disabled={counts.loading}><RefreshCw size={16} aria-hidden="true" />تحديث</button>
        {permitted(session, "task.create") && <button className="btn btn-primary" onClick={() => navigate("/tasks?new=1")}><Plus size={18} aria-hidden="true" />مهمة جديدة</button>}
      </div>
    </div>

    {counts.loading ? <SkeletonCards /> : counts.error ? <ErrorState error={counts.error} retry={counts.refresh} /> : counts.data && <>
      <section className="stat-grid" aria-label="المؤشرات الرئيسية">
        {primary.map(({ key, label, hint, icon: Icon, tone }) => <Link key={key} to={`/tasks?view=${key}`} className="stat" aria-label={`${label}: ${counts.data![key]} — عرض القائمة`}>
          <span className={`stat-icon ${tone}`} aria-hidden="true"><Icon /></span>
          <span className="stack-sm"><span className="stat-value">{formatNumber(counts.data![key])}</span><span className="stat-label">{label}</span><span className="subtle">{hint}</span></span>
        </Link>)}
      </section>
      <section className="stat-grid secondary" aria-label="مؤشرات إضافية">
        <Link to="/tasks?view=awaitingReceipt" className="stat stat-sm"><span className="stat-icon brand" aria-hidden="true"><PackageOpen /></span><span className="stack-sm"><span className="stat-value">{formatNumber(counts.data.awaitingReceipt)}</span><span className="stat-label">بانتظار تأكيد الاستلام</span></span></Link>
        <Link to="/obstacles" className="stat stat-sm"><span className="stat-icon danger" aria-hidden="true"><AlertOctagon /></span><span className="stack-sm"><span className="stat-value">{formatNumber(counts.data.urgentObstacles)}</span><span className="stat-label">معوقات عاجلة مفتوحة</span></span></Link>
        <Link to="/finance?state=submitted" className="stat stat-sm"><span className="stat-icon warning" aria-hidden="true"><Wallet /></span><span className="stack-sm"><span className="stat-value">{expenses.data ? formatNumber(expenses.data.length) + (expenses.data.length >= 5 ? "+" : "") : "—"}</span><span className="stat-label">مصروفات بانتظار الاعتماد</span></span></Link>
      </section>
    </>}

    <div className="dash-grid">
      <section className="card card-flush dash-wide" aria-labelledby="priority-head">
        <div className="card-head"><h2 id="priority-head">المهمات ذات الأولوية</h2><Link to="/tasks?view=open&sort=priority-desc" className="btn btn-ghost btn-sm">عرض الكل</Link></div>
        {open.loading ? <SkeletonRows rows={4} /> : open.error ? <ErrorState error={open.error} retry={open.refresh} /> : !priorityTasks.length ? <EmptyState title="لا توجد مهمات مفتوحة" icon={<CheckCheck />} /> :
          <div className="table-wrap"><table className="table"><caption className="sr-only">المهمات المفتوحة الأعلى أولوية</caption><thead><tr><th scope="col">المهمة</th><th scope="col">الأولوية</th><th scope="col">الحالة</th><th scope="col">الاستحقاق</th></tr></thead>
            <tbody>{priorityTasks.map(task => <tr key={task.id}><td><TitleCell task={task} title={titles[task.id]} state={states[task.id]} /></td><td><PriorityBadge priority={task.priority} /></td><td><PhaseBadge phase={task.phase} /></td><td><span className="stack-sm"><time dateTime={task.dueAt}>{formatDateTime(task.dueAt)}</time><DueLabel dueAt={task.dueAt} phase={task.phase} /></span></td></tr>)}</tbody></table></div>}
      </section>

      <section className="card" aria-labelledby="overdue-head">
        <div className="card-head"><h2 id="overdue-head">المهمات المتأخرة</h2><Link to="/tasks?view=overdue" className="btn btn-ghost btn-sm">الكل</Link></div>
        {overdue.loading ? <SkeletonRows rows={3} columns={2} /> : overdue.error ? <ErrorState error={overdue.error} retry={overdue.refresh} /> : !overdue.data?.items.length ? <EmptyState title="لا توجد مهمات متأخرة" icon={<CheckCheck />} /> :
          <ul className="record-list">{overdue.data.items.map(task => <li key={task.id}><TitleCell task={task} title={titles[task.id]} state={states[task.id]} /><span className="due late"><span className="dot bad" aria-hidden="true" />{formatRelative(task.dueAt)}</span></li>)}</ul>}
      </section>

      <section className="card" aria-labelledby="reminder-head">
        <div className="card-head"><h2 id="reminder-head">التذكيرات القادمة</h2><Link to="/reminders" className="btn btn-ghost btn-sm">الكل</Link></div>
        {reminders.loading ? <SkeletonRows rows={3} columns={2} /> : reminders.error ? <ErrorState error={reminders.error} retry={reminders.refresh} /> : !reminders.data?.length ? <EmptyState title="لا توجد تذكيرات خلال 14 يوماً" /> :
          <ul className="record-list">{reminders.data.map(row => <li key={row.id}><span className="stack-sm"><Link to={`/tasks/${row.taskId}?tab=reminders`}><bdi>{row.publicReference}</bdi></Link><span className="subtle">{reminderKinds[row.kind]}{row.recurring ? " · متكرر" : ""}{!row.mine ? " · لموظف آخر" : ""}</span></span><time className="subtle" dateTime={row.nextAt}>{formatDateTime(row.nextAt)}</time></li>)}</ul>}
      </section>

      <section className="card" aria-labelledby="obstacle-head">
        <div className="card-head"><h2 id="obstacle-head">معوقات تحتاج إلى تدخل</h2><Link to="/obstacles" className="btn btn-ghost btn-sm">الكل</Link></div>
        {obstacles.loading ? <SkeletonRows rows={3} columns={2} /> : obstacles.error ? <ErrorState error={obstacles.error} retry={obstacles.refresh} /> : !obstacles.data?.length ? <EmptyState title="لا توجد معوقات مفتوحة" icon={<CheckCheck />} /> :
          <ul className="record-list">{obstacles.data.map(row => <li key={row.id}><span className="stack-sm"><Link to={`/tasks/${row.taskId}?tab=obstacles`}><bdi>{row.publicReference}</bdi></Link><span className="subtle">سُجل {formatRelative(row.createdAt)}{row.followUpAt ? ` · متابعة ${formatDateTime(row.followUpAt)}` : ""}</span></span><span className={`badge ${row.severity >= 3 ? "badge-danger" : row.severity === 2 ? "badge-warning" : "badge-outline"}`}><AlertOctagon aria-hidden="true" />{severities[row.severity]}</span></li>)}</ul>}
      </section>

      <section className="card" aria-labelledby="expense-head">
        <div className="card-head"><h2 id="expense-head">مصروفات بانتظار الاعتماد</h2><Link to="/finance?state=submitted" className="btn btn-ghost btn-sm">الكل</Link></div>
        {expenses.loading ? <SkeletonRows rows={3} columns={2} /> : expenses.error ? <ErrorState error={expenses.error} retry={expenses.refresh} /> : !expenses.data?.length ? <EmptyState title="لا توجد مصروفات معلقة ضمن قنواتك المالية" icon={<Wallet />} /> :
          <ul className="record-list">{expenses.data.map(row => <li key={row.id}><span className="stack-sm"><Link to={`/tasks/${row.taskId}?tab=finance`}><bdi>{row.publicReference}</bdi></Link><span className="subtle">قُدم {formatRelative(row.createdAt)}{row.own ? " · مصروفك (لا يمكنك اعتماده)" : ""}</span></span><span className="badge badge-warning"><Hourglass aria-hidden="true" />بانتظار الاعتماد</span></li>)}</ul>}
        {pendingApproval.length > 0 && <p className="subtle">المبالغ مشفرة وتظهر داخل قناة المالية للمهمة فقط.</p>}
      </section>

      <section className="card" aria-labelledby="activity-head">
        <div className="card-head"><h2 id="activity-head">أحدث النشاطات</h2></div>
        <ActivityList value={activity.data} loading={activity.loading} error={activity.error} retry={activity.refresh} />
      </section>
    </div>
  </>;
}

function ActivityList({ value, loading, error, retry }: { value: unknown; loading: boolean; error: unknown; retry: () => void }) {
  if (loading) return <SkeletonRows rows={3} columns={2} />;
  if (error) return <ErrorState error={error} retry={retry} />;
  const items = isRecord(value) && Array.isArray(value.items) ? value.items.filter(isRecord).slice(0, 6) : [];
  if (!items.length) return <EmptyState title="لا توجد نشاطات حديثة" icon={<ClipboardList />} />;
  return <ul className="record-list">{items.map(item => <li key={String(item.id)}><span className="stack-sm"><span>{typeof item.message === "string" ? item.message : "تحديث"}</span>{typeof item.taskId === "string" && <Link to={`/tasks/${item.taskId}`} className="subtle">فتح المهمة المرتبطة</Link>}</span>{typeof item.createdAt === "string" && <time className="subtle" dateTime={item.createdAt}>{formatRelative(item.createdAt)}</time>}</li>)}</ul>;
}
