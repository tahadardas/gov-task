import { useEffect, useState } from "react";
import { parseTaskPage, phases, priorities, taskPath, type Cursor, type TaskPage } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, Loading } from "../components/States";
import { CreateEncryptedTask } from "../components/CreateEncryptedTask";
import { Flag } from "lucide-react";
import { useE2EE } from "../e2ee/Context";
import { errorMessage } from "../api/client";
import { taskView, type TaskSort } from "../tasks/view";

export function PriorityLabel({ priority }: { priority: number }) {
  return priority >= 3 ? <span className="urgency-flag"><Flag size={17} aria-hidden="true" /><span>{priorities[priority]}</span><span className="sr-only">أولوية عاجلة، مستقلة عن مرحلة المهمة</span></span> : <span>{priorities[priority]}</span>;
}

export function TaskTable({ page, titles = {}, decrypt }: { page: TaskPage; titles?: Record<string, string>; decrypt?: (id: string) => void }) {
  if (!page.items.length) return <p className="state" role="status">لا توجد مهمات ضمن هذا العرض.</p>;
  return <div className="task-table"><table><caption className="sr-only">البيانات الوصفية العامة للمهمات</caption><thead><tr><th scope="col">المرجع العام والعنوان</th><th scope="col">الاستحقاق</th><th scope="col">المرحلة</th><th scope="col">الأولوية</th><th scope="col">المراجعة</th></tr></thead><tbody>{page.items.map(task => <tr key={task.id}><td className="task-name"><a href={`/tasks/${encodeURIComponent(task.id)}`}><bdi>{task.publicReference}</bdi>{titles[task.id] && <span className="decrypted-title">{titles[task.id]}</span>}</a>{decrypt && !titles[task.id] && <button className="outline" onClick={() => decrypt(task.id)}>فك عنوان هذه المهمة</button>}</td><td><time dateTime={task.dueAt}>{new Intl.DateTimeFormat("ar-SY", { dateStyle: "medium", timeStyle: "short" }).format(new Date(task.dueAt))}</time></td><td><span className="badge progress">{phases[task.phase]}</span></td><td><PriorityLabel priority={task.priority} /></td><td>{task.revision}</td></tr>)}</tbody></table></div>;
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
  const { engine } = useE2EE(); const [titles, setTitles] = useState<Record<string, string>>({}); const [titleError, setTitleError] = useState<unknown>(null); const [cryptoReady, setCryptoReady] = useState(false);
  const [phase, setPhase] = useState("");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [history, setHistory] = useState<(Cursor | null)[]>([]);
  const [page, setPage] = useState<TaskPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState(""); const [priority, setPriority] = useState(""); const [overdueOnly, setOverdueOnly] = useState(false); const [sort, setSort] = useState<TaskSort>("due-asc");
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setPage(null); setError(null);
    api.request(taskPath(phase, cursor), { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setPage(parseTaskPage(value)); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, phase, cursor, attempt]);
  function changePhase(value: string) { setPhase(value); setCursor(null); setHistory([]); setPage(null); setLoading(true); }
  useEffect(() => { setTitles({}); setTitleError(null); }, [page]);
  async function decrypt(id: string) { if (!engine) return; try { const view = await engine.sync(id, "WORK"); const payload = view.messages.filter(row => row.payload.type === "task.details").at(-1)?.payload; if (payload?.type !== "task.details") throw new Error("No details in this device's enrolled epoch"); setTitles(current => ({ ...current, [id]: payload.title })); setTitleError(null); } catch (error) { setTitleError(error); } }
  useEffect(() => { let active = true; setCryptoReady(false); if (engine && page && !calendar) void (async () => { const status = await engine.status(); if (!active || !status.enrolled) return; setCryptoReady(true); for (const task of page.items.slice(0, 5)) { if (!active) break; await decrypt(task.id); } })().catch(reason => { if (active) setTitleError(reason); }); return () => { active = false; }; }, [engine, page, calendar]);
  const filtered = page ? { ...page, items: taskView(page.items, titles, { query, priority, overdueOnly, sort }) } : null;
  return <>
    <div className="page-head"><div><h1>{calendar ? "التقويم" : "المهمات"}</h1><p>{calendar ? "استحقاقات صفحة المهمات الحالية بتوقيت جهازك؛ اختر مهمة لإدارة تذكيراتها." : "عناوين أول خمس مهمات تُفك كسولاً ضمن عضويتك؛ البقية عند الطلب."}</p></div></div>
    {!calendar && <CreateEncryptedTask />}
    <section className="priority-card">
      <div className="section-head"><h2>{calendar ? "جدول الاستحقاقات" : "قائمة المهمات"}</h2><label className="filter">المرحلة<select value={phase} onChange={event => changePhase(event.target.value)}><option value="">كل المراحل</option>{phases.map((label, index) => <option value={index} key={index}>{label}</option>)}</select></label></div>
      <div className="report-filters"><label>بحث داخل الصفحة فقط<input value={query} onChange={event => setQuery(event.target.value)} maxLength={256} placeholder="المرجع أو عنوان تم فك تشفيره" /></label><label>الأولوية<select value={priority} onChange={event => setPriority(event.target.value)}><option value="">الكل</option><option value="1">عادية</option><option value="2">عالية</option><option value="3">عاجلة</option><option value="4">حرجة</option></select></label><label>ترتيب الصفحة<select value={sort} onChange={event => setSort(event.target.value as TaskSort)}><option value="due-asc">الاستحقاق الأقدم</option><option value="due-desc">الاستحقاق الأحدث</option><option value="priority-desc">الأولوية الأعلى</option><option value="reference">المرجع</option></select></label><label className="permission-choice"><input type="checkbox" checked={overdueOnly} onChange={event => setOverdueOnly(event.target.checked)} /> متأخرة وفق وقت الجهاز، غير مغلقة</label></div>
      <p className="muted">البحث والتصفية والترتيب لهذه الصفحة المحمّلة فقط؛ لا تُرسل كلمات البحث أو العناوين الواضحة إلى الخادم. تبقى مؤشرات الصفحات الأصلية دون تغيير. {filtered && page ? `${filtered.items.length} من ${page.items.length}` : ""}</p>
      {titleError !== null && <p className="error" role="alert">{errorMessage(titleError)}</p>}
      {loading ? <Loading /> : error ? <ErrorState error={error} retry={() => setAttempt(n => n + 1)} /> : filtered && (calendar ? <CalendarEntries page={filtered} /> : <TaskTable page={filtered} titles={titles} decrypt={cryptoReady ? id => void decrypt(id) : undefined} />)}
      <div className="pagination"><button className="outline" disabled={loading || history.length === 0} onClick={() => { setCursor(history[history.length - 1]); setHistory(h => h.slice(0, -1)); setPage(null); setLoading(true); }}>السابق</button><span>الصفحة {history.length + 1}</span><button className="outline" disabled={loading || !page?.nextCursor} onClick={() => { if (page?.nextCursor) { setHistory(h => [...h, cursor]); setCursor(page.nextCursor); setPage(null); setLoading(true); } }}>التالي</button></div>
    </section>
  </>;
}
