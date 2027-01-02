import { useEffect, useState } from "react";
import { AlertOctagon, Bell, CalendarClock, CheckCircle2, ClipboardList, History, MessagesSquare, Paperclip, RefreshCw, Send, Undo2, Users, Wallet, Lock, RotateCcw, UserCheck } from "lucide-react";
import { parseTaskDetail, permitted, phases, type TaskDetail } from "../api/contracts";
import { parseMembers, type TaskMember } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { useDirectory } from "../api/directory";
import { errorMessage, isRecord } from "../api/client";
import { ErrorState, EmptyState } from "../components/States";
import { TaskReminders } from "../components/TaskReminders";
import { OwnerTransfer } from "../components/OwnerTransfer";
import { TaskMetadataEditor } from "../components/TaskMetadataEditor";
import { ObstaclesPanel } from "../components/ObstaclesPanel";
import { FinanceChannel } from "../components/FinanceChannel";
import { ChannelMaintenance } from "../components/ChannelMaintenance";
import { Conversation } from "../chat/Conversation";
import { attachmentKind, chatMessages, formatBytes } from "../chat/model";
import { useChannelView } from "../e2ee/useChannelView";
import { useE2EE } from "../e2ee/Context";
import { useRoute } from "../routing";
import { useNavigate } from "../ui/Link";
import { Skeleton, SkeletonRows } from "../ui/Skeleton";
import { DueLabel, PhaseBadge, PriorityBadge } from "../ui/Status";
import { ReasonDialog } from "../ui/ReasonDialog";
import { useToast } from "../ui/Toast";
import { formatDateTime, formatRelative, initials, localHint } from "../ui/format";
import { rememberTitle, titleFrom } from "../tasks/titles";
export { reminderRequest } from "../tasks/reminders";

type Tab = "overview" | "people" | "chat" | "files" | "finance" | "obstacles" | "reminders" | "history";
const tabDefs: { key: Tab; label: string; icon: typeof ClipboardList }[] = [
  { key: "overview", label: "نظرة عامة", icon: ClipboardList }, { key: "people", label: "المشاركون", icon: Users }, { key: "chat", label: "المحادثة", icon: MessagesSquare },
  { key: "files", label: "المرفقات", icon: Paperclip }, { key: "finance", label: "الفواتير والمصاريف", icon: Wallet }, { key: "obstacles", label: "المعوقات", icon: AlertOctagon },
  { key: "reminders", label: "التذكيرات", icon: Bell }, { key: "history", label: "سجل التنفيذ", icon: History }
];

type Decision = { phase: number; label: string; reasonRequired: boolean; tone: "primary" | "danger" };

export function availableDecisions(task: TaskDetail, members: TaskMember[], session: { userId: string; role: string; permissions?: string[] } | null): Decision[] {
  if (!session) return [];
  const owner = session.userId === task.ownerId && ["principal", "manager"].includes(session.role);
  const mayTransition = owner && (session.role === "principal" || session.permissions?.includes("task.transition") === true);
  const lead = members.some(row => row.personId === session.userId && row.lead);
  const result: Decision[] = [];
  if (task.phase === 2 && !owner && lead) result.push({ phase: 3, label: "إرسال للمراجعة", reasonRequired: false, tone: "primary" });
  if (mayTransition && task.phase === 3) { result.push({ phase: 2, label: "إعادة للتعديل", reasonRequired: true, tone: "danger" }); result.push({ phase: 4, label: "اعتماد وإغلاق المهمة", reasonRequired: false, tone: "primary" }); }
  if (mayTransition && task.phase === 4) result.push({ phase: 2, label: "إعادة فتح المهمة", reasonRequired: true, tone: "danger" });
  return result;
}

export function TaskDetailPage({ id }: { id: string }) {
  const { api, session } = useAuth(); const { params } = useRoute(); const navigate = useNavigate(); const toast = useToast(); const directory = useDirectory();
  const path = `/api/v1/tasks/${id}`;
  const task = useResource(path, parseTaskDetail); const members = useResource(`${path}/members`, parseMembers);
  const work = useChannelView(id, "WORK");
  const receipt = useMutation(); const decisionMutation = useMutation();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [decisionIds] = useState<Record<string, string>>({});
  const refresh = () => { task.refresh(); members.refresh(); work.refresh(); };
  const title = work.view ? titleFrom(work.view) : null;
  useEffect(() => { if (title) rememberTitle(id, title); }, [id, title]);
  if (!session) return null;
  const me = members.data?.find(row => row.personId === session.userId);
  const owner = task.data?.ownerId === session.userId;
  const financeVisible = owner || (me && me.moneyAccess !== "none");
  const tabs = tabDefs.filter(tab => tab.key !== "finance" || financeVisible);
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = tabs.some(item => item.key === requested) ? requested! : "overview";
  const setTab = (next: Tab) => navigate(next === "overview" ? `/tasks/${id}` : `/tasks/${id}?tab=${next}`);
  const unacked = (members.data ?? []).filter(row => !row.acknowledgedAt).length;
  const lead = members.data?.find(row => row.lead);
  const decisions = task.data && members.data ? availableDecisions(task.data, members.data, session) : [];
  const needsReceipt = task.data && [1, 2].includes(task.data.phase) && me && me.acknowledgedAt === null;

  async function decide(reason: string) {
    if (!decision || !task.data || !work.engine) return;
    await decisionMutation.run(async () => {
      const key = `${task.data!.revision}:${decision.phase}`; const messageId = decisionIds[key] ??= crypto.randomUUID();
      await work.engine!.transition(id, decision.phase, task.data!.revision, reason, messageId); delete decisionIds[key];
      toast(`تم: ${decision.label}.`); setDecision(null); refresh();
    });
  }

  if (task.loading && !task.data) return <div className="stack"><div className="card"><Skeleton width="40%" height={28} /><Skeleton width="25%" /></div><SkeletonRows rows={4} /></div>;
  if (task.error) return <ErrorState error={task.error} retry={task.refresh} />;
  if (!task.data) return null;
  const data = task.data;
  return <>
    <header className="task-header card">
      <div className="row between task-header-top">
        <div className="stack-sm grow">
          <div className="row"><bdi className="badge badge-outline num">{data.publicReference}</bdi><PhaseBadge phase={data.phase} /><PriorityBadge priority={data.priority} /><DueLabel dueAt={data.dueAt} phase={data.phase} /></div>
          <h1 className="task-title">{title ?? (work.fetching ? <Skeleton width={280} height={26} /> : <span className="muted">العنوان غير متاح على هذا الجهاز</span>)}</h1>
        </div>
        <div className="row task-actions">
          <button className="btn btn-ghost btn-icon" onClick={refresh} aria-label="تحديث البيانات" disabled={task.loading}><RefreshCw size={18} /></button>
          {needsReceipt && !receipt.success && <button className="btn btn-primary" disabled={receipt.pending} aria-busy={receipt.pending} onClick={() => void receipt.run(async () => { await api.request(`${path}/acknowledge`, { method: "POST", body: { expectedRevision: data.revision } }); toast("أُكّد استلامك للمهمة."); refresh(); })}><UserCheck size={16} aria-hidden="true" />تأكيد استلامي</button>}
          {decisions.map(item => <button key={`${item.phase}-${item.label}`} className={`btn ${item.tone === "danger" ? "btn-danger-outline" : item.phase === 4 ? "btn-primary" : "btn-secondary"}`} disabled={decisionMutation.pending || !work.engine} onClick={() => setDecision(item)}>{item.phase === 3 ? <Send size={16} aria-hidden="true" /> : item.phase === 4 ? <CheckCircle2 size={16} aria-hidden="true" /> : item.label.includes("فتح") ? <RotateCcw size={16} aria-hidden="true" /> : <Undo2 size={16} aria-hidden="true" />}{item.label}</button>)}
        </div>
      </div>
      <dl className="task-facts">
        <div><dt>المسؤول</dt><dd>{lead ? directory.name(lead.personId) : "—"}</dd></div>
        <div><dt>المالك</dt><dd>{directory.name(data.ownerId)}</dd></div>
        <div><dt>الاستحقاق</dt><dd><CalendarClock size={14} aria-hidden="true" /> <time dateTime={data.dueAt}>{formatDateTime(data.dueAt)}</time>{localHint(data.dueAt) && <span className="subtle"> · {localHint(data.dueAt)}</span>}</dd></div>
        <div><dt>الاستلام</dt><dd>{members.data ? members.data.length ? `${members.data.length - unacked}/${members.data.length} أكدوا` : "لم تُسند" : "—"}</dd></div>
      </dl>
      {needsReceipt && <p className="subtle">تأكيد الاستلام شخصي لكل موظف؛ فتح المهمة لا يعني استلامها.</p>}
      {receipt.error !== null && <p className="alert alert-danger" role="alert">{errorMessage(receipt.error)}</p>}
    </header>
    <nav className="tabs task-tabs" role="tablist" aria-label="أقسام المهمة">{tabs.map(({ key, label, icon: Icon }) => <button key={key} role="tab" className="tab" aria-selected={tab === key} aria-controls={`panel-${key}`} id={`tab-${key}`} onClick={() => setTab(key)}>
      <Icon size={16} aria-hidden="true" />{label}{key === "people" && unacked > 0 && <span className="count" aria-label={`${unacked} لم يؤكدوا`}>{unacked}</span>}
    </button>)}</nav>
    <div className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
      {tab === "overview" && <Overview task={data} work={work} owner={owner} refresh={refresh} />}
      {tab === "people" && <People task={data} members={members.data} loading={members.loading} error={members.error} retry={members.refresh} refresh={refresh} />}
      {tab === "chat" && <div className="chat-embed"><Conversation taskId={id} title={title ?? data.publicReference} ownerId={data.ownerId} /></div>}
      {tab === "files" && <Files taskId={id} />}
      {tab === "finance" && <FinanceTab task={data} financeAccess={me?.moneyAccess ?? "none"} owner={owner} />}
      {tab === "obstacles" && <section className="card">{!work.view ? work.error ? <ErrorState error={work.error} retry={work.refresh} /> : <SkeletonRows rows={3} /> : <ObstaclesPanel taskId={id} view={work.view} members={members.data ?? []} refresh={work.refresh} />}</section>}
      {tab === "reminders" && <TaskReminders key={id} task={data} members={members.data ?? []} />}
      {tab === "history" && <HistoryTab taskId={id} work={work} />}
    </div>
    {decision && <ReasonDialog title={decision.label} label={decision.reasonRequired ? "السبب (مطلوب)" : "ملاحظة (اختياري)"} required={decision.reasonRequired} confirmLabel={decision.label} tone={decision.tone} busy={decisionMutation.pending} error={decisionMutation.error ? errorMessage(decisionMutation.error) : null} onCancel={() => setDecision(null)} onSubmit={reason => void decide(reason)} />}
  </>;
}

function Overview({ task, work, owner, refresh }: { task: TaskDetail; work: ReturnType<typeof useChannelView>; owner: boolean; refresh: () => void }) {
  const details = work.view?.messages.filter(row => row.payload.type === "task.details").at(-1)?.payload;
  return <div className="detail-grid">
    <section className="card">
      <div className="card-head"><h2>الوصف</h2><span className="enc-state"><Lock size={14} aria-hidden="true" />مشفر طرفياً</span></div>
      {!work.view ? work.error ? <ErrorState error={work.error} retry={work.refresh} /> : <div className="stack-sm"><Skeleton /><Skeleton width="80%" /><Skeleton width="60%" /></div>
        : details?.type === "task.details" ? (details.description ? <p className="message-text">{details.description}</p> : <p className="subtle">لا يوجد وصف.</p>)
        : <EmptyState title="لا تتوفر تفاصيل قابلة لفك التشفير على هذا الجهاز"><p className="subtle">يتطلب ذلك عضوية تشفير في قناة العمل لهذه المهمة.</p></EmptyState>}
      {work.view && work.engine && <ChannelMaintenance engine={work.engine} taskId={task.id} channel="WORK" view={work.view} owner={owner} onView={work.setView} />}
    </section>
    <div className="stack">
      <TaskMetadataEditor task={task} refresh={refresh} />
      <OwnerTransfer task={task} refresh={refresh} />
    </div>
  </div>;
}

function People({ task, members, loading, error, retry, refresh }: { task: TaskDetail; members: TaskMember[] | null; loading: boolean; error: unknown; retry: () => void; refresh: () => void }) {
  const { session } = useAuth(); const directory = useDirectory(); const { engine } = useE2EE(); const work = { engine }; const mutation = useMutation(); const toast = useToast();
  const [selected, setSelected] = useState<string[]>([]); const [leadId, setLeadId] = useState(""); const [finance, setFinance] = useState<Record<string, string>>({});
  const owner = session?.userId === task.ownerId && ["principal", "manager"].includes(session?.role ?? "");
  const canAssign = owner && task.phase === 0 && permitted(session, "task.assign") && permitted(session, "crypto.manage");
  const financeLabels: Record<string, string> = { none: "بلا وصول مالي", read: "قراءة المالية", write: "تسجيل مصروفات", approve: "اعتماد" };
  const staff = (directory.people ?? []).filter(person => person.id !== session?.userId && (person.role === null || person.role === "employee"));
  return <div className="stack">
    <section className="card card-flush">
      <div className="card-head"><h2>المشاركون</h2>{owner && permitted(session, "crypto.manage") && task.phase >= 1 && work.engine && <button className="btn btn-secondary btn-sm" disabled={mutation.pending} aria-busy={mutation.pending} onClick={() => void mutation.run(async () => { await work.engine!.membershipFromServer(task.id); toast("تمت مصالحة عضوية التشفير مع المشاركين."); refresh(); })}>مصالحة عضوية التشفير</button>}</div>
      {loading ? <SkeletonRows rows={3} columns={3} /> : error ? <ErrorState error={error} retry={retry} /> : !members?.length ? <EmptyState title="لم تُسند المهمة بعد" icon={<Users />} /> :
        <ul className="record-list padded">{members.map(row => <li key={row.personId}>
          <span className="row"><span className="avatar avatar-sm" aria-hidden="true">{initials(directory.name(row.personId))}</span><span className="stack-sm"><span>{directory.name(row.personId)}{row.lead && <span className="badge badge-brand"> المسؤول الرئيسي</span>}</span><span className="subtle">{financeLabels[row.moneyAccess]}{row.chat ? " · المحادثة" : ""}</span></span></span>
          {row.acknowledgedAt ? <span className="badge badge-success"><CheckCircle2 aria-hidden="true" />استلم {formatRelative(row.acknowledgedAt)}</span> : <span className="badge badge-warning">بانتظار الاستلام</span>}
        </li>)}</ul>}
      <MutationStateInline error={mutation.error} />
    </section>
    {canAssign && <section className="card">
      <div className="card-head"><h2>إسناد المهمة</h2></div>
      <p className="subtle">يُثبت الإسناد المشاركين ثم تُنشر عضوية تشفير مستقلة لكل قناة. لا تُمنح صلاحية مالية ضمنياً، ويجب أن يملك كل مشارك جهازاً معتمداً.</p>
      <div className="people-picker">{staff.map(person => { const on = selected.includes(person.id); return <div key={person.id} className={`person-row ${on ? "selected" : ""}`}>
        <label className="check grow"><input type="checkbox" checked={on} onChange={event => { const next = event.target.checked ? [...selected, person.id] : selected.filter(id => id !== person.id); setSelected(next); if (!next.includes(leadId)) setLeadId(next[0] ?? ""); }} />{person.displayName}</label>
        {on && <label className="check"><input type="radio" name="assign-lead" checked={leadId === person.id} onChange={() => setLeadId(person.id)} />المسؤول الرئيسي</label>}
        {on && permitted(session, "finance.manage") && <label className="field inline">المالية<select value={finance[person.id] ?? "none"} onChange={event => setFinance({ ...finance, [person.id]: event.target.value })}><option value="none">بلا وصول</option><option value="read">قراءة</option><option value="write">تسجيل مصروفات</option></select></label>}
      </div>; })}</div>
      <div className="row"><button className="btn btn-primary" disabled={!selected.length || mutation.pending || !work.engine} aria-busy={mutation.pending} onClick={() => void mutation.run(async () => { await work.engine!.assign(task.id, task.revision, selected, finance, leadId || selected[0]); toast("أُسندت المهمة ونُشرت العضوية المشفرة."); refresh(); })}>إسناد ونشر العضوية</button></div>
    </section>}
  </div>;
}

function MutationStateInline({ error }: { error: unknown }) { return error ? <p className="alert alert-danger conv-alert" role="alert">{errorMessage(error)}</p> : null; }

function Files({ taskId }: { taskId: string }) {
  const chat = useChannelView(taskId, "CHAT"); const directory = useDirectory(); const navigate = useNavigate();
  const files = chat.view ? chatMessages(chat.view).filter(row => row.payload.attachment) : [];
  return <section className="card card-flush">
    <div className="card-head"><h2>المرفقات</h2><button className="btn btn-secondary btn-sm" onClick={() => navigate(`/tasks/${taskId}?tab=chat`)}><Paperclip size={14} aria-hidden="true" />إرفاق من المحادثة</button></div>
    {!chat.view ? chat.error ? <ErrorState error={chat.error} retry={chat.refresh} /> : <SkeletonRows rows={3} columns={3} /> : !files.length ? <EmptyState title="لا توجد مرفقات" icon={<Paperclip />}><p className="subtle">تُرسل المرفقات مشفرة عبر محادثة المهمة.</p></EmptyState> :
      <div className="table-wrap"><table className="table"><thead><tr><th scope="col">الملف</th><th scope="col">النوع</th><th scope="col">الحجم</th><th scope="col">المرسل</th><th scope="col">التاريخ</th></tr></thead>
        <tbody>{files.map(row => { const file = row.payload.attachment!; const kind = attachmentKind(file.mime); return <tr key={row.payload.messageId}><td><bdi>{kind === "audio" ? "رسالة صوتية" : file.name}</bdi></td><td>{kind === "image" ? "صورة" : kind === "audio" ? "صوت" : kind === "pdf" ? "PDF" : "مستند"}</td><td className="num">{formatBytes(file.size)}</td><td>{directory.name(row.senderUserId)}</td><td>{row.at ? formatDateTime(row.at) : "—"}</td></tr>; })}</tbody></table></div>}
    <p className="subtle scope-note">للفتح أو الحفظ الخاص، استخدم المرفق داخل المحادثة؛ يُفك التشفير ويُتحقق من سلامته على هذا الجهاز فقط.</p>
  </section>;
}

function FinanceTab({ task, financeAccess, owner }: { task: TaskDetail; financeAccess: string; owner: boolean }) {
  const finance = useChannelView(task.id, "FINANCE");
  return <section className="card">
    <div className="card-head"><h2>الفواتير والمصاريف</h2><span className="enc-state"><Lock size={14} aria-hidden="true" />قناة مالية مستقلة</span></div>
    {!finance.view ? finance.error ? <ErrorState error={finance.error} retry={finance.refresh} /> : <SkeletonRows rows={3} /> : <>
      {finance.engine && <ChannelMaintenance engine={finance.engine} taskId={task.id} channel="FINANCE" view={finance.view} owner={owner} onView={finance.setView} />}
      <FinanceChannel taskId={task.id} view={finance.view} owner={owner} financeAccess={financeAccess} refresh={finance.refresh} />
    </>}
  </section>;
}

type HistoryItem = { from: string; to: string; actorId: string; revision: number; createdAt: string; messageId?: string };
const phaseIndex = (value: string) => ["draft", "assigned", "active", "review", "closed", "cancelled"].indexOf(value);
function HistoryTab({ taskId, work }: { taskId: string; work: ReturnType<typeof useChannelView> }) {
  const history = useResource(`/api/v1/tasks/${taskId}/history`, parseHistory); const directory = useDirectory();
  return <section className="card">
    <div className="card-head"><h2>سجل التنفيذ</h2></div>
    {history.loading ? <SkeletonRows rows={4} columns={2} /> : history.error ? <ErrorState error={history.error} retry={history.refresh} /> : !history.data?.length ? <EmptyState title="لا توجد انتقالات بعد" icon={<History />} /> :
      <ol className="timeline">{history.data.map(item => { const reason = item.messageId ? work.view?.messages.find(row => row.payload.type === "task.decision" && row.payload.messageId === item.messageId)?.payload : undefined; return <li key={item.revision}>
        <span className="timeline-dot" aria-hidden="true" />
        <div className="stack-sm"><span><strong>{directory.name(item.actorId)}</strong> نقل المهمة من «{phases[phaseIndex(item.from)] ?? item.from}» إلى «{phases[phaseIndex(item.to)] ?? item.to}»</span>
          {reason?.type === "task.decision" && reason.reason && <p className="message-text quote-block">{reason.reason}</p>}
          <time className="subtle" dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time></div>
      </li>; })}</ol>}
  </section>;
}
function parseHistory(value: unknown): HistoryItem[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) throw new Error("Invalid history");
  return value.items.map(item => { if (!isRecord(item) || typeof item.from !== "string" || typeof item.to !== "string" || typeof item.actorId !== "string" || !Number.isSafeInteger(item.revision) || typeof item.createdAt !== "string") throw new Error("Invalid history item"); return { from: item.from, to: item.to, actorId: item.actorId, revision: item.revision as number, createdAt: item.createdAt, ...(typeof item.messageId === "string" ? { messageId: item.messageId } : {}) }; });
}
