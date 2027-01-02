import { useRef, useState } from "react";
import { Bell, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { ApiError, isRecord } from "../api/client";
import type { TaskDetail } from "../api/contracts";
import { validUuid, type TaskMember } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { useDirectory } from "../api/directory";
import { reminderKinds } from "../api/queues";
import { ConfirmDialog, Dialog } from "../ui/Dialog";
import { SkeletonRows } from "../ui/Skeleton";
import { useToast } from "../ui/Toast";
import { formatDateTime, fromOrgLocal, toOrgLocal } from "../ui/format";
import { ErrorState, EmptyState } from "./States";

export type ReminderItem = { id: string; kind: string; runAt: string; completed: boolean; cancelled: boolean; recipientId: string | null; repeatEverySeconds: number | null; repeatCount: number; occurrencesProcessed: number };
export function parseReminderItems(value: unknown): ReminderItem[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) throw new ApiError(502, "استجابة التذكيرات غير صالحة.");
  return value.items.map(item => {
    if (!isRecord(item) || !validUuid(item.id) || typeof item.kind !== "string" || typeof item.runAt !== "string" || !Number.isFinite(Date.parse(item.runAt)) || typeof item.completed !== "boolean" || typeof item.cancelled !== "boolean") throw new ApiError(502, "استجابة التذكيرات غير صالحة.");
    return { id: item.id, kind: item.kind, runAt: item.runAt, completed: item.completed, cancelled: item.cancelled, recipientId: validUuid(item.recipientId) ? item.recipientId : null, repeatEverySeconds: typeof item.repeatEverySeconds === "number" ? item.repeatEverySeconds : null, repeatCount: typeof item.repeatCount === "number" ? item.repeatCount : 1, occurrencesProcessed: typeof item.occurrencesProcessed === "number" ? item.occurrencesProcessed : 0 };
  });
}
export const nextRun = (item: ReminderItem) => new Date(Date.parse(item.runAt) + (item.repeatEverySeconds ?? 0) * 1000 * item.occurrencesProcessed).toISOString();

const repeats: [string, string, number | null][] = [["none", "بلا تكرار", null], ["hourly", "كل ساعة", 3600], ["daily", "يومياً", 86400], ["weekly", "أسبوعياً", 604800]];
export type ReminderForm = { kind: string; mode: "at" | "before"; at: string; beforeHours: number; recipientId: string; repeat: string; count: number };

/** Builds the API request; times are entered in the organisation zone and stored as UTC. */
export function buildReminder(form: ReminderForm, task: Pick<TaskDetail, "dueAt">, id: string, now = Date.now()) {
  const runAt = form.mode === "before" ? new Date(Date.parse(task.dueAt) - form.beforeHours * 3600 * 1000) : fromOrgLocal(form.at);
  if (!Number.isFinite(runAt.getTime()) || runAt.getTime() <= now) throw new ApiError(400, form.mode === "before" ? "الموعد المحسوب قبل الاستحقاق أصبح في الماضي؛ اختر مدة أقصر." : "اختر موعداً صالحاً في المستقبل.");
  const interval = repeats.find(([key]) => key === form.repeat)?.[2] ?? null;
  if (interval !== null && (!Number.isSafeInteger(form.count) || form.count < 2 || form.count > 1000)) throw new ApiError(400, "عدد مرات التكرار بين 2 و1000.");
  if (form.recipientId && !validUuid(form.recipientId)) throw new ApiError(400, "المستلم غير صالح.");
  return { id, runAt: runAt.toISOString(), kind: form.mode === "before" ? "due" : form.kind, ...(form.recipientId ? { recipientId: form.recipientId } : {}), ...(interval !== null ? { repeatEverySeconds: interval, repeatCount: form.count } : {}) };
}

function ReminderEditor({ task, members, initial, busy, error, onSave, onClose }: { task: TaskDetail; members: TaskMember[]; initial?: ReminderItem; busy: boolean; error: unknown; onSave: (form: ReminderForm) => void; onClose: () => void }) {
  const { session } = useAuth(); const { name } = useDirectory();
  const [form, setForm] = useState<ReminderForm>({ kind: initial?.kind === "due" ? "scheduled" : initial?.kind ?? "scheduled", mode: "at", at: initial ? toOrgLocal(nextRun(initial)) : "", beforeHours: 24, recipientId: initial?.recipientId && initial.recipientId !== session?.userId ? initial.recipientId : "", repeat: repeats.find(([, , seconds]) => seconds === initial?.repeatEverySeconds)?.[0] ?? "none", count: initial?.repeatCount && initial.repeatCount > 1 ? initial.repeatCount : 3 });
  const owner = task.ownerId === session?.userId;
  const set = (patch: Partial<ReminderForm>) => setForm(current => ({ ...current, ...patch }));
  return <Dialog title={initial ? "تعديل التذكير" : "تذكير جديد"} onClose={onClose} busy={busy} footer={<><button className="btn btn-secondary" onClick={onClose} disabled={busy}>تراجع</button><button className="btn btn-primary" onClick={() => onSave(form)} disabled={busy} aria-busy={busy}>{initial ? "حفظ التعديل" : "إضافة التذكير"}</button></>}>
    <div className="form-grid">
      <fieldset className="field wide plain"><legend>التوقيت</legend><div className="segmented"><button type="button" aria-pressed={form.mode === "at"} onClick={() => set({ mode: "at" })}>وقت محدد</button><button type="button" aria-pressed={form.mode === "before"} onClick={() => set({ mode: "before" })}>قبل موعد الاستحقاق</button></div></fieldset>
      {form.mode === "at" ? <label className="field">الموعد (بتوقيت دمشق)<input type="datetime-local" value={form.at} onChange={event => set({ at: event.target.value })} /></label>
        : <label className="field">قبل الاستحقاق بـ (ساعات)<input type="number" min={1} max={720} value={form.beforeHours} onChange={event => set({ beforeHours: Number(event.target.value) })} /><span className="field-hint">الاستحقاق: {formatDateTime(task.dueAt)}</span></label>}
      {form.mode === "at" && <label className="field">نوع التذكير<select value={form.kind} onChange={event => set({ kind: event.target.value })}>{Object.entries(reminderKinds).filter(([kind]) => kind !== "due" && kind !== "escalation").map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>}
      {owner && <label className="field">المستلم<select value={form.recipientId} onChange={event => set({ recipientId: event.target.value })}><option value="">أنا</option>{members.map(row => <option key={row.personId} value={row.personId}>{name(row.personId)}</option>)}</select></label>}
      <label className="field">التكرار<select value={form.repeat} onChange={event => set({ repeat: event.target.value })}>{repeats.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {form.repeat !== "none" && <label className="field">عدد المرات<input type="number" min={2} max={1000} value={form.count} onChange={event => set({ count: Number(event.target.value) })} /></label>}
    </div>
    {initial && <p className="field-hint">التعديل يسجل تذكيراً جديداً ثم يلغي السابق؛ يبقى السجل التاريخي محفوظاً.</p>}
    {error !== null && error !== undefined && <p className="alert alert-danger" role="alert">{error instanceof Error ? error.message : "تعذر حفظ التذكير."}</p>}
  </Dialog>;
}

export function TaskReminders({ task, members }: { task: TaskDetail; members: TaskMember[] }) {
  const { api, session } = useAuth(); const { name } = useDirectory(); const toast = useToast();
  const path = `/api/v1/tasks/${task.id}/reminders`; const reminders = useResource(path, parseReminderItems); const mutation = useMutation();
  const [editing, setEditing] = useState<ReminderItem | "new" | null>(null); const [cancelling, setCancelling] = useState<ReminderItem | null>(null);
  // A stable id per editor session makes a retried uncertain create idempotent.
  const requestId = useRef<string | null>(null);
  const active = (reminders.data ?? []).filter(item => !item.cancelled && !item.completed);
  const past = (reminders.data ?? []).filter(item => item.cancelled || item.completed);
  async function save(form: ReminderForm) {
    const previous = editing !== "new" ? editing : null;
    const ok = await mutation.run(async () => {
      requestId.current ??= crypto.randomUUID();
      await api.request(path, { method: "POST", body: buildReminder(form, task, requestId.current) });
      requestId.current = null;
      if (previous) await api.request(`${path}/${previous.id}`, { method: "DELETE" });
      reminders.refresh();
    });
    if (ok) { toast(previous ? "عُدّل التذكير." : "أُضيف التذكير."); setEditing(null); }
  }
  const row = (item: ReminderItem, open: boolean) => <li key={item.id}>
    <span className="row"><span className={`stat-icon ${open ? "warning" : "info"}`} aria-hidden="true"><Bell size={16} /></span><span className="stack-sm"><strong>{reminderKinds[item.kind] ?? item.kind}</strong><span className="subtle"><time dateTime={nextRun(item)}>{formatDateTime(nextRun(item))}</time>{item.repeatEverySeconds ? <> · <Repeat size={12} aria-hidden="true" /> {item.occurrencesProcessed}/{item.repeatCount}</> : null} · {name(item.recipientId ?? session?.userId)}</span></span></span>
    {open ? <span className="row"><button className="btn btn-ghost btn-sm" onClick={() => { requestId.current = null; setEditing(item); }}><Pencil size={14} aria-hidden="true" />تعديل</button><button className="btn btn-ghost btn-sm danger-text" onClick={() => setCancelling(item)}><Trash2 size={14} aria-hidden="true" />إلغاء</button></span> : <span className={`badge ${item.cancelled ? "badge-outline" : "badge-success"}`}>{item.cancelled ? "ملغى" : "مكتمل"}</span>}
  </li>;
  return <section className="card">
    <div className="card-head"><h2>التذكيرات</h2><button className="btn btn-primary btn-sm" onClick={() => { requestId.current = null; setEditing("new"); }} disabled={[4, 5].includes(task.phase)}><Plus size={16} aria-hidden="true" />إضافة تذكير</button></div>
    <p className="subtle">تُحفظ التذكيرات في جدولة دائمة لدى الخادم بتوقيت UTC وتُعرض بتوقيت دمشق، ولا تتكرر بعد إعادة التشغيل. الإشعار لا يتضمن محتوى المهمة.</p>
    {reminders.loading ? <SkeletonRows rows={3} columns={2} /> : reminders.error ? <ErrorState error={reminders.error} retry={reminders.refresh} /> : !reminders.data?.length ? <EmptyState title="لا توجد تذكيرات لهذه المهمة" icon={<Bell />} /> : <>
      <ul className="record-list">{active.map(item => row(item, true))}</ul>
      {past.length > 0 && <details className="diagnostics"><summary>السجل ({past.length})</summary><ul className="record-list">{past.map(item => row(item, false))}</ul></details>}
    </>}
    {editing && <ReminderEditor task={task} members={members} initial={editing === "new" ? undefined : editing} busy={mutation.pending} error={mutation.error} onSave={form => void save(form)} onClose={() => setEditing(null)} />}
    {cancelling && <ConfirmDialog title="إلغاء التذكير" confirmLabel="إلغاء التذكير" busy={mutation.pending} body={`سيُلغى تذكير «${reminderKinds[cancelling.kind] ?? cancelling.kind}» المقرر ${formatDateTime(nextRun(cancelling))}.`} onCancel={() => setCancelling(null)} onConfirm={() => void mutation.run(async () => { await api.request(`${path}/${cancelling.id}`, { method: "DELETE" }); setCancelling(null); reminders.refresh(); toast("أُلغي التذكير."); })} />}
  </section>;
}
