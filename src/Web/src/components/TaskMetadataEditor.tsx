import type { FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { permitted, type TaskDetail } from "../api/contracts";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
export function TaskMetadataEditor({ task, refresh }: { task: TaskDetail; refresh: () => void }) {
  const { api, session } = useAuth(); const mutation = useMutation(); if (task.ownerId !== session?.userId || !permitted(session, "task.edit") || [4,5].includes(task.phase)) return null;
  async function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const data = new FormData(event.currentTarget); await mutation.run(async () => { await api.request(`/api/v1/tasks/${task.id}`, { method: "PUT", body: { priority: Number(data.get("priority")), dueAt: new Date(String(data.get("dueAt"))).toISOString(), expectedRevision: task.revision, encryptedPayload: null } }); refresh(); }); }
  return <details className="priority-card form-card"><summary>تعديل الأولوية والاستحقاق (بيانات وصفية فقط)</summary><p>لا تُرسل نصوص المهمة ولا تُستبدل حمولتها المشفرة. تعديل الاستحقاق يعيد جدولة التذكيرات في معاملة الخدمة.</p><form onSubmit={save}><fieldset className="form-grid" disabled={mutation.pending}><label>الأولوية<select name="priority" defaultValue={task.priority}><option value="1">عادية</option><option value="2">عالية</option><option value="3">عاجلة</option><option value="4">حرجة</option></select></label><label>استحقاق جديد بتوقيت الجهاز<input name="dueAt" type="datetime-local" required /></label><button className="outline">تحديث بالمراجعة الحالية</button></fieldset></form><MutationState {...mutation} /></details>;
}
