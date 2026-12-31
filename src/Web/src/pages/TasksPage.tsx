import { useEffect, useState } from "react";
import { parseTaskPage, phases, priorities, taskPath, type Cursor, type TaskPage } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";
import { CryptoBlocker, ErrorState, Loading } from "../components/States";
import { Flag } from "lucide-react";

export function PriorityLabel({ priority }: { priority: number }) {
  return priority >= 3 ? <span className="urgency-flag"><Flag size={17} aria-hidden="true" /><span>{priorities[priority]}</span><span className="sr-only">أولوية عاجلة، مستقلة عن مرحلة المهمة</span></span> : <span>{priorities[priority]}</span>;
}

export function TaskTable({ page }: { page: TaskPage }) {
  if (!page.items.length) return <p className="state" role="status">لا توجد مهمات ضمن هذا العرض.</p>;
  return <div className="task-table"><table><caption className="sr-only">البيانات الوصفية العامة للمهمات</caption><thead><tr><th scope="col">المرجع العام</th><th scope="col">الاستحقاق</th><th scope="col">المرحلة</th><th scope="col">الأولوية</th><th scope="col">المراجعة</th></tr></thead><tbody>{page.items.map(task => <tr key={task.id}><td className="task-name"><a href={`/tasks/${encodeURIComponent(task.id)}`}><bdi>{task.publicReference}</bdi></a></td><td><time dateTime={task.dueAt}>{new Intl.DateTimeFormat("ar-SY", { dateStyle: "medium", timeStyle: "short" }).format(new Date(task.dueAt))}</time></td><td><span className="badge progress">{phases[task.phase]}</span></td><td><PriorityLabel priority={task.priority} /></td><td>{task.revision}</td></tr>)}</tbody></table></div>;
}

export function CalendarEntries({ page }: { page: TaskPage }) {
  if (!page.items.length) return <p role="status">لا توجد مهمات في صفحة التقويم هذه.</p>;
  const days = new Map<string, TaskPage["items"]>();
  for (const task of page.items) {
    const day = new Date(task.dueAt).toLocaleDateString("ar-SY");
    days.set(day, [...(days.get(day) ?? []), task]);
  }
  return <div className="calendar-days">{Array.from(days, ([day, tasks]) => <section key={day}><h3>{day}</h3><ul>{tasks.map(task => <li key={task.id}><a href={`/tasks/${encodeURIComponent(task.id)}`}><bdi>{task.publicReference}</bdi></a><time dateTime={task.dueAt}>{new Date(task.dueAt).toLocaleTimeString("ar-SY", { hour: "2-digit", minute: "2-digit" })}</time><span>{phases[task.phase]}</span></li>)}</ul></section>)}</div>;
}

export function TasksPage({ calendar = false }: { calendar?: boolean }) {
  const { api } = useAuth();
  const [phase, setPhase] = useState("");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [history, setHistory] = useState<(Cursor | null)[]>([]);
  const [page, setPage] = useState<TaskPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setPage(null); setError(null);
    api.request(taskPath(phase, cursor), { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setPage(parseTaskPage(value)); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, phase, cursor, attempt]);
  function changePhase(value: string) { setPhase(value); setCursor(null); setHistory([]); setPage(null); setLoading(true); }
  return <><div className="page-head"><div><h1>{calendar ? "التقويم" : "المهمات"}</h1><p>{calendar ? "استحقاقات صفحة المهمات الحالية بتوقيت جهازك؛ اختر مهمة لإدارة تذكيراتها." : "بيانات عامة من الخدمة المصادق عليها"}</p></div></div><CryptoBlocker /><section className="priority-card"><div className="section-head"><h2>{calendar ? "جدول الاستحقاقات" : "قائمة المهمات"}</h2><label className="filter">المرحلة<select value={phase} onChange={event => changePhase(event.target.value)}><option value="">كل المراحل</option>{phases.map((label, index) => <option value={index} key={index}>{label}</option>)}</select></label></div>{loading ? <Loading /> : error ? <ErrorState error={error} retry={() => setAttempt(n => n + 1)} /> : page && (calendar ? <CalendarEntries page={page} /> : <TaskTable page={page} />)}<div className="pagination"><button className="outline" disabled={loading || history.length === 0} onClick={() => { setCursor(history[history.length - 1]); setHistory(h => h.slice(0, -1)); setPage(null); setLoading(true); }}>السابق</button><span>الصفحة {history.length + 1}</span><button className="outline" disabled={loading || !page?.nextCursor} onClick={() => { if (page?.nextCursor) { setHistory(h => [...h, cursor]); setCursor(page.nextCursor); setPage(null); setLoading(true); } }}>التالي</button></div></section></>;
}
