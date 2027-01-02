import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, ExternalLink } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useNavigate } from "../ui/Link";
import { fetchLatestNotifications, fetchNotificationsAfter, isRead, loadReadState, saveReadState, type AppNotification, type ReadState } from "./notifications";
import { formatRelative } from "../ui/format";

const pollMs = 60_000;

export function NotificationCenter() {
  const { api, session } = useAuth(); const navigate = useNavigate();
  const userId = session?.userId ?? "";
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [read, setRead] = useState<ReadState>(() => loadReadState(userId));
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const latest = useRef(0);
  const root = useRef<HTMLDivElement>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const next = latest.current === 0 ? await fetchLatestNotifications(api, signal) : await fetchNotificationsAfter(api, latest.current, signal);
      if (signal.aborted) return;
      if (next.length) { latest.current = Math.max(latest.current, ...next.map(item => item.id)); setItems(current => [...next, ...current.filter(old => !next.some(item => item.id === old.id))].slice(0, 100)); }
      setFailed(false);
    } catch { if (!signal.aborted) setFailed(true); }
  }, [api]);

  useEffect(() => {
    latest.current = 0; setItems([]); setRead(loadReadState(userId));
    const controller = new AbortController();
    void load(controller.signal);
    // Poll only while the tab is visible; the realtime hub covers task-scoped updates.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(controller.signal); }, pollMs);
    const onVisible = () => { if (document.visibilityState === "visible") void load(controller.signal); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load, userId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const update = (state: ReadState) => { setRead(state); saveReadState(userId, state); };
  const markRead = (id: number) => { if (!isRead(read, id)) update({ ...read, ids: [...read.ids, id] }); };
  const markAll = () => update({ upTo: Math.max(read.upTo, latest.current), ids: [] });
  const unread = items.filter(item => !isRead(read, item.id)).length;
  const shown = filter === "unread" ? items.filter(item => !isRead(read, item.id)) : items;

  return <div className="popover-anchor" ref={root}>
    <button className="icon-btn" aria-label={unread ? `الإشعارات، ${unread} غير مقروءة` : "الإشعارات"} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>
      <Bell size={20} />{unread > 0 && <span className="badge-dot">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <div className="notif-panel" role="dialog" aria-label="مركز الإشعارات">
      <header>
        <strong>الإشعارات</strong>
        <div className="row">
          <div className="segmented" role="group" aria-label="تصفية الإشعارات"><button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>الكل</button><button aria-pressed={filter === "unread"} onClick={() => setFilter("unread")}>غير المقروءة</button></div>
          <button className="btn btn-ghost btn-sm" onClick={markAll} disabled={!unread}><CheckCheck size={16} />تحديد الكل كمقروء</button>
        </div>
      </header>
      {failed && <p className="alert alert-warning" role="status">تعذر تحديث الإشعارات الآن؛ ستُعاد المحاولة تلقائياً.</p>}
      {!shown.length ? <p className="state">{filter === "unread" ? "لا توجد إشعارات غير مقروءة." : "لا توجد إشعارات بعد."}</p> : <ul className="notif-list">{shown.map(item => {
        const unreadItem = !isRead(read, item.id);
        return <li key={item.id}><button className={`notif-item ${unreadItem ? "unread" : ""}`} onClick={() => { markRead(item.id); if (item.taskId) { navigate(`/tasks/${item.taskId}`); setOpen(false); } }}>
          <span className={`dot ${unreadItem ? "ok" : ""}`} aria-hidden="true" />
          <span className="grow stack-sm">
            <span>{item.message}{unreadItem && <span className="sr-only"> (غير مقروء)</span>}</span>
            <span className="subtle"><time dateTime={item.createdAt}>{formatRelative(item.createdAt)}</time>{item.taskId && <> · مرتبط بمهمة <ExternalLink size={12} aria-hidden="true" /></>}</span>
          </span>
        </button></li>;
      })}</ul>}
      <p className="subtle diagnostics">لا تتضمن الإشعارات أي محتوى حساس؛ افتح المهمة لعرض التفاصيل المشفرة على هذا الجهاز.</p>
    </div>}
  </div>;
}
