import { useState } from "react";
import { Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { readReceiptsEnabled, setReadReceipts } from "../chat/model";
import { useAuth } from "../auth/AuthContext";
import { MfaSettings } from "../components/MfaSettings";
import { RecoveryTicket } from "../components/RecoveryTicket";
import { ClientBackupRecovery } from "../components/ClientBackupRecovery";
import { useTheme, themeLabels, type ThemePreference } from "../ui/theme";
import { Link } from "../ui/Link";
import { roleLabels } from "../shell/navigation";
import { orgTimeZone } from "../ui/format";
import { permissionLabels } from "./PermissionsPage";

const icons = { light: Sun, dark: Moon, system: Monitor };

export function SettingsPage() {
  const { session } = useAuth(); const { preference, setPreference } = useTheme(); const [readReceipts, setReadState] = useState(readReceiptsEnabled);
  if (!session) return null;
  const diagnostics = session.role === "principal" || session.role === "technical";
  return <>
    <div className="page-head"><div><h1>الإعدادات</h1><p>المظهر وأمان الحساب والنسخ الاحتياطي لمفاتيح هذا المتصفح.</p></div></div>
    <div className="settings-grid">
      <section className="card" aria-labelledby="appearance-head">
        <div className="card-head"><h2 id="appearance-head">المظهر</h2></div>
        <div className="theme-options" role="radiogroup" aria-label="المظهر">{(["light", "dark", "system"] as ThemePreference[]).map(value => { const Icon = icons[value]; return <label key={value} className={`theme-option ${preference === value ? "selected" : ""}`}>
          <input type="radio" name="theme" checked={preference === value} onChange={() => setPreference(value)} /><Icon aria-hidden="true" /><span>{themeLabels[value]}</span>
        </label>; })}</div>
        <p className="subtle">الهوية البصرية الحكومية (القائمة والشعار والألوان الرسمية) ثابتة ولا تتأثر بخلفية الجهاز.</p>
        <h3 className="sub-head">خصوصية المحادثات</h3>
        <label className="check"><input type="checkbox" checked={readReceipts} onChange={event => { setReadReceipts(event.target.checked); setReadState(event.target.checked); }} />إرسال إشعارات القراءة من هذا الجهاز</label>
        <p className="subtle">عند الإيقاف لا يعلم الآخرون أنك قرأت رسائلهم، ويستمر إرسال إيصال الاستلام على الجهاز فقط. مؤشر الكتابة غير مفعّل لأنه يكشف بيانات وصفية إضافية.</p>
      </section>
      <section className="card" aria-labelledby="account-head">
        <div className="card-head"><h2 id="account-head">الحساب والجلسة</h2></div>
        <dl className="dl-grid">
          <div><dt>الاسم</dt><dd>{session.displayName ?? "—"}</dd></div>
          <div><dt>الدور</dt><dd>{roleLabels[session.role]}</dd></div>
          <div><dt>المنطقة الزمنية المعتمدة</dt><dd>دمشق (<bdi>{orgTimeZone}</bdi>)</dd></div>
          <div><dt>مدة الجلسة</dt><dd>15 دقيقة، تُجدد بإثبات الجهاز حتى 8 ساعات</dd></div>
        </dl>
        <h3 className="sub-head">الصلاحيات الممنوحة</h3>
        <div className="chips flush">{(session.permissions ?? []).length ? session.permissions!.map(code => <span key={code} className="badge badge-outline">{permissionLabels[code] ?? code}</span>) : <span className="subtle">لا توجد منح إضافية؛ تعمل ضمن عضوية مهماتك.</span>}</div>
        <div className="row"><Link to="/devices" className="btn btn-secondary">الأجهزة المعتمدة</Link><Link to="/crypto" className="btn btn-secondary"><ShieldCheck size={16} aria-hidden="true" />هوية التشفير</Link></div>
      </section>
    </div>
    <MfaSettings />
    <ClientBackupRecovery />
    <RecoveryTicket />
    {diagnostics && <details className="card diagnostics"><summary>تشخيص تقني (للمخولين)</summary><pre>{JSON.stringify({ userId: session.userId, deviceId: session.deviceId, sessionId: session.sessionId, role: session.role, userAgent: navigator.userAgent, secureContext: window.isSecureContext, crossOriginIsolated: window.crossOriginIsolated }, null, 2)}</pre></details>}
  </>;
}
