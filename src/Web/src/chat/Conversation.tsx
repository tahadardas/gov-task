import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, ArrowDown, AtSign, Check, CheckCheck, ChevronDown, ChevronUp, Clock, Copy, CornerUpLeft, EyeOff, FileText, Image as ImageIcon, Info, Lock, Mic, Paperclip, Pencil, Pin, PinOff, RotateCcw, Search, Send, Trash2, X } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useE2EE } from "../e2ee/Context";
import type { GroupView } from "../e2ee/engine";
import type { AttachmentMetadata } from "../e2ee/types";
import { useChannelUpdates } from "../e2ee/useChannelUpdates";
import { retainVerifiedSnapshot } from "../e2ee/refresh-policy";
import { errorMessage } from "../api/client";
import { useDirectory } from "../api/directory";
import { ChannelMaintenance } from "../components/ChannelMaintenance";
import { PrivateFileSave, privateSaveAvailable, type PrivateFile } from "../components/PrivateFileSave";
import { Link } from "../ui/Link";
import { useToast } from "../ui/Toast";
import { formatLongDate, formatTime, initials, startOfOrgDay } from "../ui/format";
import { attachmentKind, chatMessages, conversationState, delivery, deliveryLabels, formatBytes, layoutRows, linkify, pendingRead, pendingReceipts, readReceiptsEnabled, type ChatMessage, type ConversationState } from "./model";
import { ConfirmDialog } from "../ui/Dialog";
import { loadRead, markRead, markUnread } from "./readState";
import { VoicePlayer, VoiceRecorder, voiceSupported } from "./Voice";

const pageSize = 60;
const allowedUpload = ["image/png", "image/jpeg", "application/pdf", "audio/wav", "audio/ogg", "audio/mpeg"];
type Draft = { id: string; text: string; replyTo: string | null; at: string; file?: File; fileId?: string; error?: string; mentions?: string[] };

function DeliveryIcon({ view, message, own, conversation }: { view: GroupView; message: ChatMessage; own: string; conversation: ConversationState }) {
  const state = delivery(view, message, own, conversation);
  const label = state.state === "partial" ? `${deliveryLabels.partial} (${state.delivered}/${state.expected})` : state.state === "partialRead" ? `${deliveryLabels.partialRead} (${state.read}/${state.expected})` : deliveryLabels[state.state];
  const Icon = state.state === "pending" || state.state === "uncertain" ? Clock : state.state === "failed" ? AlertTriangle : state.state === "stored" ? Check : CheckCheck;
  return <span className={`msg-status ${state.state}`} title={label}><Icon size={14} aria-hidden="true" /><span className="sr-only">{label}</span></span>;
}

function AttachmentView({ metadata, open }: { metadata: AttachmentMetadata; open: (metadata: AttachmentMetadata, mode: "view" | "save") => Promise<string | null> }) {
  const [url, setUrl] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const kind = attachmentKind(metadata.mime);
  const load = async () => { setBusy(true); setFailed(false); try { setUrl(await open(metadata, "view")); } catch { setFailed(true); } finally { setBusy(false); } };
  if ((kind === "image" || kind === "audio") && url) return kind === "image" ? <a href={url} target="_blank" rel="noreferrer" className="msg-image" aria-label={`تكبير ${metadata.name}`}><img src={url} alt={metadata.name} /></a> : <VoicePlayer src={url} />;
  return <div className={`msg-file ${kind}`}>
    <span className="file-icon" aria-hidden="true">{kind === "image" ? <ImageIcon /> : kind === "audio" ? <Mic /> : <FileText />}</span>
    <span className="stack-sm grow"><bdi className="file-name">{kind === "audio" ? "رسالة صوتية" : metadata.name}</bdi><span className="subtle">{kind === "pdf" ? "PDF" : metadata.mime.split("/")[1]?.toUpperCase()} · {formatBytes(metadata.size)}</span></span>
    {kind === "image" || kind === "audio" ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={busy} aria-busy={busy}>{busy ? "جارٍ فك التشفير…" : kind === "audio" ? "تشغيل" : "عرض"}</button>
      : <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setBusy(true); void open(metadata, "save").catch(() => setFailed(true)).finally(() => setBusy(false)); }} disabled={busy || !privateSaveAvailable()} title={privateSaveAvailable() ? undefined : "هذا المتصفح لا يدعم الحفظ الخاص"}>حفظ خاص</button>}
    {failed && <span className="field-error" role="alert">فشل التحقق أو فك التشفير.</span>}
  </div>;
}

export function Conversation({ taskId, title, ownerId = null, onToggleInfo, infoOpen }: { taskId: string; title: string; ownerId?: string | null; onToggleInfo?: () => void; infoOpen?: boolean }) {
  const { session } = useAuth(); const { engine, loading: engineLoading } = useE2EE(); const directory = useDirectory(); const toast = useToast();
  const [view, setView] = useState<GroupView | null>(null); const [error, setError] = useState<unknown>(null); const [fetching, setFetching] = useState(false); const [attempt, setAttempt] = useState(0);
  const [drafts, setDrafts] = useState<Draft[]>([]); const [text, setText] = useState(""); const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [limit, setLimit] = useState(pageSize); const [recording, setRecording] = useState(false); const [privateFile, setPrivateFile] = useState<PrivateFile | null>(null);
  const [searching, setSearching] = useState(false); const [query, setQuery] = useState(""); const [hit, setHit] = useState(0);
  const [atBottom, setAtBottom] = useState(true); const [highlight, setHighlight] = useState<string | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null); const [deleting, setDeleting] = useState<ChatMessage | null>(null); const [mentions, setMentions] = useState<string[]>([]); const [mentionQuery, setMentionQuery] = useState<string | null>(null); const [eventError, setEventError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null); const composer = useRef<HTMLTextAreaElement>(null); const fileInput = useRef<HTMLInputElement>(null);
  const keepOffset = useRef<number | null>(null); const receipting = useRef(false);
  // The crypto runtime allows one unconfirmed write per channel, so sends and receipts are strictly serialised in order.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = <T,>(job: () => Promise<T>): Promise<T> => { const next = queue.current.then(job, job); queue.current = next.catch(() => undefined); return next; };
  const readKey = `${taskId}:CHAT`;
  const [readMark] = useState(() => session ? loadRead(session.userId)[readKey] ?? 0 : 0);
  const refresh = useCallback(() => setAttempt(n => n + 1), []);
  const updates = useChannelUpdates(taskId, "CHAT", refresh);

  useEffect(() => { setView(null); setDrafts([]); setLimit(pageSize); setReplyTo(null); setText(""); }, [taskId]);
  useEffect(() => {
    if (!engine) return; let active = true; setFetching(true); setError(null);
    // Show the verified local state immediately, then synchronise.
    engine.read(taskId, "CHAT").then(local => { if (active && local.epoch !== null) setView(current => current ?? local); }).catch(() => undefined);
    engine.sync(taskId, "CHAT").then(result => { if (active) setView(result); }).catch(reason => { if (active) { setError(reason); if (!retainVerifiedSnapshot(reason)) setView(null); } }).finally(() => { if (active) setFetching(false); });
    const online = () => { if (active) refresh(); }; window.addEventListener("online", online);
    return () => { active = false; window.removeEventListener("online", online); };
  }, [engine, taskId, attempt, refresh]);

  // Acknowledge delivery of received messages (bounded, sequential). Receipts never claim reading.
  useEffect(() => {
    if (!engine || !view || !session || view.frozen || view.blocked || view.pending || receipting.current) return;
    const due = pendingReceipts(view, session.deviceId, 10);
    // A read receipt is sent only while the conversation is actually visible at the latest message, and only if enabled on this device.
    const read = readReceiptsEnabled() && atBottom && document.visibilityState === "visible" ? pendingRead(view, session.deviceId) : null;
    if (!due.length && !read) return;
    receipting.current = true;
    void enqueue(async () => { let latest: GroupView | null = null; try { latest = await engine.sendBatch(taskId, "CHAT", [...due.map(message => ({ type: "message.receipt" as const, taskId, channel: "CHAT" as const, messageId: crypto.randomUUID(), targetMessageId: message.payload.messageId, targetSenderDevice: message.senderDevice, recipientDevice: session.deviceId, recipientUser: session.userId })), ...(read ? [{ type: "chat.read" as const, taskId, channel: "CHAT" as const, messageId: crypto.randomUUID(), targetMessageId: read.payload.messageId }] : [])]); } catch { /* retried on the next synchronisation */ } finally { receipting.current = false; if (latest) setView(latest); } });
  }, [engine, view, session, taskId, atBottom]);

  const messages = useMemo(() => view ? chatMessages(view) : [], [view]);
  const conversation = useMemo(() => view ? conversationState(view, ownerId) : { edits: new Map(), deleted: new Map(), pinned: [], readUpTo: new Map() } as ConversationState, [view, ownerId]);
  const textOf = (message: ChatMessage) => conversation.deleted.has(message.payload.messageId) ? "" : conversation.edits.get(message.payload.messageId)?.text ?? message.payload.text;
  const visible = messages.slice(-limit);
  const rows = useMemo(() => layoutRows(visible, readMark), [visible, readMark]);
  const lastSequence = messages.reduce((max, row) => Math.max(max, row.sequence ?? 0), 0);
  useEffect(() => { if (session && lastSequence && atBottom && document.visibilityState === "visible") markRead(session.userId, readKey, view?.cursor ?? lastSequence); }, [session, lastSequence, atBottom, readKey, view?.cursor]);

  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    if (keepOffset.current !== null) { el.scrollTop = el.scrollHeight - keepOffset.current; keepOffset.current = null; return; }
    if (atBottom) el.scrollTop = el.scrollHeight;
  }, [rows.length, drafts.length]);

  const matches = query.trim() ? messages.filter(row => textOf(row).toLocaleLowerCase("ar").includes(query.trim().toLocaleLowerCase("ar"))) : [];
  function jump(messageId: string) {
    const index = messages.findIndex(row => row.payload.messageId === messageId); if (index < 0) { toast("الرسالة المقتبسة غير متاحة على هذا الجهاز.", "info"); return; }
    if (messages.length - index > limit) setLimit(messages.length - index + 10);
    requestAnimationFrame(() => { document.getElementById(`msg-${messageId}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); setHighlight(messageId); setTimeout(() => setHighlight(null), 1600); });
  }
  useEffect(() => { if (matches[hit]) jump(matches[hit].payload.messageId); }, [hit, query]);

  const writable = Boolean(view && !view.frozen && !view.blocked && !view.pending && session && view.members.includes(session.deviceId));
  function deliver(draft: Draft) { return enqueue(() => deliverNow(draft)); }
  async function deliverNow(draft: Draft) {
    if (!engine) return;
    setDrafts(current => current.map(row => row.id === draft.id ? { ...row, error: undefined } : row));
    try {
      const attachment = draft.file ? await engine.attach(taskId, "CHAT", draft.fileId!, draft.file) : undefined;
      const next = await engine.send({ type: "chat.message", taskId, channel: "CHAT", messageId: draft.id, text: draft.text, replyTo: draft.replyTo, ...(attachment ? { attachment } : {}), ...(draft.mentions?.length ? { mentions: draft.mentions } : {}) });
      setView(next); setDrafts(current => current.filter(row => row.id !== draft.id));
    } catch (reason) { setDrafts(current => current.map(row => row.id === draft.id ? { ...row, error: errorMessage(reason) } : row)); throw reason; }
  }
  async function sendEvent(payload: Parameters<NonNullable<typeof engine>["send"]>[0]) {
    if (!engine) return; setEventError(null);
    try { const next = await enqueue(() => engine.send(payload)); setView(next); } catch (reason) { setEventError(errorMessage(reason)); }
  }
  function submit() {
    const body = text.trim(); if (!body || !writable) return;
    if (editing) { const target = editing; setEditing(null); setText(""); if (body !== textOf(target)) void sendEvent({ type: "chat.edit", taskId, channel: "CHAT", messageId: crypto.randomUUID(), targetMessageId: target.payload.messageId, text: body }); return; }
    const mentioned = mentions.filter(id => participants.includes(id) && body.includes(`@${directory.name(id)}`)); setMentions([]);
    // Optimistic: the bubble appears immediately as "encrypting"; the same message id is reused on retry.
    const draft: Draft = { id: crypto.randomUUID(), text: body, replyTo: replyTo?.payload.messageId ?? null, at: new Date().toISOString(), ...(mentioned.length ? { mentions: mentioned } : {}) };
    setDrafts(current => [...current, draft]); setText(""); setReplyTo(null); setAtBottom(true);
    void deliver(draft).catch(() => undefined);
    composer.current?.focus();
  }
  function attach(files: FileList | null) {
    for (const file of [...(files ?? [])].slice(0, 10)) {
      if (!allowedUpload.includes(file.type)) { toast(`نوع الملف ${file.name} غير مسموح (صور PNG/JPEG، PDF، صوت).`, "danger"); continue; }
      if (file.size > 26207981) { toast(`الملف ${file.name} يتجاوز 25 ميغابايت.`, "danger"); continue; }
      const draft: Draft = { id: crypto.randomUUID(), fileId: crypto.randomUUID(), file, text: "", replyTo: replyTo?.payload.messageId ?? null, at: new Date().toISOString() };
      setDrafts(current => [...current, draft]); void deliver(draft).catch(() => undefined);
    }
    setReplyTo(null);
  }
  async function open(metadata: AttachmentMetadata, mode: "view" | "save") {
    if (!engine) return null;
    const file = await engine.openAttachment(taskId, "CHAT", metadata);
    if (mode === "save") { setPrivateFile({ ...file, preparationId: crypto.randomUUID() }); return null; }
    const blob = new Blob([file.bytes], { type: file.mime }); new Uint8Array(file.bytes).fill(0);
    return URL.createObjectURL(blob);
  }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Escape" && (editing || mentionQuery !== null)) { setEditing(null); setMentionQuery(null); if (editing) setText(""); return; } if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } };
  const onCompose = (value: string) => { setText(value); const match = /@([^\s@]{0,20})$/.exec(value); setMentionQuery(match ? match[1] : null); };
  const pickMention = (id: string) => { setText(current => current.replace(/@([^\s@]{0,20})$/, `@${directory.name(id)} `)); setMentions(current => [...new Set([...current, id])]); setMentionQuery(null); composer.current?.focus(); };
  const byId = new Map(messages.map(row => [row.payload.messageId, row]));
  const senderName = (message: ChatMessage) => directory.name(message.senderUserId);
  const participants = [...new Set((view?.verifiedMembers ?? []).map(member => member.user_id))];
  const group = participants.length > 2;

  if (!engine) return <div className="conversation empty"><p className="state">{engineLoading ? "جارٍ تشغيل عامل التشفير…" : "عامل التشفير غير متاح على هذا الجهاز."} <Link to="/crypto">إعداد هوية التشفير</Link></p></div>;
  return <section className="conversation" aria-label={`محادثة ${title}`}>
    <header className="conv-head">
      <span className="avatar" aria-hidden="true">{initials(title)}</span>
      <div className="grow stack-sm">
        <strong className="conv-title">{title}</strong>
        <span className="subtle">{participants.length ? participants.map(id => directory.name(id)).join("، ") : "جارٍ التحقق من المشاركين…"}</span>
      </div>
      <span className={`enc-state ${view?.frozen || view?.blocked ? "warn" : ""}`} title="المحتوى مشفر طرفياً عبر MLS؛ الخادم يرى التوقيت والحجم ومعرّف القناة فقط"><Lock size={14} aria-hidden="true" />{view?.blocked ? "حزمة مرفوضة" : view?.frozen ? "العضوية قيد التحديث" : "مشفرة طرفياً"}</span>
      <span className={`dot ${updates === "connected" ? "ok" : updates === "connecting" ? "wait" : "bad"}`} title={updates === "connected" ? "متصل بالتحديثات الفورية" : updates === "connecting" ? "جارٍ الاتصال" : "غير متصل — المزامنة اليدوية متاحة"} />
      <button className="btn btn-ghost btn-icon" onClick={() => { setSearching(value => !value); setQuery(""); }} aria-pressed={searching} aria-label="البحث داخل المحادثة"><Search size={18} /></button>
      {onToggleInfo && <button className="btn btn-ghost btn-icon" onClick={onToggleInfo} aria-pressed={infoOpen} aria-label="معلومات المحادثة"><Info size={18} /></button>}
    </header>
    {searching && <div className="conv-search"><Search size={16} aria-hidden="true" /><input autoFocus value={query} onChange={event => { setQuery(event.target.value); setHit(0); }} placeholder="ابحث في الرسائل المفكوكة على هذا الجهاز" aria-label="البحث داخل المحادثة" /><span className="subtle num">{query ? `${matches.length ? hit + 1 : 0}/${matches.length}` : ""}</span><button className="btn btn-ghost btn-icon btn-sm" disabled={!matches.length} onClick={() => setHit(value => (value + 1) % matches.length)} aria-label="السابق"><ChevronUp size={16} /></button><button className="btn btn-ghost btn-icon btn-sm" disabled={!matches.length} onClick={() => setHit(value => (value - 1 + matches.length) % matches.length)} aria-label="التالي"><ChevronDown size={16} /></button><button className="btn btn-ghost btn-icon btn-sm" onClick={() => setSearching(false)} aria-label="إغلاق البحث"><X size={16} /></button></div>}
    {conversation.pinned.length > 0 && (() => { const last = byId.get(conversation.pinned[conversation.pinned.length - 1]); return last ? <button className="pinned-bar" onClick={() => jump(last.payload.messageId)}><Pin size={14} aria-hidden="true" /><span className="grow"><span className="msg-sender">الرسائل المثبتة ({conversation.pinned.length})</span> <span className="quote-text">{textOf(last) || "مرفق"}</span></span></button> : null; })()}
    {eventError && <p className="alert alert-danger conv-alert" role="alert">{eventError}</p>}
    {view && (view.blocked || view.quarantined || view.outbox.some(row => row.status !== "accepted" && !drafts.some(draft => draft.id === row.id))) && <div className="conv-alert"><ChannelMaintenance engine={engine} taskId={taskId} channel="CHAT" view={view} owner={false} onView={setView} /></div>}
    {error !== null && <p className="alert alert-warning conv-alert" role="status">{errorMessage(error)} <button className="btn btn-ghost btn-sm" onClick={refresh}>إعادة المزامنة</button></p>}
    <div className="messages" ref={scroller} onScroll={event => { const el = event.currentTarget; setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80); }} role="log" aria-live="polite" aria-relevant="additions" aria-busy={fetching && !view}>
      {!view && fetching && <p className="state">جارٍ مزامنة الرسائل المشفرة…</p>}
      {view && messages.length > limit && <button className="btn btn-secondary btn-sm load-older" onClick={() => { keepOffset.current = (scroller.current?.scrollHeight ?? 0) - (scroller.current?.scrollTop ?? 0); setLimit(value => value + pageSize); }}>عرض الرسائل الأقدم ({messages.length - limit})</button>}
      {view && !messages.length && !drafts.length && <p className="state">لا توجد رسائل بعد. ابدأ المحادثة؛ تُشفر الرسائل على هذا الجهاز قبل الإرسال.</p>}
      {rows.map(row => {
        if (row.kind === "date") return <div key={row.key} className="date-sep" role="separator"><span>{formatLongDate(startOfOrgDay(row.day))}</span></div>;
        if (row.kind === "unread") return <div key={row.key} className="unread-sep" role="separator"><span>رسائل جديدة</span></div>;
        const message = row.message; const own = message.senderDevice === session?.deviceId; const payload = message.payload; const quoted = payload.replyTo ? byId.get(payload.replyTo) : undefined;
        const removed = conversation.deleted.has(payload.messageId); const edit = conversation.edits.get(payload.messageId); const body = textOf(message); const pinned = conversation.pinned.includes(payload.messageId); const mentionsMe = !own && Boolean(session && payload.mentions?.includes(session.userId));
        const isMatch = query && matches[hit]?.payload.messageId === payload.messageId;
        return <div key={row.key} id={`msg-${payload.messageId}`} className={`msg-row ${own ? "own" : "other"} ${row.first ? "first" : ""} ${row.last ? "last" : ""} ${highlight === payload.messageId || isMatch ? "flash" : ""}`}>
          {!own && group && <span className="avatar avatar-sm msg-avatar" aria-hidden="true">{row.last ? initials(senderName(message)) : ""}</span>}
          <div className="bubble">
            {!own && group && row.first && <span className="msg-sender">{senderName(message)}</span>}
            {payload.replyTo && <button type="button" className="msg-quote" onClick={() => jump(payload.replyTo!)}><span className="msg-sender">{quoted ? senderName(quoted) : "رسالة"}</span><span className="quote-text">{quoted ? (conversation.deleted.has(quoted.payload.messageId) ? "رسالة محذوفة" : textOf(quoted) || (quoted.payload.attachment ? "مرفق" : "")) : "غير متاحة على هذا الجهاز"}</span></button>}
            {removed ? <p className="msg-text deleted" title="حُذفت من العرض لدى الأجهزة المتوافقة؛ قد تبقى نسخ سابقة على أجهزة المستلمين."><Trash2 size={14} aria-hidden="true" /> حُذفت هذه الرسالة</p> : <>
            {mentionsMe && <span className="badge badge-brand mention-badge"><AtSign aria-hidden="true" />أشار إليك</span>}
            {payload.attachment && <AttachmentView metadata={payload.attachment} open={open} />}
            {body && !(payload.attachment && /^رسالة صوتية$|^مرفق المهمة: /.test(body)) && <p className="msg-text" dir="auto">{linkify(body).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noreferrer noopener" dir="ltr">{part.text}</a> : <span key={index}>{part.text}</span>)}</p>}
            </>}
            <span className="msg-meta">{pinned && <Pin size={12} aria-label="مثبتة" />}{edit && !removed && <span className="edited" title={edit.at ? `عُدلت ${formatTime(edit.at)}` : undefined}>معدلة</span>}{message.at && <time dateTime={message.at}>{formatTime(message.at)}</time>}{own && view && <DeliveryIcon view={view} message={message} own={session!.deviceId} conversation={conversation} />}</span>
            {!removed && <span className="msg-actions">
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => { setReplyTo(message); composer.current?.focus(); }} aria-label="رد" disabled={!writable}><CornerUpLeft size={14} /></button>
              {body && <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => void navigator.clipboard?.writeText(body).then(() => toast("نُسخ النص.", "info"))} aria-label="نسخ"><Copy size={14} /></button>}
              {own && body && !payload.attachment && message.sequence !== null && <button type="button" className="btn btn-ghost btn-icon btn-sm" disabled={!writable} onClick={() => { setEditing(message); setReplyTo(null); setText(body); composer.current?.focus(); }} aria-label="تعديل"><Pencil size={14} /></button>}
              {message.sequence !== null && <button type="button" className="btn btn-ghost btn-icon btn-sm" disabled={!writable} onClick={() => void sendEvent({ type: "chat.pin", taskId, channel: "CHAT", messageId: crypto.randomUUID(), targetMessageId: payload.messageId, pinned: !pinned })} aria-label={pinned ? "إلغاء التثبيت" : "تثبيت"}>{pinned ? <PinOff size={14} /> : <Pin size={14} />}</button>}
              {(own || ownerId === session?.userId) && message.sequence !== null && <button type="button" className="btn btn-ghost btn-icon btn-sm danger-text" disabled={!writable} onClick={() => setDeleting(message)} aria-label="حذف"><Trash2 size={14} /></button>}
              {!own && message.sequence !== null && <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => { if (session) { markUnread(session.userId, readKey, message.sequence!); toast("عُلّمت المحادثة كغير مقروءة من هذه الرسالة.", "info"); } }} aria-label="تحديد كغير مقروءة"><EyeOff size={14} /></button>}
            </span>}
          </div>
        </div>;
      })}
      {drafts.map(draft => <div key={draft.id} className="msg-row own first last">
        <div className={`bubble ${draft.error ? "failed" : "sending"}`}>
          {draft.file && <div className="msg-file"><span className="file-icon" aria-hidden="true"><Paperclip /></span><bdi className="grow file-name">{draft.file.name}</bdi><span className="subtle">{formatBytes(draft.file.size)}</span></div>}
          {draft.text && <p className="msg-text" dir="auto">{draft.text}</p>}
          <span className="msg-meta"><time dateTime={draft.at}>{formatTime(draft.at)}</time>{draft.error ? <span className="msg-status failed"><AlertTriangle size={14} aria-hidden="true" />فشل الإرسال</span> : <span className="msg-status pending"><Clock size={14} aria-hidden="true" />{draft.file ? "قيد التشفير والرفع" : "قيد التشفير"}</span>}</span>
          {draft.error && <span className="row"><span className="field-error">{draft.error}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => void deliver(draft).catch(() => undefined)}><RotateCcw size={14} aria-hidden="true" />إعادة الإرسال</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrafts(current => current.filter(row => row.id !== draft.id))}>تجاهل</button></span>}
        </div>
      </div>)}
    </div>
    {!atBottom && <button className="btn btn-secondary btn-icon scroll-bottom" onClick={() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; setAtBottom(true); }} aria-label="الانتقال إلى أحدث رسالة"><ArrowDown size={18} /></button>}
    <footer className="composer">
      {editing && <div className="reply-bar editing"><Pencil size={14} aria-hidden="true" /><span className="grow"><span className="msg-sender">تعديل الرسالة</span> <span className="quote-text">يُسجل التعديل كحدث ويبقى الأصل في السجل المشفر</span></span><button className="btn btn-ghost btn-icon btn-sm" onClick={() => { setEditing(null); setText(""); }} aria-label="إلغاء التعديل"><X size={14} /></button></div>}
      {mentionQuery !== null && participants.length > 0 && <ul className="mention-picker" role="listbox" aria-label="الإشارة إلى مشارك">{participants.filter(id => id !== session?.userId && directory.name(id).includes(mentionQuery)).slice(0, 6).map(id => <li key={id}><button type="button" role="option" aria-selected="false" onClick={() => pickMention(id)}><span className="avatar avatar-sm" aria-hidden="true">{initials(directory.name(id))}</span>{directory.name(id)}</button></li>)}</ul>}
      {replyTo && <div className="reply-bar"><CornerUpLeft size={14} aria-hidden="true" /><span className="grow"><span className="msg-sender">رد على {senderName(replyTo)}</span> <span className="quote-text">{textOf(replyTo) || "مرفق"}</span></span><button className="btn btn-ghost btn-icon btn-sm" onClick={() => setReplyTo(null)} aria-label="إلغاء الرد"><X size={14} /></button></div>}
      {!writable && view && <p className="subtle composer-note">{view.frozen ? "القناة مجمدة مؤقتاً لحين تحديث العضوية؛ لا يمكن الإرسال الآن." : view.pending ? "يجري تثبيت تحديث عضوية؛ سيُتاح الإرسال بعد اكتماله." : "لا يملك هذا الجهاز صلاحية الكتابة في هذه المحادثة."}</p>}
      {recording && engine ? <VoiceRecorder engine={engine} disabled={!writable} onCancel={() => setRecording(false)} onSend={async file => { const draft: Draft = { id: crypto.randomUUID(), fileId: crypto.randomUUID(), file, text: "رسالة صوتية", replyTo: null, at: new Date().toISOString() }; setDrafts(current => [...current, draft]); await deliver(draft); }} />
        : <div className="composer-row">
          <input ref={fileInput} type="file" multiple hidden accept={allowedUpload.join(",")} onChange={event => { attach(event.target.files); event.target.value = ""; }} />
          <button className="btn btn-ghost btn-icon" onClick={() => fileInput.current?.click()} disabled={!writable} aria-label="إرفاق ملف أو صورة"><Paperclip size={20} /></button>
          <textarea ref={composer} value={text} onChange={event => onCompose(event.target.value)} onKeyDown={keyDown} rows={1} maxLength={16000} placeholder={writable ? "اكتب رسالة…" : "الإرسال غير متاح"} disabled={!writable} aria-label="نص الرسالة" dir="auto" />
          {text.trim() ? <button className="btn btn-primary btn-icon" onClick={submit} disabled={!writable} aria-label={editing ? "حفظ التعديل" : "إرسال"}>{editing ? <Check size={18} /> : <Send size={18} />}</button>
            : <button className="btn btn-ghost btn-icon" onClick={() => setRecording(true)} disabled={!writable || !voiceSupported()} aria-label={voiceSupported() ? "تسجيل رسالة صوتية" : "التسجيل الصوتي غير مدعوم في هذا المتصفح"}><Mic size={20} /></button>}
        </div>}
    </footer>
    {deleting && <ConfirmDialog title="حذف الرسالة" confirmLabel="حذف للجميع" body="ستظهر الرسالة محذوفة لدى جميع المشاركين على الأجهزة المتوافقة، ويُسجل الحذف كحدث. لا يضمن ذلك محو النسخ السابقة المخزنة على أجهزة المستلمين." onCancel={() => setDeleting(null)} onConfirm={() => { const target = deleting; setDeleting(null); void sendEvent({ type: "chat.delete", taskId, channel: "CHAT", messageId: crypto.randomUUID(), targetMessageId: target.payload.messageId }); }} />}
    {privateFile && <div className="conv-save"><PrivateFileSave key={privateFile.preparationId} file={privateFile} clear={() => setPrivateFile(null)} /></div>}
  </section>;
}

export function ConversationInfo({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { engine } = useE2EE(); const directory = useDirectory(); const [view, setView] = useState<GroupView | null>(null);
  useEffect(() => { let active = true; engine?.read(taskId, "CHAT").then(result => { if (active) setView(result); }).catch(() => undefined); return () => { active = false; }; }, [engine, taskId]);
  const messages = view ? chatMessages(view) : [];
  const media = messages.filter(row => row.payload.attachment && attachmentKind(row.payload.attachment.mime) === "image");
  const docs = messages.filter(row => row.payload.attachment && attachmentKind(row.payload.attachment.mime) !== "image" && attachmentKind(row.payload.attachment.mime) !== "audio");
  const voice = messages.filter(row => row.payload.attachment && attachmentKind(row.payload.attachment.mime) === "audio");
  const people = [...new Map((view?.verifiedMembers ?? []).map(member => [member.user_id, member])).values()];
  return <aside className="conv-info" aria-label="معلومات المحادثة">
    <header className="row between"><h3>معلومات المحادثة</h3><button className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="إغلاق"><X size={16} /></button></header>
    <Link to={`/tasks/${taskId}`} className="btn btn-secondary btn-sm">فتح المهمة المرتبطة</Link>
    <section><h4>المشاركون ({people.length})</h4><ul className="plain-list">{people.map(member => <li key={member.user_id} className="row"><span className="avatar avatar-sm" aria-hidden="true">{initials(directory.name(member.user_id))}</span><span className="grow">{directory.name(member.user_id)}</span>{member.admin && <span className="badge badge-outline">مدير</span>}</li>)}</ul><p className="subtle">الأعضاء من شهادات MLS المتحقق منها على هذا الجهاز.</p></section>
    <section><h4>الوسائط ({media.length})</h4>{!media.length ? <p className="subtle">لا توجد صور.</p> : <ul className="plain-list">{media.map(row => <li key={row.payload.messageId}><bdi>{row.payload.attachment!.name}</bdi></li>)}</ul>}</section>
    <section><h4>المستندات ({docs.length})</h4>{!docs.length ? <p className="subtle">لا توجد مستندات.</p> : <ul className="plain-list">{docs.map(row => <li key={row.payload.messageId}><FileText size={14} aria-hidden="true" /> <bdi>{row.payload.attachment!.name}</bdi> <span className="subtle">{formatBytes(row.payload.attachment!.size)}</span></li>)}</ul>}</section>
    <section><h4>الرسائل الصوتية ({voice.length})</h4></section>
    <p className="subtle">الخادم يرى توقيت الحزم وأحجامها ومعرّف القناة والأجهزة المرسلة، ولا يرى النصوص أو الملفات.</p>
  </aside>;
}
