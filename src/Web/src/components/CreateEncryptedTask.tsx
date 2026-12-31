import { useEffect, useRef, useState, type FormEvent } from "react";
import { useE2EE } from "../e2ee/Context";
import { useAuth } from "../auth/AuthContext";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
import { permitted } from "../api/contracts";
export function CreateEncryptedTask() {
  const { engine, loading, error } = useE2EE(); const { session } = useAuth(); const [ready, setReady] = useState(false); const mutation = useMutation(); const id = useRef<string | null>(null);
  useEffect(() => { let active = true; setReady(false); engine?.status().then(status => { if (active) setReady(status.enrolled && status.keyPackagesPublished >= 5); }).catch(() => {}); return () => { active = false; }; }, [engine]);
  if (!session || !permitted(session, "task.create")) return null;
  if (!permitted(session, "crypto.manage")) return <p className="capability">نشر عضوية المهمة يتطلب أيضاً الصلاحية crypto.manage من صاحب الصلاحية؛ لا يمنح الدور عضوية تشفير ضمنية.</p>;
  if (!ready || !engine) return <p className="capability">{loading ? "جارٍ تحميل عامل التشفير…" : error ? "تعذر تشغيل التشفير الآمن." : "إنشاء مهمة يتطلب شهادة جهاز معتمدة وجذر ثقة متحققاً منه."} <a href="/crypto">إعداد هوية التشفير</a></p>;
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); if (!id.current) id.current = crypto.randomUUID(); await mutation.run(async () => { const taskId = await engine!.createTask({ id: id.current!, title: String(data.get("title")), description: String(data.get("description")), priority: Number(data.get("priority")), dueAt: new Date(String(data.get("dueAt"))).toISOString() }); form.reset(); id.current = null; window.location.assign(`/tasks/${taskId}`); }); }
  return <details className="priority-card form-card"><summary>إنشاء مهمة مشفّرة</summary><form onSubmit={submit}><fieldset className="form-grid" disabled={mutation.pending}><label>عنوان المهمة (مشفر داخل WORK)<input name="title" required maxLength={256} /></label><label>الاستحقاق<input name="dueAt" type="datetime-local" required /></label><label>الأولوية<select name="priority" defaultValue="1"><option value="1">عادية</option><option value="2">عالية</option><option value="3">عاجلة</option><option value="4">حرجة</option></select></label><label className="wide">وصف المهمة (مشفر)<textarea name="description" maxLength={16000} rows={4} /></label><button className="primary">{mutation.pending ? "جارٍ تثبيت الحالة المشفرة ونشر المهمة…" : "تشفير وإنشاء المهمة"}</button></fieldset></form><MutationState {...mutation} /></details>;
}
