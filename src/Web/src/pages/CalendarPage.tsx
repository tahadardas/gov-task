import { useEffect, useMemo, useState } from "react";
import { Bell, CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { parseTaskPage, phases, priorities, taskQueryPath, type Task } from "../api/contracts";
import { parseReminderQueue, reminderKinds, type ReminderRow } from "../api/queues";
import { useAuth } from "../auth/AuthContext";
import { useDirectory } from "../api/directory";
import { useE2EE } from "../e2ee/Context";
import { ErrorState, EmptyState } from "../components/States";
import { useRoute } from "../routing";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { PhaseBadge, PriorityBadge } from "../ui/Status";
import { addDays, dayKey, formatLongDate, formatMonthYear, formatTime, formatWeekday, orgTimeZone, startOfOrgDay, weekdayOf } from "../ui/format";
import { useTaskTitles } from "../tasks/titles";

export type CalendarMode = "month" | "week" | "day" | "agenda";
const modes: [CalendarMode, string][] = [["month", "شهري"], ["week", "أسبوعي"], ["day", "يومي"], ["agenda", "قائمة الاستحقاقات"]];
const weekStart = 1; // Monday, matching the server report week (ReportPeriods) so calendar and weekly reports agree.

/** Visible day keys (organisation zone) for a mode anchored at a day key. */
export function visibleDays(mode: CalendarMode, anchor: string): string[] {
  if (mode === "day") return [anchor];
  if (mode === "week" || mode === "agenda") { const start = addDays(anchor, -((weekdayOf(anchor) - weekStart + 7) % 7)); return Array.from({ length: mode === "agenda" ? 14 : 7 }, (_, i) => addDays(start, i)); }
  const first = `${anchor.slice(0, 7)}-01`;
  const start = addDays(first, -((weekdayOf(first) - weekStart + 7) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
export function shift(mode: CalendarMode, anchor: string, direction: 1 | -1): string {
  if (mode === "day") return addDays(anchor, direction);
  if (mode === "week") return addDays(anchor, 7 * direction);
  if (mode === "agenda") return addDays(anchor, 14 * direction);
  const [y, m] = anchor.split("-").map(Number); const date = new Date(Date.UTC(y, m - 1 + direction, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

async function loadRange(api: ReturnType<typeof useAuth>["api"], from: string, to: string, signal: AbortSignal) {
  const tasks: Task[] = []; let cursor = null; let truncated = false;
  for (let page = 0; page < 10; page++) {
    const result = parseTaskPage(await api.request(taskQueryPath({ from, to, limit: 50 }, cursor), { signal }));
    tasks.push(...result.items); cursor = result.nextCursor; if (!cursor) break; if (page === 9) truncated = true;
  }
  const reminders: ReminderRow[] = parseReminderQueue(await api.request(`/api/v1/queues/reminders?${new URLSearchParams({ from, to, limit: "100" })}`, { signal }));
  return { tasks, reminders, truncated: truncated || reminders.length >= 100 };
}

export function CalendarPage() {
  const { api, session } = useAuth(); const { engine } = useE2EE(); const { params } = useRoute(); const navigate = useNavigate(); const directory = useDirectory();
  const today = dayKey(new Date());
  const mode = (modes.some(([key]) => key === params.get("mode")) ? params.get("mode") : "month") as CalendarMode;
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : today;
  const [person, setPerson] = useState(""); const [priority, setPriority] = useState(""); const [phase, setPhase] = useState("");
  const [data, setData] = useState<Awaited<ReturnType<typeof loadRange>> | null>(null);
  const [error, setError] = useState<unknown>(null); const [loading, setLoading] = useState(true); const [attempt, setAttempt] = useState(0);
  const days = useMemo(() => visibleDays(mode, anchor), [mode, anchor]);
  const from = startOfOrgDay(days[0]).toISOString(); const to = startOfOrgDay(addDays(days[days.length - 1], 1)).toISOString();
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(null);
    loadRange(api, from, to, controller.signal).then(result => { if (!controller.signal.aborted) setData(result); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, from, to, attempt]);
  const tasks = (data?.tasks ?? []).filter(task => (!person || task.members?.includes(person) || task.leadId === person) && (!priority || String(task.priority) === priority) && (!phase || String(task.phase) === phase));
  const reminders = (data?.reminders ?? []).filter(row => !person || row.recipientId === person);
  const { titles } = useTaskTitles(engine, session ? `${session.userId}:${session.deviceId}` : "", tasks.slice(0, 40).map(task => task.id), 6);
  const byDay = new Map<string, { tasks: Task[]; reminders: ReminderRow[] }>();
  for (const key of days) byDay.set(key, { tasks: [], reminders: [] });
  for (const task of tasks) byDay.get(dayKey(task.dueAt))?.tasks.push(task);
  for (const row of reminders) byDay.get(dayKey(row.nextAt))?.reminders.push(row);
  const go = (next: { mode?: CalendarMode; date?: string }) => navigate(`/calendar?${new URLSearchParams({ mode: next.mode ?? mode, date: next.date ?? anchor })}`);
  const title = mode === "month" ? formatMonthYear(startOfOrgDay(anchor)) : mode === "day" ? formatLongDate(startOfOrgDay(anchor)) : `${formatLongDate(startOfOrgDay(days[0]))} — ${formatLongDate(startOfOrgDay(days[days.length - 1]))}`;
  const label = (task: Task) => titles[task.id] ?? task.publicReference;
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return <>
    <div className="page-head"><div><h1>التقويم</h1><p>المواعيد بتوقيت دمشق{localZone !== orgTimeZone ? ` · توقيت جهازك ${localZone}` : ""}</p></div></div>
    <section className="card card-flush">
      <div className="toolbar table-toolbar calendar-toolbar">
        <div className="row">
          <button className="btn btn-secondary btn-icon" onClick={() => go({ date: shift(mode, anchor, -1) })} aria-label="الفترة السابقة"><ChevronRight size={18} /></button>
          <button className="btn btn-secondary" onClick={() => go({ date: today })}>اليوم</button>
          <button className="btn btn-secondary btn-icon" onClick={() => go({ date: shift(mode, anchor, 1) })} aria-label="الفترة التالية"><ChevronLeft size={18} /></button>
          <h2 className="calendar-title" aria-live="polite">{title}</h2>
        </div>
        <span className="grow" />
        <div className="segmented" role="group" aria-label="نوع العرض">{modes.map(([key, text]) => <button key={key} aria-pressed={mode === key} onClick={() => go({ mode: key })}>{text}</button>)}</div>
      </div>
      <div className="toolbar table-toolbar">
        {directory.people && <label className="field">الموظف<select value={person} onChange={event => setPerson(event.target.value)}><option value="">الكل</option>{directory.people.map(p => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></label>}
        <label className="field">الأولوية<select value={priority} onChange={event => setPriority(event.target.value)}><option value="">الكل</option>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{priorities[value]}</option>)}</select></label>
        <label className="field">الحالة<select value={phase} onChange={event => setPhase(event.target.value)}><option value="">الكل</option>{phases.map((text, index) => <option key={index} value={index}>{text}</option>)}</select></label>
        <span className="legend"><span className="cal-chip p3">عاجلة/حرجة</span><span className="cal-chip">مهمة</span><span className="cal-chip reminder"><Bell size={12} aria-hidden="true" />تذكير</span></span>
      </div>
      {data?.truncated && <p className="alert alert-warning" role="status">الفترة تحتوي عناصر أكثر من حد العرض؛ ضيّق الفترة أو استخدم العرض الأسبوعي لرؤية كل شيء.</p>}
      {loading && !data ? <SkeletonRows rows={6} columns={7} /> : error ? <ErrorState error={error} retry={() => setAttempt(n => n + 1)} /> :
        mode === "month" ? <div className="cal-month" role="grid" aria-label={title} aria-busy={loading}>
          <div className="cal-row cal-head" role="row">{days.slice(0, 7).map(key => <span role="columnheader" key={key}>{formatWeekday(startOfOrgDay(key), "long")}</span>)}</div>
          {Array.from({ length: 6 }, (_, week) => <div className="cal-row" role="row" key={week}>{days.slice(week * 7, week * 7 + 7).map(key => { const cell = byDay.get(key)!; const outside = key.slice(0, 7) !== anchor.slice(0, 7); const more = cell.tasks.length + cell.reminders.length - 3; return <div role="gridcell" key={key} className={`cal-cell ${outside ? "outside" : ""} ${key === today ? "today" : ""}`}>
            <button className="cal-date" onClick={() => go({ mode: "day", date: key })} aria-label={`عرض يوم ${formatLongDate(startOfOrgDay(key))}`}>{Number(key.slice(8))}</button>
            {cell.tasks.slice(0, 3).map(task => <Link key={task.id} to={`/tasks/${task.id}`} className={`cal-chip p${task.priority >= 3 ? 3 : 1}`} title={`${label(task)} — ${phases[task.phase]}`}><span className="cal-time">{formatTime(task.dueAt)}</span><span className="cal-label">{label(task)}</span></Link>)}
            {cell.tasks.length < 3 && cell.reminders.slice(0, 3 - cell.tasks.length).map(row => <Link key={row.id} to={`/tasks/${row.taskId}?tab=reminders`} className="cal-chip reminder"><Bell size={12} aria-hidden="true" /><span className="cal-label">{reminderKinds[row.kind]}</span></Link>)}
            {more > 0 && <button className="cal-more" onClick={() => go({ mode: "day", date: key })}>+{more} أخرى</button>}
          </div>; })}</div>)}
        </div>
        : mode === "week" ? <div className="cal-week" aria-busy={loading}>{days.map(key => { const cell = byDay.get(key)!; return <section key={key} className={`cal-col ${key === today ? "today" : ""}`} aria-label={formatLongDate(startOfOrgDay(key))}>
            <header><button className="cal-date" onClick={() => go({ mode: "day", date: key })}>{formatWeekday(startOfOrgDay(key))} {Number(key.slice(8))}</button></header>
            {!cell.tasks.length && !cell.reminders.length ? <p className="subtle">لا مواعيد</p> : <>
              {cell.tasks.map(task => <Link key={task.id} to={`/tasks/${task.id}`} className={`cal-chip block p${task.priority >= 3 ? 3 : 1}`}><span className="cal-time">{formatTime(task.dueAt)}</span><span className="cal-label">{label(task)}</span></Link>)}
              {cell.reminders.map(row => <Link key={row.id} to={`/tasks/${row.taskId}?tab=reminders`} className="cal-chip block reminder"><Bell size={12} aria-hidden="true" /><span className="cal-time">{formatTime(row.nextAt)}</span><span className="cal-label">{reminderKinds[row.kind]} · <bdi>{row.publicReference}</bdi></span></Link>)}
            </>}
          </section>; })}</div>
        : <Agenda days={days} byDay={byDay} label={label} empty={mode === "day" ? "لا توجد استحقاقات أو تذكيرات في هذا اليوم." : "لا توجد استحقاقات أو تذكيرات في هذه الفترة."} />}
    </section>
  </>;
}

function Agenda({ days, byDay, label, empty }: { days: string[]; byDay: Map<string, { tasks: Task[]; reminders: ReminderRow[] }>; label: (task: Task) => string; empty: string }) {
  const filled = days.filter(key => { const cell = byDay.get(key)!; return cell.tasks.length || cell.reminders.length; });
  if (!filled.length) return <EmptyState title={empty} icon={<CalendarDays />} />;
  return <div className="agenda">{filled.map(key => { const cell = byDay.get(key)!; const entries = [...cell.tasks.map(task => ({ at: task.dueAt, task })), ...cell.reminders.map(row => ({ at: row.nextAt, row }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)); return <section key={key}>
    <h3>{formatLongDate(startOfOrgDay(key))}</h3>
    <ul className="record-list">{entries.map(entry => "task" in entry && entry.task ? <li key={entry.task.id}><span className="row"><time className="cal-time" dateTime={entry.at}>{formatTime(entry.at)}</time><Link to={`/tasks/${entry.task.id}`}>{label(entry.task)}</Link><bdi className="subtle">{entry.task.publicReference}</bdi></span><span className="row"><PriorityBadge priority={entry.task.priority} /><PhaseBadge phase={entry.task.phase} /></span></li>
      : "row" in entry && entry.row ? <li key={entry.row.id}><span className="row"><time className="cal-time" dateTime={entry.at}>{formatTime(entry.at)}</time><Bell size={14} aria-hidden="true" /><Link to={`/tasks/${entry.row.taskId}?tab=reminders`}>{reminderKinds[entry.row.kind]}</Link><bdi className="subtle">{entry.row.publicReference}</bdi></span>{entry.row.recurring && <span className="badge badge-outline">متكرر</span>}</li> : null)}</ul>
  </section>; })}</div>;
}
