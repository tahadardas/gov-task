import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, MessagesSquare, Search, Wallet } from "lucide-react";
import { parseChannelQueue, type ChannelRow } from "../api/queues";
import { useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { useE2EE } from "../e2ee/Context";
import { ErrorState, EmptyState } from "../components/States";
import { Conversation, ConversationInfo } from "../chat/Conversation";
import { chatMessages, conversationState } from "../chat/model";
import { loadRead } from "../chat/readState";
import { useTaskTitles } from "../tasks/titles";
import { useRoute } from "../routing";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { formatRelative, initials } from "../ui/format";

type Filter = "all" | "unread" | "tasks" | "finance" | "archived";
const filters: [Filter, string][] = [["all", "الكل"], ["unread", "غير المقروءة"], ["tasks", "المهمات"], ["finance", "المالية"], ["archived", "المؤرشفة"]];
const archivedPhases = ["closed", "cancelled"];

/** Local, in-memory previews from already verified channel state; the server only supplies sequence numbers and times. */
function usePreviews(rows: ChannelRow[]) {
  const { engine } = useE2EE(); const [previews, setPreviews] = useState<Record<string, { text: string; cursor: number }>>({});
  const key = rows.map(row => `${row.taskId}:${row.lastSequence}`).join(",");
  useEffect(() => {
    if (!engine) return; let active = true;
    void (async () => { for (const row of rows.filter(item => item.channel === "CHAT")) { try { const view = await engine.read(row.taskId, "CHAT"); const state = conversationState(view, row.ownerId); const last = chatMessages(view).at(-1); if (active) setPreviews(current => ({ ...current, [row.taskId]: { text: last ? state.deleted.has(last.payload.messageId) ? "رسالة محذوفة" : state.edits.get(last.payload.messageId)?.text || last.payload.text || (last.payload.attachment ? (last.payload.attachment.mime.startsWith("audio/") ? "🎤 رسالة صوتية" : "📎 مرفق") : "") : "", cursor: view.cursor } })); } catch { /* not joined on this device yet */ } } })();
    return () => { active = false; };
  }, [engine, key]);
  return previews;
}

export function ChatsPage() {
  const { session } = useAuth(); const { engine } = useE2EE(); const { params } = useRoute(); const navigate = useNavigate();
  const list = useResource("/api/v1/queues/channels?limit=100", parseChannelQueue);
  const [filter, setFilter] = useState<Filter>("all"); const [query, setQuery] = useState(""); const [info, setInfo] = useState(false);
  const [read, setRead] = useState(() => session ? loadRead(session.userId) : {});
  useEffect(() => { const update = () => session && setRead(loadRead(session.userId)); window.addEventListener("govtask:chat-read", update); return () => window.removeEventListener("govtask:chat-read", update); }, [session]);
  useEffect(() => { const timer = window.setInterval(() => { if (document.visibilityState === "visible") list.refresh(); }, 45000); return () => window.clearInterval(timer); }, [list.refresh]);
  // Keep the last good list during background refreshes; otherwise the open conversation unmounts and playback/drafts reset.
  const lastRows = useRef<ChannelRow[]>([]);
  if (list.data) lastRows.current = list.data;
  const rows = lastRows.current;
  const previews = usePreviews(rows);
  const { titles } = useTaskTitles(engine, session ? `${session.userId}:${session.deviceId}` : "", rows.map(row => row.taskId), 6);
  // URLs can be copied between browsers and older builds sometimes emitted UUIDs
  // with different casing. Treat UUIDs as case-insensitive so a selected chat
  // never silently falls back to the empty state after the list refreshes.
  const selected = params.get("task")?.trim().toLowerCase() ?? null;
  // The list entry is the source of truth for the selected task. The conversation
  // view always reads its CHAT channel, while FINANCE entries navigate to the
  // finance tab. Keeping the lookup independent from the display channel avoids
  // a blank panel when the queue is refreshed during navigation.
  const selectedRow = rows.find(row => row.taskId.toLowerCase() === selected);
  const unread = (row: ChannelRow) => row.channel === "CHAT" ? Math.max(0, row.lastSequence - (read[`${row.taskId}:${row.channel}`] ?? 0)) : 0;
  const shown = useMemo(() => rows.filter(row => {
    const archived = archivedPhases.includes(row.phase);
    if (filter === "archived" ? !archived : archived) return false;
    if (filter === "unread" && !unread(row)) return false;
    if (filter === "tasks" && row.channel !== "CHAT") return false;
    if (filter === "finance" && row.channel !== "FINANCE") return false;
    const needle = query.trim().toLocaleLowerCase("ar");
    return !needle || `${row.publicReference} ${titles[row.taskId] ?? ""} ${previews[row.taskId]?.text ?? ""}`.toLocaleLowerCase("ar").includes(needle);
  }), [rows, filter, query, titles, previews, read, selected]);
  const name = (row: ChannelRow) => titles[row.taskId] ?? row.publicReference;

  return <>
    <div className="page-head compact"><div><h1>المحادثات</h1><p>محادثات المهمات والقنوات المالية المشفرة طرفياً. المحادثات الخاصة والجماعية والتعاميم غير مفعلة بانتظار اعتماد سياسة الجهة.</p></div></div>
    <div className={`chat-layout ${selectedRow ? "has-conversation" : ""} ${info && selectedRow ? "with-info" : ""}`}>
      <aside className="chat-list" aria-label="قائمة المحادثات">
        <div className="chat-list-head">
          <div className="search-box"><Search size={16} aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="بحث في المحادثات" aria-label="البحث في المحادثات" /></div>
          <div className="chip-filters" role="tablist" aria-label="تصفية المحادثات">{filters.map(([key, label]) => <button key={key} role="tab" aria-selected={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</div>
        </div>
        {list.loading && !list.data ? <SkeletonRows rows={6} columns={1} /> : list.error ? <ErrorState error={list.error} retry={list.refresh} /> : !shown.length ? <EmptyState title={filter === "archived" ? "لا توجد محادثات مؤرشفة" : "لا توجد محادثات"} icon={filter === "archived" ? <Archive /> : <MessagesSquare />}><p className="subtle">تظهر هنا محادثات المهمات التي يملك جهازك عضويتها.</p></EmptyState> :
          <ul className="conv-list">{shown.map(row => {
            const count = unread(row); const finance = row.channel === "FINANCE"; const active = row.taskId.toLowerCase() === selected && !finance;
            const body = <>
              <span className={`avatar ${finance ? "finance" : ""}`} aria-hidden="true">{finance ? <Wallet size={18} /> : initials(name(row))}</span>
              <span className="grow stack-sm conv-item-body">
                <span className="row between"><strong className="conv-item-title">{name(row)}</strong>{row.lastAt && <time className="subtle" dateTime={row.lastAt}>{formatRelative(row.lastAt)}</time>}</span>
                <span className="row between"><span className="subtle conv-preview">{finance ? "القناة المالية المستقلة" : previews[row.taskId]?.text || <bdi>{row.publicReference}</bdi>}</span>{count > 0 && <span className="unread-badge" aria-label={`${count} تحديث غير مقروء`}>{count > 99 ? "99+" : count}</span>}</span>
              </span>
            </>;
            return <li key={`${row.taskId}:${row.channel}`}>{finance
              ? <Link to={`/tasks/${row.taskId}?tab=finance`} className="conv-item">{body}</Link>
              : <button className={`conv-item ${active ? "active" : ""}`} aria-current={active ? "true" : undefined} onClick={() => navigate(`/chats?task=${row.taskId}`)}>{body}</button>}</li>;
          })}</ul>}
        <p className="subtle chat-list-note">المعاينات تُقرأ من الحالة المفكوكة على هذا الجهاز فقط. عداد غير المقروء مبني على تسلسل الحزم.</p>
      </aside>
      {selectedRow ? <Conversation key={selectedRow.taskId} taskId={selectedRow.taskId} title={name(selectedRow)} ownerId={selectedRow.ownerId} infoOpen={info} onToggleInfo={() => setInfo(value => !value)} />
        : <section className="conversation empty"><EmptyState title="اختر محادثة" icon={<MessagesSquare />}><p className="subtle">اختر محادثة مهمة من القائمة لعرض الرسائل دون الدخول إلى كل مهمة.</p></EmptyState></section>}
      {selectedRow && info && <ConversationInfo taskId={selectedRow.taskId} onClose={() => setInfo(false)} />}
      {selectedRow && <button className="btn btn-secondary chat-back" onClick={() => navigate("/chats")}>العودة إلى القائمة</button>}
    </div>
  </>;
}
