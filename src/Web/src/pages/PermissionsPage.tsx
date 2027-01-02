import { useEffect, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { isRecord } from "../api/client";
import { parseUsers, type User } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, EmptyState } from "../components/States";
import { MutationState } from "../components/MutationState";
import { SkeletonRows } from "../ui/Skeleton";
import { ConfirmDialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";
import { roleLabels } from "../shell/navigation";

export const permissionLabels: Record<string, string> = {
  "users.manage": "إدارة الموظفين", "devices.manage": "اعتماد الأجهزة وإلغاؤها", "reports.read": "عرض التقارير", "reports.export": "تصدير التقارير",
  "audit.read": "قراءة سجل التدقيق", "task.create": "إنشاء المهمات", "task.edit": "تعديل المهمات", "task.assign": "إسناد المهمات",
  "task.transition": "تغيير حالة المهمات", "finance.manage": "إدارة الصلاحيات المالية", "crypto.manage": "نشر عضوية التشفير"
};
const codes = Object.keys(permissionLabels);

function parseGrants(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.permissions) || !value.permissions.every(code => typeof code === "string" && code in permissionLabels)) throw new Error("Invalid permission grants");
  return value.permissions as string[];
}

function GrantEditor({ user }: { user: User }) {
  const { api } = useAuth(); const toast = useToast(); const mutation = useMutation();
  const grants = useResource(`/api/v1/auth/users/${user.id}/permissions`, parseGrants);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (grants.data) setSelected(grants.data); }, [grants.data]);
  const allowed = user.role === "technical" ? ["audit.read"] : codes;
  const dirty = selected && grants.data && (selected.length !== grants.data.length || selected.some(code => !grants.data!.includes(code)));
  if (grants.loading || !selected) return <SkeletonRows rows={2} columns={4} />;
  if (grants.error) return <ErrorState error={grants.error} retry={grants.refresh} />;
  return <div className="stack">
    <div className="grant-grid">{allowed.map(code => <label key={code} className="check grant"><input type="checkbox" checked={selected.includes(code)} onChange={event => setSelected(current => event.target.checked ? [...(current ?? []), code] : (current ?? []).filter(value => value !== code))} /><span className="stack-sm"><span>{permissionLabels[code]}</span><bdi className="subtle">{code}</bdi></span></label>)}</div>
    <div className="row"><button className="btn btn-primary" disabled={!dirty || mutation.pending} onClick={() => setConfirm(true)}>حفظ الصلاحيات</button><button className="btn btn-secondary" disabled={!dirty || mutation.pending} onClick={() => setSelected(grants.data!)}>تراجع عن التغييرات</button></div>
    <MutationState error={mutation.error} success={false} />
    {confirm && <ConfirmDialog title={`تعديل صلاحيات ${user.displayName}`} tone="primary" busy={mutation.pending} confirmLabel="تأكيد الاستبدال"
      body={<>ستُستبدل جميع المنح الحالية بالاختيارات المعروضة ({selected.length}). الصلاحيات لا تمنح مفاتيح تشفير أو عضوية قنوات ضمنياً.</>}
      onCancel={() => setConfirm(false)} onConfirm={() => void mutation.run(async () => { await api.request(`/api/v1/auth/users/${user.id}/permissions`, { method: "PUT", body: { permissions: selected } }); setConfirm(false); grants.refresh(); toast("حُفظت الصلاحيات."); })} />}
  </div>;
}

export function PermissionsPage() {
  const users = useResource("/api/v1/auth/users", parseUsers);
  const [selected, setSelected] = useState("");
  const editable = (users.data ?? []).filter(user => user.enabled && (user.role === "manager" || user.role === "technical"));
  const user = editable.find(row => row.id === selected) ?? editable[0];
  return <>
    <div className="page-head"><div><h1>الصلاحيات</h1><p>منح صريحة للمديرين والمشرفين التقنيين. صاحب الصلاحية يملك كل الصلاحيات، والموظف يعمل ضمن عضوية مهماته فقط.</p></div></div>
    {users.loading ? <SkeletonRows rows={4} columns={3} /> : users.error ? <ErrorState error={users.error} retry={users.refresh} /> : !editable.length ? <EmptyState title="لا يوجد مديرون أو مشرفون تقنيون لتعديل صلاحياتهم" icon={<KeyRound />} /> :
      <div className="split">
        <nav className="card card-flush list-pane" aria-label="المستخدمون">
          <ul className="select-list">{editable.map(row => <li key={row.id}><button aria-current={row.id === user?.id ? "true" : undefined} onClick={() => setSelected(row.id)}><span className="stack-sm"><span>{row.displayName}</span><span className="subtle">{roleLabels[row.role]}</span></span></button></li>)}</ul>
        </nav>
        {user && <section className="card" aria-labelledby="grant-head"><div className="card-head"><h2 id="grant-head"><ShieldCheck size={18} aria-hidden="true" /> {user.displayName}</h2><span className="badge badge-outline">{roleLabels[user.role]}</span></div><GrantEditor key={user.id} user={user} /></section>}
      </div>}
  </>;
}
