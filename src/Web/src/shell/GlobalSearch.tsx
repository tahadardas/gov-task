import { useEffect, useRef, useState } from "react";
import { ClipboardList, Search, User as UserIcon } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { parseTaskPage, permitted, phases, taskQueryPath, type Task } from "../api/contracts";
import { parseUsers, type User } from "../api/management";
import { useNavigate } from "../ui/Link";
import { cachedTitle, searchCachedTitles } from "../tasks/titles";

const normalize = (text: string) => text.normalize("NFKC").replace(/[\u0640\u064b-\u065f\u0670]/g, "").toLocaleLowerCase("ar");

/**
 * References are searched server-side across every authorised task (public metadata only).
 * Titles are matched locally against what this device has already decrypted in memory; the
 * search text for titles never leaves the browser.
 */
export function GlobalSearch() {
  const { api, session } = useAuth(); const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [users, setUsers] = useState<User[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const canUsers = !!session && permitted(session, "users.manage");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); input.current?.focus(); setOpen(true); } };
    document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown); return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) { setTasks([]); setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true); setFailed(false);
    // Debounced so typing does not produce a request per keystroke.
    const timer = window.setTimeout(() => {
      api.request(taskQueryPath({ q: term, limit: 8 }), { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setTasks(parseTaskPage(value).items); })
        .catch(() => { if (!controller.signal.aborted) { setTasks([]); setFailed(true); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, term]);
  useEffect(() => {
    if (!open || !canUsers || users) return;
    const controller = new AbortController();
    api.request("/api/v1/auth/users", { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setUsers(parseUsers(value)); }).catch(() => { if (!controller.signal.aborted) setUsers([]); });
    return () => controller.abort();
  }, [api, open, canUsers, users]);

  const needle = normalize(term);
  const titleHits = tasks;
  const localHits = term.length >= 2 ? searchCachedTitles(title => normalize(title).includes(needle)).filter(hit => !tasks.some(task => task.id === hit.id)) : [];
  const staffHits = term.length >= 2 && users ? users.filter(user => normalize(`${user.displayName} ${user.userName}`).includes(needle)).slice(0, 5) : [];
  const results: { key: string; go: () => void }[] = [
    ...titleHits.map(task => ({ key: `t:${task.id}`, go: () => navigate(`/tasks/${task.id}`) })),
    ...localHits.map(hit => ({ key: `l:${hit.id}`, go: () => navigate(`/tasks/${hit.id}`) })),
    ...staffHits.map(user => ({ key: `u:${user.id}`, go: () => navigate(`/users?focus=${user.id}`) }))
  ];
  const choose = (index: number) => { results[index]?.go(); setOpen(false); setQuery(""); };

  return <div className="global-search" ref={root} role="search">
    <Search size={18} aria-hidden="true" />
    <input ref={input} value={query} placeholder="ابحث عن مهمة بالمرجع أو موظف…  (Ctrl+K)" aria-label="البحث العام" maxLength={64}
      role="combobox" aria-expanded={open && term.length >= 2} aria-controls="global-search-results" aria-autocomplete="list"
      onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
      onKeyDown={event => {
        if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => Math.min(index + 1, results.length - 1)); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => Math.max(index - 1, 0)); }
        else if (event.key === "Enter" && results.length) { event.preventDefault(); choose(active); }
        else if (event.key === "Escape") { setOpen(false); }
      }} />
    {open && term.length >= 2 && <div className="search-results" id="global-search-results" role="listbox" aria-label="نتائج البحث">
      <h4>المهمات</h4>
      {loading ? <p className="subtle">جارٍ البحث في المراجع…</p> : failed ? <p className="subtle">تعذر البحث الآن.</p> : !titleHits.length ? <p className="subtle">لا توجد مهمة مطابقة في المراجع المصرح بها.</p> : titleHits.map((task, index) => {
        const title = cachedTitle(task.id);
        return <button key={task.id} role="option" aria-selected={active === index} className={`menu-item ${active === index ? "is-active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>
          <ClipboardList size={16} aria-hidden="true" /><span className="grow"><bdi>{task.publicReference}</bdi>{title && <> — {title}</>}</span><span className="subtle">{phases[task.phase]}</span>
        </button>;
      })}
      {localHits.length > 0 && <><h4>عناوين مفكوكة على هذا الجهاز</h4>{localHits.map((hit, offset) => {
        const index = titleHits.length + offset;
        return <button key={hit.id} role="option" aria-selected={active === index} className={`menu-item ${active === index ? "is-active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}><ClipboardList size={16} aria-hidden="true" /><span className="grow">{hit.title}</span><span className="subtle">بحث محلي</span></button>;
      })}</>}
      {canUsers && <><h4>الموظفون</h4>{!staffHits.length ? <p className="subtle">لا يوجد موظف مطابق.</p> : staffHits.map((user, offset) => {
        const index = titleHits.length + localHits.length + offset;
        return <button key={user.id} role="option" aria-selected={active === index} className={`menu-item ${active === index ? "is-active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}><UserIcon size={16} aria-hidden="true" /><span className="grow">{user.displayName}</span><bdi className="subtle">{user.userName}</bdi></button>;
      })}</>}
      <p className="subtle diagnostics">نطاق البحث: المراجع العامة لكل المهمات المصرح لك بها على الخادم. العناوين والمحادثات والمستندات تُطابق محلياً فقط لما فُك تشفيره على هذا الجهاز، وقد لا تكون النتائج شاملة لها. للبحث داخل محادثة استخدم صفحة المحادثات.</p>
    </div>}
  </div>;
}
