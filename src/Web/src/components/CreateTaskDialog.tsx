import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, FileUp, Plus, Trash2, UserCheck } from "lucide-react";
import { useE2EE } from "../e2ee/Context";
import { useAuth } from "../auth/AuthContext";
import { parseTaskDetail, permitted, priorities } from "../api/contracts";
import { useDirectory } from "../api/directory";
import { reminderKinds } from "../api/queues";
import { errorMessage } from "../api/client";
import { Dialog } from "../ui/Dialog";
import { Link, useNavigate } from "../ui/Link";
import { useToast } from "../ui/Toast";
import { formatDateTime, fromOrgLocal } from "../ui/format";

const steps = ["المعلومات الأساسية", "الموظفون والمشاركون", "الأولوية والموعد", "التذكيرات", "المرفقات", "مراجعة قبل الإسناد"] as const;
const maxFile = 26207981;
const blockedExtensions = /\.(exe|msi|bat|cmd|com|scr|ps1|vbs|js|jar|apk|sh|dll|app|dmg|iso)$/i;
export type ReminderDraft = { key: string; kind: string; runAt: string };
export type TaskDraft = { title: string; description: string; members: string[]; lead: string; finance: Record<string, string>; priority: number; dueAt: string; reminders: ReminderDraft[]; files: File[] };

export function validateStep(step: number, draft: TaskDraft, now = Date.now()): string | null {
  if (step === 0) { if (!draft.title.trim()) return "أدخل عنوان المهمة."; if (draft.title.length > 256) return "العنوان أطول من 256 محرفاً."; if (draft.description.length > 16000) return "الوصف أطول من المسموح."; }
  if (step === 1 && draft.members.length && !draft.members.includes(draft.lead)) return "اختر المسؤول الرئيسي من بين المشاركين.";
  if (step === 2) { const due = fromOrgLocal(draft.dueAt).getTime(); if (!Number.isFinite(due)) return "حدد موعد الاستحقاق."; if (due <= now) return "موعد الاستحقاق يجب أن يكون في المستقبل."; }
  if (step === 3) for (const reminder of draft.reminders) { const at = fromOrgLocal(reminder.runAt).getTime(); if (!Number.isFinite(at) || at <= now) return "كل تذكير يحتاج موعداً صالحاً في المستقبل."; }
  if (step === 4) for (const file of draft.files) { if (file.size > maxFile) return `الملف ${file.name} يتجاوز الحد المسموح (25 ميغابايت).`; if (blockedExtensions.test(file.name)) return `نوع الملف ${file.name} غير مسموح.`; }
  return null;
}

export function CreateTaskDialog({ onClose }: { onClose: () => void }) {
  const { engine, loading } = useE2EE(); const { session, api } = useAuth(); const { people } = useDirectory(); const navigate = useNavigate(); const toast = useToast();
  const [ready, setReady] = useState<boolean | null>(null);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<TaskDraft>({ title: "", description: "", members: [], lead: "", finance: {}, priority: 1, dueAt: "", reminders: [], files: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Stable ids survive retries so an uncertain create is reconciled instead of duplicated.
  const ids = useRef({ task: crypto.randomUUID(), reminders: new Map<string, string>(), files: new Map<File, string>() });
  const stage = useRef<{ created?: boolean; assigned?: boolean; reminders: Set<string>; files: Set<File> }>({ reminders: new Set(), files: new Set() });
  useEffect(() => {
    let active = true;
    if (!engine) { setReady(loading ? null : false); return; }
    engine.bootstrap().then(status => {
      if (active) setReady(status.enrolled && status.keyPackagesPublished >= 5);
    }).catch(() => {
      engine.status().then(status => { if (active) setReady(status.enrolled && status.keyPackagesPublished >= 5); }).catch(() => { if (active) setReady(false); });
    });
    return () => { active = false; };
  }, [engine, loading]);
  if (!session) return null;
  const canFinance = permitted(session, "finance.manage");
  const staff = (people ?? []).filter(person => person.id !== session.userId && (person.role === null || person.role === "employee" || person.role === "manager"));
  const update = (patch: Partial<TaskDraft> | ((current: TaskDraft) => Partial<TaskDraft>)) => { setDraft(current => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) })); setError(null); };
  const next = () => { const problem = validateStep(step, draft); if (problem) { setError(problem); return; } setStep(value => Math.min(value + 1, steps.length - 1)); };
  const blocked = !permitted(session, "crypto.manage") ? "نشر عضوية المهمة المشفرة يتطلب الصلاحية crypto.manage." : ready === null ? "جارٍ تهيئة هوية التشفير تلقائياً عند أول اعتماد للجهاز…" : ready === false ? "إنشاء مهمة يتطلب شهادة جهاز معتمدة وجذر ثقة متحققاً منه وخمس حزم مفاتيح منشورة." : null;

  async function save(assign: boolean) {
    for (let index = 0; index < steps.length - 1; index++) { const problem = validateStep(index, draft); if (problem) { setStep(index); setError(problem); return; } }
    if (assign && !draft.members.length) { setStep(1); setError("اختر موظفاً واحداً على الأقل لإسناد المهمة، أو احفظها كمسودة."); return; }
    if (!engine || busy) return;
    setError(null);
    const taskId = ids.current.task;
    try {
      if (!stage.current.created) { setBusy("جارٍ تشفير المهمة وحفظها…"); await engine.createTask({ id: taskId, title: draft.title.trim(), description: draft.description, priority: draft.priority, dueAt: fromOrgLocal(draft.dueAt).toISOString() }); stage.current.created = true; }
      if (assign && !stage.current.assigned) {
        setBusy("جارٍ الإسناد ونشر عضوية التشفير للمشاركين…");
        const task = parseTaskDetail(await api.request(`/api/v1/tasks/${taskId}`));
        await engine.assign(taskId, task.revision, draft.members, draft.finance, draft.lead || draft.members[0]); stage.current.assigned = true;
      }
      for (const reminder of draft.reminders) {
        if (stage.current.reminders.has(reminder.key)) continue;
        setBusy("جارٍ تسجيل التذكيرات…");
        const id = ids.current.reminders.get(reminder.key) ?? crypto.randomUUID(); ids.current.reminders.set(reminder.key, id);
        await api.request(`/api/v1/tasks/${taskId}/reminders`, { method: "POST", body: { id, runAt: fromOrgLocal(reminder.runAt).toISOString(), kind: reminder.kind } });
        stage.current.reminders.add(reminder.key);
      }
      for (const file of draft.files) {
        if (stage.current.files.has(file)) continue;
        setBusy(`جارٍ تشفير المرفق ${file.name} ورفعه…`);
        const id = ids.current.files.get(file) ?? crypto.randomUUID(); ids.current.files.set(file, id);
        const attachment = await engine.attach(taskId, "CHAT", id, file);
        await engine.send({ type: "chat.message", taskId, channel: "CHAT", messageId: id, text: `مرفق المهمة: ${file.name}`, replyTo: null, attachment });
        stage.current.files.add(file);
      }
      toast(assign ? "أُنشئت المهمة وأُسندت إلى المشاركين." : "حُفظت المهمة كمسودة مشفرة.");
      onClose(); navigate(`/tasks/${taskId}`);
    } catch (reason) {
      setError(`${errorMessage(reason)}${stage.current.created ? " حُفظ ما اكتمل؛ أعد المحاولة لإكمال الخطوات المتبقية دون تكرار المهمة." : ""}`);
    } finally { setBusy(null); }
  }

  const footer = blocked ? <button className="btn btn-secondary" onClick={onClose}>إغلاق</button> : <>
    {step > 0 && <button className="btn btn-secondary" onClick={() => setStep(value => value - 1)} disabled={Boolean(busy)}><ChevronRight size={16} aria-hidden="true" />السابق</button>}
    <span className="grow" />
    <button className="btn btn-secondary" onClick={() => void save(false)} disabled={Boolean(busy) || stage.current.assigned === true || !ready} aria-busy={busy !== null && !draft.members.length}>حفظ كمسودة</button>
    {step < steps.length - 1 ? <button className="btn btn-primary" onClick={next} disabled={Boolean(busy)}>التالي<ChevronLeft size={16} aria-hidden="true" /></button>
      : <button className="btn btn-primary" onClick={() => void save(true)} disabled={Boolean(busy) || !draft.members.length || !ready} aria-busy={busy !== null}><UserCheck size={16} aria-hidden="true" />إنشاء وإسناد</button>}
  </>;

  return <Dialog title="مهمة جديدة" onClose={onClose} size="lg" busy={Boolean(busy)} footer={footer}>
    {blocked ? <div className="alert alert-warning"><span>{blocked}{ready !== null && <> <Link to="/crypto" onNavigate={onClose}>إعداد هوية التشفير</Link></>}</span></div> : <>
      <ol className="stepper" aria-label="خطوات إنشاء المهمة">{steps.map((label, index) => <li key={label} className={index === step ? "current" : index < step ? "done" : ""} aria-current={index === step ? "step" : undefined}>
        <button type="button" onClick={() => { if (index < step) setStep(index); }} disabled={index > step || Boolean(busy)}><span className="step-no">{index < step ? <Check size={14} aria-hidden="true" /> : index + 1}</span><span>{label}</span></button>
      </li>)}</ol>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}
      {busy && <p className="alert" role="status" aria-live="polite">{busy}</p>}
      <fieldset disabled={Boolean(busy)} className="plain">
        {step === 0 && <div className="form-grid">
          <label className="field wide">عنوان المهمة<input value={draft.title} onChange={event => update({ title: event.target.value })} maxLength={256} required aria-invalid={error !== null && !draft.title.trim()} /><span className="field-hint">يُشفر العنوان على هذا الجهاز ولا يراه الخادم.</span></label>
          <label className="field wide">الوصف<textarea value={draft.description} onChange={event => update({ description: event.target.value })} maxLength={16000} rows={6} /><span className="field-hint">{draft.description.length} / 16000</span></label>
        </div>}
        {step === 1 && <div className="stack">
          <p className="muted">اختر المشاركين. يُمنح كل مشارك عضوية تشفير مستقلة، ويؤكد كل منهم استلامه بنفسه.</p>
          {!people ? <p className="subtle" role="status">جارٍ تحميل دليل الموظفين…</p> : !staff.length ? <p className="alert alert-warning">لا يوجد موظفون متاحون في الدليل.</p> :
            <div className="people-picker" role="group" aria-label="المشاركون">{staff.map(person => { const selected = draft.members.includes(person.id); return <div key={person.id} className={`person-row ${selected ? "selected" : ""}`}>
              <label className="check grow"><input type="checkbox" checked={selected} onChange={event => { const members = event.target.checked ? [...draft.members, person.id] : draft.members.filter(id => id !== person.id); update({ members, lead: members.includes(draft.lead) ? draft.lead : members[0] ?? "" }); }} />{person.displayName}</label>
              {selected && <label className="check"><input type="radio" name="lead" checked={draft.lead === person.id} onChange={() => update({ lead: person.id })} />المسؤول الرئيسي</label>}
              {selected && canFinance && <label className="field inline">المالية<select value={draft.finance[person.id] ?? "none"} onChange={event => update({ finance: { ...draft.finance, [person.id]: event.target.value } })}><option value="none">بلا وصول</option><option value="read">قراءة</option><option value="write">تسجيل مصروفات</option></select></label>}
            </div>; })}</div>}
        </div>}
        {step === 2 && <div className="form-grid">
          <fieldset className="field wide plain"><legend>الأولوية</legend><div className="segmented">{[1, 2, 3, 4].map(value => <button type="button" key={value} aria-pressed={draft.priority === value} onClick={() => update({ priority: value })}>{priorities[value]}</button>)}</div></fieldset>
          <label className="field">موعد الاستحقاق (بتوقيت دمشق المعتمد)<input type="datetime-local" value={draft.dueAt} onChange={event => update({ dueAt: event.target.value })} required /></label>
          <p className="field-hint wide">درجة السرية: تُدار المهمات ضمن قنوات WORK وCHAT وFINANCE المشفرة. قناة RESTRICTED لا تُفتح من المتصفح وفق السياسة.</p>
        </div>}
        {step === 3 && <div className="stack">
          {!draft.reminders.length && <p className="muted">لا توجد تذكيرات. يمكنك إضافة عدة تذكيرات لهذه المهمة.</p>}
          {draft.reminders.map((reminder, index) => <div className="row reminder-row" key={reminder.key}>
            <label className="field">النوع<select value={reminder.kind} onChange={event => { const kind = event.target.value; update(current => ({ reminders: current.reminders.map((row, i) => i === index ? { ...row, kind } : row) })); }}>{Object.entries(reminderKinds).filter(([kind]) => kind !== "escalation").map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
            <label className="field grow">الموعد (بتوقيت دمشق)<input type="datetime-local" value={reminder.runAt} onChange={event => { const runAt = event.target.value; update(current => ({ reminders: current.reminders.map((row, i) => i === index ? { ...row, runAt } : row) })); }} /></label>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="حذف التذكير" onClick={() => update(current => ({ reminders: current.reminders.filter((_, i) => i !== index) }))}><Trash2 size={16} /></button>
          </div>)}
          <button type="button" className="btn btn-secondary" onClick={() => update(current => ({ reminders: [...current.reminders, { key: crypto.randomUUID(), kind: "scheduled", runAt: "" }].slice(0, 10) }))} disabled={draft.reminders.length >= 10}><Plus size={16} aria-hidden="true" />إضافة تذكير</button>
        </div>}
        {step === 4 && <div className="stack">
          <label className="dropzone"><FileUp aria-hidden="true" /><span>اختر ملفات لإرفاقها (حتى 25 ميغابايت لكل ملف). تُشفر قبل الرفع.</span><input type="file" multiple onChange={event => { const files = [...(event.target.files ?? [])]; update(current => ({ files: [...current.files, ...files].slice(0, 10) })); event.target.value = ""; }} /></label>
          {draft.files.length > 0 && <ul className="record-list">{draft.files.map((file, index) => <li key={`${file.name}-${index}`}><span className="stack-sm"><bdi>{file.name}</bdi><span className="subtle">{(file.size / 1024 / 1024).toFixed(2)} ميغابايت{file.size > maxFile ? " — يتجاوز الحد" : ""}</span></span><button type="button" className="btn btn-ghost btn-icon" aria-label={`إزالة ${file.name}`} onClick={() => update(current => ({ files: current.files.filter((_, i) => i !== index) }))}><Trash2 size={16} /></button></li>)}</ul>}
          <p className="field-hint">تُرسل المرفقات في محادثة المهمة المشفرة بعد الإسناد ليتمكن المشاركون من فتحها.</p>
        </div>}
        {step === 5 && <dl className="dl-grid review">
          <div><dt>العنوان</dt><dd>{draft.title}</dd></div>
          <div><dt>الأولوية</dt><dd>{priorities[draft.priority]}</dd></div>
          <div><dt>الاستحقاق</dt><dd>{draft.dueAt ? formatDateTime(fromOrgLocal(draft.dueAt)) : "—"}</dd></div>
          <div><dt>المشاركون</dt><dd>{draft.members.length ? draft.members.map(id => staff.find(person => person.id === id)?.displayName ?? "موظف").join("، ") : "لا أحد بعد — ستُحفظ مسودة"}</dd></div>
          <div><dt>التذكيرات</dt><dd>{draft.reminders.length}</dd></div>
          <div><dt>المرفقات</dt><dd>{draft.files.length}</dd></div>
          <div className="wide"><dt>الوصف</dt><dd className="message-text">{draft.description || "—"}</dd></div>
        </dl>}
      </fieldset>
    </>}
  </Dialog>;
}
