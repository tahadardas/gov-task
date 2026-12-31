import type { FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
import type { User } from "../api/management";
const codes = ["users.manage", "devices.manage", "reports.read", "reports.export", "audit.read", "task.create", "task.edit", "task.assign", "task.transition", "finance.manage", "crypto.manage"];
export function PermissionEditor({ user }: { user: User }) {
  const { session, api } = useAuth(); const mutation = useMutation(); if (session?.role !== "principal" || !["manager", "technical"].includes(user.role)) return null;
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const permissions = new FormData(event.currentTarget).getAll("permission").map(String); if (!window.confirm("هذا يستبدل جميع المنح السابقة بالاختيارات الحالية. هل تؤكد؟")) return; await mutation.run(() => api.request(`/api/v1/auth/users/${user.id}/permissions`, { method: "PUT", body: { permissions } })); }
  return <details><summary>تحديد المنح الصريحة</summary><p>لا تُعرض منح مستخدم آخر غير الموجودة في هذا العقد؛ أدخل المجموعة الكاملة المراد استبدالها. المنح لا تعطي مفاتيح أو عضوية MLS ضمنياً.</p><form onSubmit={submit}><fieldset disabled={mutation.pending}>{(user.role === "technical" ? ["audit.read"] : codes).map(code => <label className="permission-choice" key={code}><input type="checkbox" name="permission" value={code} /> {code}</label>)}<button className="outline">استبدال المنح المختارة</button></fieldset></form><MutationState {...mutation} /></details>;
}
