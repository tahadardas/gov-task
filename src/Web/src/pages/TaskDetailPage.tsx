import { useRef, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { parseTask, phases, priorities } from "../api/contracts";
import { parseReminders } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { MutationState } from "../components/MutationState";
import { CryptoBlocker, ErrorState, Loading } from "../components/States";

export function reminderRequest(localTime: string, id: string, now = Date.now()) {
  const time = new Date(localTime);
  if (!Number.isFinite(time.getTime()) || time.getTime() <= now) throw new ApiError(400, "اختر موعداً صالحاً في المستقبل.");
  return { id, runAt: time.toISOString(), kind: "scheduled" as const };
}
export function TaskDetailPage({ id }: { id: string }) {
  const { api } = useAuth();
  const path = `/api/v1/tasks/${id}`;
  const task = useResource(path, parseTask);
  const reminders = useResource(`${path}/reminders`, parseReminders);
  const receipt = useMutation();
  const reminder = useMutation();
  // Keep the exact request on network failure so retries use the same idempotency UUID.
  const request = useRef<ReturnType<typeof reminderRequest> | null>(null);
  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    await reminder.run(async () => {
      const localTime = String(new FormData(form).get("runAt") ?? "");
      const proposed = reminderRequest(localTime, request.current?.id ?? crypto.randomUUID());
      if (!request.current || request.current.runAt !== proposed.runAt) request.current = { ...proposed, id: crypto.randomUUID() };
      await api.request(`${path}/reminders`, { method: "POST", body: request.current });
      request.current = null; form.reset(); reminders.refresh();
    });
  }
  return <><div className="page-head"><div><h1>بيانات المهمة</h1><p><bdi>{id}</bdi></p></div><button className="outline" disabled={task.loading || receipt.pending || reminder.pending} onClick={() => { task.refresh(); reminders.refresh(); }}>تحديث البيانات</button></div><CryptoBlocker />
    <section className="priority-card">
      {task.loading ? <Loading /> : task.error ? <ErrorState error={task.error} retry={task.refresh} /> : task.data && <>
        <h2><bdi>{task.data.publicReference}</bdi></h2><dl className="metadata"><dt>المرحلة</dt><dd>{phases[task.data.phase]}</dd><dt>الأولوية</dt><dd>{priorities[task.data.priority]}</dd><dt>الاستحقاق</dt><dd><time dateTime={task.data.dueAt}>{new Date(task.data.dueAt).toLocaleString("ar-SY")}</time></dd><dt>المراجعة</dt><dd>{task.data.revision}</dd></dl>
        {(task.data.phase === 1 || task.data.phase === 2) && !receipt.success && <><p>تأكيد استلامك أنت فقط. تتحقق الخدمة من عضويتك وعدم الاستلام السابق؛ لا يؤكد هذا الزر استلام الآخرين.</p><button className="primary" disabled={receipt.pending} onClick={() => void receipt.run(async () => {
          await api.request(`${path}/acknowledge`, { method: "POST", body: { expectedRevision: task.data!.revision } }); task.refresh();
        })}>{receipt.pending ? "جارٍ التأكيد…" : "تأكيد استلامي"}</button></>}
        <MutationState {...receipt} />
      </>}
    </section>
    <section className="priority-card form-card"><h2>تذكيرات المهمة</h2><p>المواعيد أدناه معروضة بتوقيت جهازك. إنشاء التذكير يسجّله لدى الخدمة؛ لا يعني أن إشعاراً وصل.</p>
      {reminders.loading ? <Loading /> : reminders.error ? <ErrorState error={reminders.error} retry={reminders.refresh} /> : !reminders.data?.length ? <p role="status">لا توجد تذكيرات.</p> : <ul className="record-list">{reminders.data.map(item => <li key={item.id}><div><strong>{item.kind}</strong><time dateTime={item.runAt}>{new Date(item.runAt).toLocaleString("ar-SY")}</time><span>{item.cancelled ? "ملغى" : item.completed ? "مكتمل" : "مجدول"}</span></div>{!item.cancelled && !item.completed && <button className="outline" disabled={reminder.pending} onClick={() => {
        if (window.confirm("إلغاء هذا التذكير؟")) void reminder.run(async () => { await api.request(`${path}/reminders/${item.id}`, { method: "DELETE" }); reminders.refresh(); });
      }}>إلغاء التذكير</button>}</li>)}</ul>}
      {task.data && !task.error && <form onSubmit={schedule}><fieldset disabled={reminder.pending} className="form-grid"><label>موعد التذكير (توقيت الجهاز)<input name="runAt" type="datetime-local" required /></label><button className="primary" type="submit">{reminder.pending ? "جارٍ التسجيل…" : "تسجيل تذكير مجدول"}</button></fieldset></form>}
      <MutationState {...reminder} />
    </section>
  </>;
}
