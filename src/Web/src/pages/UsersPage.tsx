import { useState, type FormEvent } from "react";
import { Ban, CheckCircle2, KeyRound, Search, UserPlus, Users } from "lucide-react";
import { enrollmentFields, parseUsers, roles, uuidPattern, validateDevicePublicKey, type User } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, EmptyState } from "../components/States";
import { MutationState } from "../components/MutationState";
import { permitted } from "../api/contracts";
import { StaffProfile } from "../components/StaffProfile";
import { invalidateDirectory } from "../api/directory";
import { useRoute } from "../routing";
import { ConfirmDialog, Dialog } from "../ui/Dialog";
import { Link, useNavigate } from "../ui/Link";
import { SkeletonRows } from "../ui/Skeleton";
import { useToast } from "../ui/Toast";
import { initials } from "../ui/format";
import { roleLabels } from "../shell/navigation";

export function UsersPage() {
  const { session } = useAuth();
  if (!permitted(session, "users.manage")) return <p className="state" role="alert">إدارة الموظفين تتطلب صلاحية «إدارة الموظفين».</p>;
  return <UserManagement />;
}

function NewUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { api, session } = useAuth(); const mutation = useMutation(); const toast = useToast();
  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    const ok = await mutation.run(async () => { const fields = enrollmentFields(new FormData(form)); await validateDevicePublicKey(fields.devicePublicKey); await api.request("/api/v1/auth/users", { method: "POST", body: fields }); });
    // Secrets never stay in the DOM after submission, whatever the outcome.
    form.reset();
    if (ok) { toast("سُجل الموظف واعتُمد جهازه."); invalidateDirectory(); onCreated(); onClose(); }
  }
  return <Dialog title="موظف جديد" size="lg" onClose={onClose} busy={mutation.pending} footer={<><button className="btn btn-secondary" onClick={onClose} disabled={mutation.pending}>تراجع</button><button className="btn btn-primary" form="new-user-form" type="submit" disabled={mutation.pending} aria-busy={mutation.pending}>تسجيل واعتماد الجهاز</button></>}>
    <p className="alert alert-warning">سلّم كلمة المرور الأولية وبذرة رمز التحقق للموظف عبر قناة موثوقة مستقلة، لا عبر محادثات المهمات. لا تُحفظ هذه الأسرار في المتصفح.</p>
    <form id="new-user-form" onSubmit={enroll}><fieldset disabled={mutation.pending} className="plain">
      <h3 className="sub-head">البيانات الأساسية</h3>
      <div className="form-grid">
        <label className="field">اسم المستخدم<input name="userName" required minLength={3} maxLength={100} autoComplete="off" dir="ltr" /></label>
        <label className="field">الاسم المعروض<input name="displayName" required maxLength={150} autoComplete="off" /></label>
        <label className="field">الدور<select name="role" required defaultValue="employee">{roles.filter(role => session?.role === "principal" || role === "employee" || role === "technical").map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label>
      </div>
      <h3 className="sub-head">بيانات الدخول الأولية</h3>
      <div className="form-grid">
        <label className="field">كلمة مرور أولية (14 محرفاً على الأقل)<input name="password" required type="password" minLength={14} maxLength={256} autoComplete="new-password" /></label>
        <label className="field">بذرة رمز التحقق (Base32)<input name="totpSecret" required type="password" minLength={32} maxLength={128} pattern="[A-Za-z2-7]{32,128}" autoComplete="off" spellCheck={false} dir="ltr" /></label>
      </div>
      <h3 className="sub-head">الجهاز المعتمد</h3>
      <p className="field-hint">يظهر معرّف الجهاز ومفتاحه العام على شاشة دخول الموظف في «اعتماد هذا الجهاز لأول مرة» أو في شاشة الحساب على الهاتف. تحقق منهما مع الموظف مباشرة.</p>
      <div className="form-grid">
        <label className="field">معرّف الجهاز<input name="deviceId" required pattern={uuidPattern} dir="ltr" autoComplete="off" /></label>
        <label className="field wide">المفتاح العام<textarea name="devicePublicKey" required maxLength={256} dir="ltr" rows={3} autoComplete="off" spellCheck={false} /></label>
      </div>
    </fieldset></form>
    <MutationState error={mutation.error} success={false} />
  </Dialog>;
}

function UserManagement() {
  const { api, session } = useAuth(); const { params } = useRoute(); const navigate = useNavigate(); const toast = useToast();
  const users = useResource("/api/v1/auth/users", parseUsers);
  const mutation = useMutation();
  const [query, setQuery] = useState(""); const [role, setRole] = useState(""); const [adding, setAdding] = useState(false); const [toggle, setToggle] = useState<User | null>(null);
  const needle = query.trim().toLocaleLowerCase("ar");
  const rows = (users.data ?? []).filter(user => (!role || user.role === role) && (!needle || `${user.displayName} ${user.userName}`.toLocaleLowerCase("ar").includes(needle)));
  const focus = params.get("focus"); const selected = (users.data ?? []).find(user => user.id === focus) ?? null;
  return <>
    <div className="page-head"><div><h1>الموظفون</h1><p>الحسابات والأدوار وحالة التفعيل. الأجهزة المعتمدة في صفحة الأجهزة، والصلاحيات التفصيلية في صفحة الصلاحيات.</p></div><div className="page-actions"><button className="btn btn-primary" onClick={() => setAdding(true)}><UserPlus size={18} aria-hidden="true" />موظف جديد</button></div></div>
    <div className={selected ? "split wide-detail" : ""}>
      <section className="card card-flush">
        <div className="toolbar table-toolbar">
          <div className="field search-field"><Search size={16} aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو اسم المستخدم" aria-label="بحث الموظفين" /></div>
          <label className="field">الدور<select value={role} onChange={event => setRole(event.target.value)}><option value="">كل الأدوار</option>{roles.map(value => <option key={value} value={value}>{roleLabels[value]}</option>)}</select></label>
        </div>
        {users.loading ? <SkeletonRows rows={5} columns={4} /> : users.error ? <ErrorState error={users.error} retry={users.refresh} /> : !rows.length ? <EmptyState title="لا يوجد موظفون مطابقون" icon={<Users />} /> :
          <div className="table-wrap"><table className="table"><caption className="sr-only">الموظفون</caption>
            <thead><tr><th scope="col">الموظف</th><th scope="col">الدور</th><th scope="col">الحالة</th><th scope="col"><span className="sr-only">الإجراءات</span></th></tr></thead>
            <tbody>{rows.map(user => <tr key={user.id} className={user.id === focus ? "selected-row" : undefined}>
              <td><button className="person-cell" onClick={() => navigate(`/users?focus=${user.id}`)}><span className="avatar avatar-sm" aria-hidden="true">{initials(user.displayName)}</span><span className="stack-sm"><strong>{user.displayName}{user.id === session?.userId && " (أنت)"}</strong><bdi className="subtle">{user.userName}</bdi></span></button></td>
              <td><span className="badge badge-outline">{roleLabels[user.role] ?? user.role}</span></td>
              <td>{user.enabled ? <span className="badge badge-success"><CheckCircle2 aria-hidden="true" />مفعّل</span> : <span className="badge badge-danger"><Ban aria-hidden="true" />معطّل</span>}</td>
              <td className="cell-actions"><span className="row">
                <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/users?focus=${user.id}`)}>إدارة</button>
                {user.id !== session?.userId && <button className={`btn btn-sm ${user.enabled ? "btn-danger-outline" : "btn-secondary"}`} disabled={mutation.pending} onClick={() => setToggle(user)}>{user.enabled ? "تعطيل" : "تفعيل"}</button>}
              </span></td>
            </tr>)}</tbody></table></div>}
        <MutationState error={mutation.error} success={false} />
      </section>
      {selected && <section className="card" aria-labelledby="user-detail-head">
        <div className="card-head"><h2 id="user-detail-head"><span className="avatar" aria-hidden="true">{initials(selected.displayName)}</span> {selected.displayName}</h2><button className="btn btn-ghost btn-sm" onClick={() => navigate("/users")}>إغلاق</button></div>
        <dl className="dl-grid"><div><dt>اسم المستخدم</dt><dd><bdi>{selected.userName}</bdi></dd></div><div><dt>الدور</dt><dd>{roleLabels[selected.role]}</dd></div><div><dt>الحالة</dt><dd>{selected.enabled ? "مفعّل" : "معطّل"}</dd></div></dl>
        <div className="stack"><StaffProfile key={selected.id} user={selected} refresh={() => { users.refresh(); invalidateDirectory(); }} />
          {session?.role === "principal" && ["manager", "technical"].includes(selected.role) && <Link to="/permissions" className="btn btn-secondary btn-sm"><KeyRound size={14} aria-hidden="true" />تعديل الصلاحيات</Link>}</div>
        <details className="diagnostics"><summary>المعرّف التقني</summary><pre>{selected.id}</pre></details>
      </section>}
    </div>
    {adding && <NewUserDialog onClose={() => setAdding(false)} onCreated={users.refresh} />}
    {toggle && <ConfirmDialog title={toggle.enabled ? "تعطيل حساب" : "تفعيل حساب"} tone={toggle.enabled ? "danger" : "primary"} confirmLabel={toggle.enabled ? "تعطيل الحساب" : "تفعيل الحساب"} busy={mutation.pending}
      body={toggle.enabled ? `سيُمنع ${toggle.displayName} من الدخول وتُنهى جلساته الحالية.` : `سيتمكن ${toggle.displayName} من الدخول بأجهزته المعتمدة.`}
      onCancel={() => setToggle(null)} onConfirm={() => void mutation.run(async () => { await api.request(`/api/v1/auth/users/${toggle.id}/enabled`, { method: "PUT", body: { enabled: !toggle.enabled } }); toast(toggle.enabled ? "عُطّل الحساب." : "فُعّل الحساب."); setToggle(null); users.refresh(); invalidateDirectory(); })} />}
  </>;
}
