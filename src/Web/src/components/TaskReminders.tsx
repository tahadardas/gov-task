import { useEffect, useRef, type FormEvent } from "react";
import { ApiError } from "../api/client";
import type { TaskDetail } from "../api/contracts";
import { parseReminders, type TaskMember } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { reminderRequest } from "../tasks/reminders";
import { MutationState } from "./MutationState";
import { ErrorState, Loading } from "./States";
export function TaskReminders({ task, members }: { task: TaskDetail; members: TaskMember[] }) {
  const { api, session } = useAuth(); const path = `/api/v1/tasks/${task.id}`; const reminders = useResource(`${path}/reminders`, parseReminders); const mutation = useMutation();
  const request = useRef<ReturnType<typeof reminderRequest> | null>(null);
  useEffect(() => { if (request.current && reminders.data?.some(row => row.id === request.current!.id)) request.current = null; }, [reminders.data]);
  async function schedule(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); await mutation.run(async () => {
    const options = { ...(data.get("recipientId") ? { recipientId: String(data.get("recipientId")) } : {}), ...(data.get("repeatEverySeconds") ? { repeatEverySeconds: Number(data.get("repeatEverySeconds")) } : {}), ...(data.get("repeatCount") ? { repeatCount: Number(data.get("repeatCount")) } : {}) };
    const proposed = reminderRequest(String(data.get("runAt") ?? ""), request.current?.id ?? crypto.randomUUID(), Date.now(), options); if (request.current && JSON.stringify(request.current) !== JSON.stringify(proposed)) throw new ApiError(409, "صالح التذكير السابق قبل تغيير طلب غير مؤكد."); request.current ??= proposed;
    await api.request(`${path}/reminders`, { method: "POST", body: request.current }); request.current = null; form.reset(); reminders.refresh();
  }); }
  return <section className="priority-card form-card"><div className="section-head"><h2>تذكيرات {task.publicReference}</h2><button className="outline" disabled={reminders.loading} onClick={reminders.refresh}>تحديث التذكيرات</button></div><p>المواعيد بتوقيت الجهاز. التسجيل يثبت وظيفة دائمة لدى الخدمة؛ لا يدّعي وصول إشعار أو قراءة مهمة. المستلم والتكرار يخضعان للصلاحيات والشرط الحالي لدى المجدول.</p>
    {reminders.loading ? <Loading /> : reminders.error ? <ErrorState error={reminders.error} retry={reminders.refresh} /> : !reminders.data?.length ? <p role="status">لا توجد تذكيرات.</p> : <ul className="record-list">{reminders.data.map(item => <li key={item.id}><div><strong>{item.kind}</strong><time dateTime={item.runAt}>{new Date(item.runAt).toLocaleString("ar-SY")}</time><span>{item.cancelled ? "ملغى" : item.completed ? "مكتمل" : "مجدول"}</span></div>{!item.cancelled && !item.completed && <button className="outline" disabled={mutation.pending} onClick={() => { if (window.confirm("إلغاء التذكير؟")) void mutation.run(async () => { await api.request(`${path}/reminders/${item.id}`, { method: "DELETE" }); reminders.refresh(); }); }}>إلغاء التذكير</button>}</li>)}</ul>}
    <form onSubmit={schedule}><fieldset disabled={mutation.pending} className="form-grid"><label>موعد التذكير<input name="runAt" type="datetime-local" required /></label>{task.ownerId === session?.userId && <label>المستلم<select name="recipientId"><option value="">أنا</option>{members.map(row => <option key={row.personId} value={row.personId}>{row.personId}</option>)}</select></label>}<label>تكرار كل (ثانية؛ اختياري)<input name="repeatEverySeconds" type="number" min={60} max={2592000} /></label><label>عدد مرات التكرار<input name="repeatCount" type="number" min={1} max={1000} /></label><button className="primary">تسجيل تذكير دائم</button></fieldset></form><MutationState {...mutation} />
  </section>;
}
