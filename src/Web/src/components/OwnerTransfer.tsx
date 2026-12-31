import { useEffect, useState, type FormEvent } from "react";
import type { TaskDetail } from "../api/contracts";
import { permitted } from "../api/contracts";
import { useAuth } from "../auth/AuthContext";
import { useE2EE } from "../e2ee/Context";
import { parseUsers, type User } from "../api/management";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
export function OwnerTransfer({ task, refresh }: { task: TaskDetail; refresh: () => void }) {
  const { api, session } = useAuth(); const { engine } = useE2EE(); const mutation = useMutation(); const [users, setUsers] = useState<User[]>([]); const [error, setError] = useState(false);
  const allowed = Boolean(session?.role === "principal" || task.ownerId === session?.userId && permitted(session, "task.assign"));
  useEffect(() => { if (!allowed || !permitted(session, "users.manage")) return; const controller = new AbortController(); api.request("/api/v1/auth/users", { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setUsers(parseUsers(value).filter(user => user.enabled && ["principal", "manager"].includes(user.role) && user.id !== task.ownerId)); }).catch(() => { if (!controller.signal.aborted) setError(true); }); return () => controller.abort(); }, [api, allowed, session?.userId, task.ownerId]);
  async function transfer(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const newOwnerId = String(new FormData(event.currentTarget).get("newOwnerId")); if (!window.confirm("نقل الملكية لا يضيف مفاتيح أو عضوية ولا يرفع الحقبة. هل تحققت من عضوية إدارية فعلية للمالك الجديد في كل قناة؟")) return; await mutation.run(async () => { if (!engine) throw new Error("Authenticated crypto worker required to verify actual rosters"); await engine.transferOwner(task.id, newOwnerId, task.revision); refresh(); }); }
  if (!allowed) return null;
  return <details className="priority-card form-card"><summary>نقل ملكية آمن لحساب قائم</summary><p>المالك الجديد يجب أن يملك جهازاً إدارياً معتمداً ومُسجلاً فعلياً بكل قناة مهيأة. لا يكفي الدور أو الشهادة على الخادم؛ تُفحص أوراق MLS الفعلية. النقل لا يضيف قارئاً/كاتباً ولا يرفع الحقبات ولا يحذف التاريخ.</p>{error || !permitted(session, "users.manage") ? <p>اختيار المستخدمين يتطلب قائمة فعلية مسموحة؛ يلزم users.manage أو مسار اختيار موظفين معتمد من الخدمة.</p> : <form onSubmit={transfer}><fieldset disabled={mutation.pending}><label>حساب المدير/الرئيس القائم<select name="newOwnerId" required defaultValue=""><option value="" disabled>اختر مالكاً موجوداً</option>{users.map(user => <option key={user.id} value={user.id}>{user.displayName} · {user.userName}</option>)}</select></label><button className="outline">التحقق من العضوية الإدارية ونقل الملكية</button></fieldset></form>}<MutationState {...mutation} /></details>;
}
