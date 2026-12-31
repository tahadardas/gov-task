import type { FormEvent } from "react";
import { enrollmentFields, parseUsers, roles, uuidPattern, validateDevicePublicKey } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, Loading } from "../components/States";
import { MutationState } from "../components/MutationState";
import { permitted } from "../api/contracts";
import { PermissionEditor } from "../components/PermissionEditor";
import { StaffProfile } from "../components/StaffProfile";

export function UsersPage() {
  const { session } = useAuth();
  if (!permitted(session, "users.manage")) return <p className="state" role="alert">إدارة المستخدمين تتطلب الصلاحية الصريحة users.manage.</p>;
  return <UserManagement />;
}
function UserManagement() {
  const { api, session } = useAuth();
  const users = useResource("/api/v1/auth/users", parseUsers);
  const mutation = useMutation();
  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    await mutation.run(async () => {
      try { const fields = enrollmentFields(new FormData(form)); await validateDevicePublicKey(fields.devicePublicKey); await api.request("/api/v1/auth/users", { method: "POST", body: fields }); users.refresh(); }
      finally { form.reset(); }
    });
  }
  return <><div className="page-head"><h1>المستخدمون</h1></div>
    <section className="priority-card"><h2>المستخدمون المسجّلون</h2>
      {users.loading ? <Loading /> : users.error ? <ErrorState error={users.error} retry={users.refresh} /> : !users.data?.length ? <p role="status">لا يوجد مستخدمون.</p> : <div className="task-table"><table><thead><tr><th>المستخدم</th><th>الاسم</th><th>الدور</th><th>الحالة</th><th>المراجعة</th><th>إدارة الحالة</th></tr></thead><tbody>{users.data.map(user => <tr key={user.id}><td><bdi>{user.userName}</bdi><small className="identifier">{user.id}</small></td><td>{user.displayName}</td><td>{user.role}</td><td>{user.enabled ? "مفعّل" : "معطّل"}</td><td>{user.revision}</td><td>{user.id !== session?.userId && <button className="outline" disabled={mutation.pending} onClick={() => {
        if (window.confirm(`تأكيد ${user.enabled ? "تعطيل" : "تفعيل"} ${user.userName}؟`)) void mutation.run(async () => { await api.request(`/api/v1/auth/users/${user.id}/enabled`, { method: "PUT", body: { enabled: !user.enabled } }); users.refresh(); });
      }}>{user.enabled ? "تعطيل" : "تفعيل"}</button>}<PermissionEditor user={user} /><StaffProfile user={user} refresh={users.refresh} /></td></tr>)}</tbody></table></div>}
    </section>
    <section className="priority-card form-card"><h2>تسجيل مستخدم وجهاز معتمد</h2>
      <p className="capability">تسجيل صريح بواسطة المشغّل: انقل كلمة المرور وبذرة TOTP إلى المستخدم عبر قناة موثوقة مستقلة، وليس محادثة المهمات. لا تُحفظ الأسرار في المتصفح ولا تعرضها بعد الإرسال. المفتاح المطلوب عام فقط.</p>
      <form onSubmit={enroll}><fieldset disabled={mutation.pending} className="form-grid">
        <label>اسم المستخدم<input name="userName" required minLength={3} maxLength={100} autoComplete="off" /></label>
        <label>الاسم المعروض<input name="displayName" required maxLength={150} autoComplete="off" /></label>
        <label>كلمة مرور أولية<input name="password" required type="password" minLength={14} maxLength={256} autoComplete="new-password" /></label>
        <label>الدور<select name="role" required defaultValue="employee">{roles.filter(role => session?.role === "principal" || role === "employee" || role === "technical").map(role => <option key={role}>{role}</option>)}</select></label>
        <label>بذرة TOTP Base32<input name="totpSecret" required type="password" minLength={32} maxLength={128} pattern="[A-Za-z2-7]{32,128}" autoComplete="off" spellCheck={false} /></label>
        <label>معرّف الجهاز<input name="deviceId" required pattern={uuidPattern} dir="ltr" autoComplete="off" /></label>
        <label className="wide">المفتاح العام SPKI (Base64)<textarea name="devicePublicKey" required maxLength={256} dir="ltr" rows={3} autoComplete="off" spellCheck={false} /></label>
        <button className="primary" type="submit">{mutation.pending ? "جارٍ التسجيل…" : "تسجيل واعتماد الجهاز"}</button>
      </fieldset></form><MutationState {...mutation} />
    </section>
  </>;
}
