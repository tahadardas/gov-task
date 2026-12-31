import { useEffect, useRef, useState, type FormEvent } from "react";
import { useE2EE } from "../e2ee/Context";
import type { Channel, Message } from "../e2ee/types";
import type { GroupView } from "../e2ee/engine";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
import { ErrorState, Loading } from "./States";
import { FinanceChannel } from "./FinanceChannel";
import { useChannelUpdates } from "../e2ee/useChannelUpdates";
import { PrivateFileSave, privateSaveAvailable, type PrivateFile } from "./PrivateFileSave";
import { useAuth } from "../auth/AuthContext";
import { permitted } from "../api/contracts";
import { retainVerifiedSnapshot } from "../e2ee/refresh-policy";
import type { TaskMember } from "../api/management";
import { ObstaclesPanel } from "./ObstaclesPanel";
import { VoiceMessage } from "./VoiceMessage";
export function EncryptedChannel({ taskId, owner, financeAccess, members }: { taskId: string; owner: boolean; financeAccess: string; members: TaskMember[] }) {
  const { session } = useAuth();
  const { engine, loading, error } = useE2EE(); const [channel, setChannel] = useState<Channel>("WORK"); const [view, setView] = useState<GroupView | null>(null); const [fetchError, setFetchError] = useState<unknown>(null); const [fetching, setFetching] = useState(false); const [attempt, setAttempt] = useState(0); const mutation = useMutation(); const messageId = useRef<string | null>(null); const fileId = useRef<string | null>(null);
  const [privateFile, setPrivateFile] = useState<PrivateFile | null>(null);
  const currentContext = useRef("");
  const refresh = () => setAttempt(n => n + 1);
  const updates = useChannelUpdates(taskId, channel, refresh);
  useEffect(() => {
    let active = true; const context = `${taskId}:${channel}`; if (currentContext.current !== context) { currentContext.current = context; setView(null); } setFetchError(null); if (!engine) return;
    setFetching(true); engine.sync(taskId, channel).then(result => { if (active) setView(result); }).catch(reason => { if (active) { setFetchError(reason); if (!retainVerifiedSnapshot(reason)) setView(null); } }).finally(() => { if (active) setFetching(false); });
    const reconnect = () => { if (active) refresh(); }; window.addEventListener("online", reconnect);
    return () => { active = false; window.removeEventListener("online", reconnect); };
  }, [engine, taskId, channel, attempt]);
  async function send(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); if (!messageId.current) messageId.current = crypto.randomUUID(); await mutation.run(async () => { const file = data.get("file"); const attachment = file instanceof File && file.size ? await engine!.attach(taskId, "CHAT", fileId.current ??= crypto.randomUUID(), file) : undefined; setView(await engine!.send({ type: "chat.message", taskId, channel: "CHAT", messageId: messageId.current!, text: String(data.get("text")), replyTo: String(data.get("replyTo") || "") || null, ...(attachment ? { attachment } : {}) })); form.reset(); messageId.current = null; fileId.current = null; }); }
  async function download(message: Message) { const payload = message.payload; if (payload.type !== "chat.message" || !payload.attachment || !engine || !privateSaveAvailable() || privateFile) return; await mutation.run(async () => { setPrivateFile({ ...await engine.openAttachment(taskId, "CHAT", payload.attachment!), preparationId: crypto.randomUUID() }); }); }
  const details = view?.messages.filter(row => row.payload.type === "task.details").at(-1)?.payload;
  return <section className="priority-card form-card"><div className="section-head"><h2>قنوات المهمة المشفّرة</h2><button className="outline" disabled={fetching} onClick={refresh}>مزامنة</button></div><div className="actions" role="tablist" aria-label="قنوات التشفير">{(["WORK", "CHAT", "FINANCE"] as const).map(kind => <button key={kind} className="outline" role="tab" aria-selected={channel === kind} onClick={() => setChannel(kind)}>{kind}</button>)}</div>
    <p className="muted" role="status">{updates === "connected" ? "اتصال التحديثات الفوري مصادق عليه؛ تُجلب الرسائل من الحزم الدائمة." : updates === "connecting" ? "جارٍ الاتصال بالتحديثات…" : "التحديثات الفورية غير متصلة؛ المزامنة اليدوية متاحة."}</p>
    {fetching && view && <p role="status">جارٍ تحديث الحزم؛ العرض أدناه آخر حالة متحققة، ولا تُفقد مسودة الإرسال أو مُعرّف المصالحة.</p>}{Boolean(fetchError) && view && <ErrorState error={fetchError} retry={refresh} />}
    {loading || fetching && !view ? <Loading /> : error || !engine ? <p role="alert">عامل التشفير غير متاح. <a href="/crypto">إعداد الهوية</a></p> : fetchError && !view ? <ErrorState error={fetchError} retry={refresh} /> : view && <>
      <p className="muted">حقبة MLS: {view.epoch} · مؤشر الرسائل: {view.cursor} · {view.frozen ? "القناة مجمدة لحين تحديث العضوية" : "عضوية متحقق منها"}</p>
      {owner && permitted(session, "crypto.manage") && ["principal", "manager"].includes(session?.role ?? "") && view.members.includes(session!.deviceId) && <><p className="muted">بعد أن يعتمد المصدر الرئيسي شهادة جديدة، انشرها كتحديث ذاتي خالص لهذه القناة. لا تُضاف عضوية أو صلاحية كتابة، ولا يُدّعى التجديد قبل قبول الالتزام.</p><button className="outline" disabled={mutation.pending || Boolean(view.blocked)} onClick={() => void mutation.run(async () => { setView(await engine.renewCredential(taskId, channel)); })}>نشر الشهادة المعتمدة في ورقة الجهاز الحالية</button></>}
      {view.blocked && <div className="error" role="alert"><p>الحزمة {view.blocked.sequence} فشلت في تحقق المصدر/المحتوى أو تحمل التزام عضوية متنكر كرسالة. لم تُطبّق حالة Rust الناتجة ولم تتغير الحقبة أو المؤشر. تُقبل التزامات العضوية من مسار الالتزامات المعتمد فقط.</p><button className="outline" disabled={mutation.pending} onClick={() => { if (window.confirm("حجر محلي صريح: يبقى السجل المشفر محفوظاً، ويُتجاوز هذا المؤشر دون تطبيق أي حالة MLS أو تجميد الخادم. هل تؤكد؟")) void mutation.run(async () => { setView(await engine.quarantine(taskId, channel, view.blocked!.sequence)); }); }}>حجر الحزمة محلياً ومتابعة المزامنة</button></div>}
      {Boolean(view.quarantined) && <p>حُجرت {view.quarantined} حزم محلياً؛ لا تُعامل كمحتوى مقروء ولا تُحذف من الخادم.</p>}
      {channel === "WORK" && (details?.type === "task.details" ? <article><h3>{details.title}</h3><p className="message-text">{details.description}</p></article> : <p>لا توجد تفاصيل قابلة لفك التشفير في حقبتك بعد. لا يُفترض أن مديراً غير عضو يستطيع قراءتها.</p>)}
      {channel === "WORK" && <ObstaclesPanel taskId={taskId} view={view} members={members} refresh={refresh} />}
      {channel === "CHAT" && <><ul className="record-list">{view.messages.filter(row => row.payload.type === "chat.message").map(message => { const payload = message.payload; return payload.type === "chat.message" && <li key={payload.messageId}><div><code className="identifier">{message.senderDevice}</code>{payload.replyTo && <small>رد على: {payload.replyTo}</small>}<p className="message-text">{payload.text}</p><span>{message.status}</span>{payload.attachment && (privateSaveAvailable() ? <button className="outline" disabled={mutation.pending} onClick={() => void download(message)}>فك التشفير والتحقق للحفظ الخاص: {payload.attachment.name}</button> : <p>هذا المتصفح لا يدعم الحفظ الخاص؛ لن ينزل المرفق تلقائياً إلى مجلد عام.</p>)}</div></li>; })}</ul>{!view.frozen && <form onSubmit={send}><fieldset className="form-grid" disabled={mutation.pending || Boolean(view.pending) || Boolean(view.blocked)}><label className="wide">رسالة مشفرة<textarea name="text" maxLength={4000} rows={3} /></label><label>رد على رسالة<select name="replyTo"><option value="">رسالة مستقلة</option>{view.messages.filter(row => row.payload.type === "chat.message").map(row => <option key={row.payload.messageId} value={row.payload.messageId}>{row.payload.type === "chat.message" ? row.payload.text.slice(0, 40) : row.payload.messageId}</option>)}</select></label><label>مرفق TMA2 (PNG/JPG/PDF/WAV/OGG/MP3)<input name="file" type="file" accept="image/png,image/jpeg,application/pdf,audio/wav,audio/ogg,audio/mpeg" /></label><button className="primary">تشفير وإرسال</button></fieldset></form>}</>}
      {channel === "FINANCE" && <FinanceChannel taskId={taskId} view={view} owner={owner} financeAccess={financeAccess} refresh={refresh} />}
      {channel === "CHAT" && !view.frozen && !view.blocked && !view.pending && <VoiceMessage engine={engine} taskId={taskId} refresh={refresh} />}
      {view.outbox.length > 0 && <ul className="record-list">{view.outbox.map(row => <li key={row.id}><span>{row.kind} · {row.status}</span>{row.status !== "rejected" && <button className="outline" disabled={mutation.pending} onClick={() => void mutation.run(async () => { await engine.flush(row); refresh(); })}>مصالحة وإعادة نفس الحزمة</button>}</li>)}</ul>}
    </>}{privateFile && <PrivateFileSave key={privateFile.preparationId} file={privateFile} clear={() => setPrivateFile(null)} />}<MutationState {...mutation} />
  </section>;
}
