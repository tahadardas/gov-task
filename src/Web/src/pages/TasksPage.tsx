import { useEffect, useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Columns3, LayoutGrid, List, MoreVertical, Plus, Search, X } from "lucide-react";
import { parseTaskPage, permitted, phases, priorities, taskQueryPath, taskViews, type Cursor, type Task, type TaskPage } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, EmptyState } from "../components/States";
import { CreateTaskDialog } from "../components/CreateTaskDialog";
import { useE2EE } from "../e2ee/Context";
import { useDirectory } from "../api/directory";
import { useRoute } from "../routing";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { DueLabel, PhaseBadge, PriorityBadge } from "../ui/Status";
import { formatDateTime, formatRelative, initials } from "../ui/format";
import { useTaskTitles, type TitleState } from "../tasks/titles";
import { TitleCell } from "./DashboardPage";

/** Kept for existing callers: urgency is conveyed by icon and text, independent of phase. */
export function PriorityLabel({ priority }: { priority: number }) { return <PriorityBadge priority={priority} />; }

export const allColumns = [["reference", "الرقم المرجعي"], ["title", "عنوان المهمة"], ["owner", "الموظف المسؤول"], ["members", "المشاركون"], ["priority", "الأولوية"], ["phase", "الحالة"], ["due", "الاستحقاق"], ["updated", "آخر تحديث"], ["actions", "الإجراءات"]] as const;
export type ColumnKey = typeof allColumns[number][0];
const columnsKey = "govtask.ui.tasks.columns";
const viewKey = "govtask.ui.tasks.layout";
const defaultColumns: ColumnKey[] = allColumns.map(([key]) => key);
function loadColumns(): ColumnKey[] { try { const value: unknown = JSON.parse(localStorage.getItem(columnsKey) ?? "null"); if (Array.isArray(value) && value.every(key => defaultColumns.includes(key))) return value as ColumnKey[]; } catch { /* default */ } return defaultColumns; }

type Names = (id: string | null | undefined) => string;
const fallbackName: Names = id => id ? "موظف" : "—";

function People({ task, name }: { task: Task; name: Names }) {
  const ids = (task.members ?? []).filter(id => id !== task.leadId);
  if (!task.memberCount) return <span className="subtle">لم تُسند</span>;
  return <span className="avatar-stack" title={(task.members ?? []).map(name).join("، ")}>
    {ids.slice(0, 3).map(id => <span key={id} className="avatar avatar-sm" aria-hidden="true">{initials(name(id))}</span>)}
    <span className="subtle people-count">{task.memberCount} {task.memberCount === 1 ? "مشارك" : "مشاركين"}</span>
  </span>;
}

function RowMenu({ task }: { task: Task }) {
  // A <details> menu keeps rows free of per-row decrypt buttons and works without script focus traps.
  return <details className="row-menu">
    <summary aria-label={`إجراءات المهمة ${task.publicReference}`}><MoreVertical size={18} aria-hidden="true" /></summary>
    <div className="menu" role="menu">
      <Link role="menuitem" className="menu-item" to={`/tasks/${task.id}`}>فتح التفاصيل</Link>
      <Link role="menuitem" className="menu-item" to={`/tasks/${task.id}?tab=chat`}>المحادثة</Link>
      <Link role="menuitem" className="menu-item" to={`/tasks/${task.id}?tab=reminders`}>التذكيرات</Link>
      <Link role="menuitem" className="menu-item" to={`/tasks/${task.id}?tab=obstacles`}>المعوقات</Link>
    </div>
  </details>;
}

export function TaskTable({ page, titles = {}, states = {}, columns = defaultColumns, name = fallbackName, now = Date.now() }: { page: TaskPage; titles?: Record<string, string>; states?: Record<string, TitleState>; columns?: readonly ColumnKey[]; name?: Names; now?: number }) {
  if (!page.items.length) return <p className="state" role="status">لا توجد مهمات ضمن هذا العرض.</p>;
  const show = (key: ColumnKey) => columns.includes(key);
  return <div className="table-wrap"><table className="table"><caption className="sr-only">قائمة المهمات المصرح بها</caption>
    <thead><tr>{allColumns.filter(([key]) => show(key)).map(([key, label]) => <th scope="col" key={key} className={key === "actions" ? "cell-actions" : undefined}>{key === "actions" ? <span className="sr-only">{label}</span> : label}</th>)}</tr></thead>
    <tbody>{page.items.map(task => <tr key={task.id}>
      {show("reference") && <td className="num nowrap"><bdi>{task.publicReference}</bdi></td>}
      {show("title") && <td><TitleCell task={task} title={titles[task.id]} state={states[task.id]} showReference={!show("reference")} /></td>}
      {show("owner") && <td>{task.leadId ? name(task.leadId) : <span className="subtle">—</span>}</td>}
      {show("members") && <td><People task={task} name={name} /></td>}
      {show("priority") && <td><PriorityBadge priority={task.priority} /></td>}
      {show("phase") && <td><PhaseBadge phase={task.phase} /></td>}
      {show("due") && <td className="nowrap"><span className="stack-sm"><time dateTime={task.dueAt}>{formatDateTime(task.dueAt)}</time><DueLabel dueAt={task.dueAt} phase={task.phase} now={now} /></span></td>}
      {show("updated") && <td className="subtle">{task.updatedAt ? <time dateTime={task.updatedAt}>{formatRelative(task.updatedAt, now)}</time> : "—"}</td>}
      {show("actions") && <td className="cell-actions"><RowMenu task={task} /></td>}
    </tr>)}</tbody>
  </table></div>;
}

function TaskCards({ page, titles, states, name }: { page: TaskPage; titles: Record<string, string>; states: Record<string, TitleState>; name: Names }) {
  if (!page.items.length) return <p className="state" role="status">لا توجد مهمات ضمن هذا العرض.</p>;
  return <div className="task-cards">{page.items.map(task => <article key={task.id} className="card task-card">
    <header className="row between"><PhaseBadge phase={task.phase} /><PriorityBadge priority={task.priority} /></header>
    <TitleCell task={task} title={titles[task.id]} state={states[task.id]} />
    <dl className="dl-grid compact"><div><dt>الاستحقاق</dt><dd><time dateTime={task.dueAt}>{formatDateTime(task.dueAt)}</time></dd></div><div><dt>المسؤول</dt><dd>{task.leadId ? name(task.leadId) : "—"}</dd></div></dl>
    <footer className="row between"><People task={task} name={name} /><DueLabel dueAt={task.dueAt} phase={task.phase} /></footer>
  </article>)}</div>;
}

type Sort = "due-asc" | "due-desc" | "priority-desc" | "reference";
const normalize = (text: string) => text.normalize("NFKC").replace(/[\u0640\u064b-\u065f\u0670]/g, "").toLocaleLowerCase("ar");

export function TasksPage() {
  const { api, session } = useAuth(); const { engine } = useE2EE(); const { params } = useRoute(); const navigate = useNavigate(); const directory = useDirectory();
  const view = params.get("view") ?? ""; const phase = params.get("phase") ?? ""; const priority = params.get("priority") ?? ""; const q = params.get("q") ?? "";
  const sort = (["due-asc", "due-desc", "priority-desc", "reference"].includes(params.get("sort") ?? "") ? params.get("sort") : "due-asc") as Sort;
  const creating = params.get("new") === "1";
  const [search, setSearch] = useState(q);
  const [titleFilter, setTitleFilter] = useState("");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [history, setHistory] = useState<(Cursor | null)[]>([]);
  const [page, setPage] = useState<TaskPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [columns, setColumns] = useState<ColumnKey[]>(loadColumns);
  const [layout, setLayout] = useState<"table" | "cards">(() => { try { return localStorage.getItem(viewKey) === "cards" ? "cards" : "table"; } catch { return "table"; } });
  const filterKey = `${view}|${phase}|${priority}|${q}|${sort === "due-desc" ? "desc" : "asc"}`;
  useEffect(() => { setCursor(null); setHistory([]); }, [filterKey]);
  useEffect(() => { setSearch(q); }, [q]);
  useEffect(() => { try { localStorage.setItem(columnsKey, JSON.stringify(columns)); localStorage.setItem(viewKey, layout); } catch { /* preference only */ } }, [columns, layout]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    let path: string;
    try { path = taskQueryPath({ view: view || undefined, phase, priority, q, limit: 20, order: sort === "due-desc" ? "desc" : "asc" }, cursor); } catch (reason) { setError(reason); setLoading(false); return; }
    api.request(path, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setPage(parseTaskPage(value)); }).catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, filterKey, cursor, attempt]);
  const { titles, states } = useTaskTitles(engine, session ? `${session.userId}:${session.deviceId}` : "", page?.items.map(task => task.id) ?? [], 8);
  const shown = useMemo(() => {
    if (!page) return null;
    const needle = normalize(titleFilter.trim());
    const items = page.items.filter(task => !needle || normalize(titles[task.id] ?? "").includes(needle)).slice();
    if (sort === "priority-desc") items.sort((a, b) => b.priority - a.priority || Date.parse(a.dueAt) - Date.parse(b.dueAt));
    if (sort === "reference") items.sort((a, b) => a.publicReference.localeCompare(b.publicReference, "ar", { numeric: true }));
    return { ...page, items };
  }, [page, titles, titleFilter, sort]);
  if (!session) return null;

  const setParam = (key: string, value: string) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); next.delete("new"); const text = next.toString(); navigate(text ? `/tasks?${text}` : "/tasks"); };
  const activeFilters = [view && `العرض: ${taskViews[view as keyof typeof taskViews] ?? view}`, phase && `الحالة: ${phases[Number(phase)]}`, priority && `الأولوية: ${priorities[Number(priority)]}`, q && `المرجع يحتوي: ${q}`].filter(Boolean) as string[];

  return <>
    <div className="page-head">
      <div><h1>المهمات</h1><p>{view ? taskViews[view as keyof typeof taskViews] : "كل المهمات المصرح لك بها"}</p></div>
      <div className="page-actions">{permitted(session, "task.create") && <button className="btn btn-primary" onClick={() => { const next = new URLSearchParams(params); next.set("new", "1"); navigate(`/tasks?${next}`); }}><Plus size={18} aria-hidden="true" />مهمة جديدة</button>}</div>
    </div>
    {creating && <CreateTaskDialog onClose={() => setParam("new", "")} />}
    <section className="card card-flush">
      <div className="toolbar table-toolbar">
        <form className="field search-field" role="search" onSubmit={event => { event.preventDefault(); setParam("q", search.trim()); }}>
          <label className="sr-only" htmlFor="task-ref-search">البحث بالرقم المرجعي</label>
          <Search size={16} aria-hidden="true" /><input id="task-ref-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث بالرقم المرجعي في كل المهمات" maxLength={64} />
        </form>
        <label className="field">عنوان (محلي)<input value={titleFilter} onChange={event => setTitleFilter(event.target.value)} placeholder="ضمن العناوين المفكوكة في الصفحة" maxLength={256} /></label>
        <label className="field">العرض<select value={view} onChange={event => setParam("view", event.target.value)}><option value="">الكل</option>{Object.entries(taskViews).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="field">الحالة<select value={phase} onChange={event => setParam("phase", event.target.value)}><option value="">كل الحالات</option>{phases.map((label, index) => <option value={index} key={index}>{label}</option>)}</select></label>
        <label className="field">الأولوية<select value={priority} onChange={event => setParam("priority", event.target.value)}><option value="">الكل</option>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{priorities[value]}</option>)}</select></label>
        <label className="field">الترتيب<select value={sort} onChange={event => setParam("sort", event.target.value)}><option value="due-asc">الاستحقاق الأقرب</option><option value="due-desc">الاستحقاق الأبعد</option><option value="priority-desc">الأولوية الأعلى (ضمن الصفحة)</option><option value="reference">الرقم المرجعي (ضمن الصفحة)</option></select></label>
        <span className="grow" />
        <div className="segmented" role="group" aria-label="طريقة العرض"><button aria-pressed={layout === "table"} onClick={() => setLayout("table")} aria-label="جدول"><List size={16} /></button><button aria-pressed={layout === "cards"} onClick={() => setLayout("cards")} aria-label="بطاقات"><LayoutGrid size={16} /></button></div>
        {layout === "table" && <details className="row-menu columns-menu"><summary className="btn btn-secondary btn-sm"><Columns3 size={16} aria-hidden="true" />الأعمدة</summary><div className="menu" role="group" aria-label="اختيار الأعمدة">{allColumns.filter(([key]) => key !== "title").map(([key, label]) => <label key={key} className="menu-item check"><input type="checkbox" checked={columns.includes(key)} onChange={event => setColumns(current => event.target.checked ? defaultColumns.filter(column => current.includes(column) || column === key) : current.filter(column => column !== key))} />{label}</label>)}</div></details>}
      </div>
      {activeFilters.length > 0 && <div className="chips" aria-label="المرشحات النشطة">{activeFilters.map(label => <span key={label} className="badge badge-outline">{label}</span>)}<button className="btn btn-ghost btn-sm" onClick={() => navigate("/tasks")}><X size={14} aria-hidden="true" />مسح المرشحات</button></div>}
      <p className="subtle scope-note">البحث بالرقم المرجعي والمرشحات تُطبق على الخادم عبر كل المهمات المصرح بها. عناوين المهمات مشفرة: تُفك تلقائياً على هذا الجهاز للصفحة الظاهرة، والبحث فيها محلي ضمن هذه الصفحة فقط ولا يُرسل إلى الخادم.</p>
      {loading && !page ? <SkeletonRows rows={6} columns={6} /> : error ? <ErrorState error={error} retry={() => setAttempt(n => n + 1)} /> : shown && (shown.items.length === 0 && page?.items.length ? <EmptyState title="لا توجد عناوين مطابقة ضمن هذه الصفحة"><p className="subtle">البحث بالعنوان محلي؛ جرّب الصفحة التالية أو البحث بالرقم المرجعي.</p></EmptyState> : layout === "table" ? <div aria-busy={loading}><TaskTable page={shown} titles={titles} states={states} columns={columns} name={directory.name} /></div> : <TaskCards page={shown} titles={titles} states={states} name={directory.name} />)}
      <div className="pagination">
        <button className="btn btn-secondary btn-sm" disabled={loading || history.length === 0} onClick={() => { setCursor(history[history.length - 1]); setHistory(h => h.slice(0, -1)); }}>{sort === "due-desc" ? <ArrowUpNarrowWide size={14} aria-hidden="true" /> : null}السابق</button>
        <span>الصفحة {history.length + 1}{page ? ` · ${page.items.length} مهمة` : ""}</span>
        <button className="btn btn-secondary btn-sm" disabled={loading || !page?.nextCursor} onClick={() => { if (page?.nextCursor) { setHistory(h => [...h, cursor]); setCursor(page.nextCursor); } }}>التالي{sort === "due-desc" ? <ArrowDownWideNarrow size={14} aria-hidden="true" /> : null}</button>
      </div>
    </section>
  </>;
}
