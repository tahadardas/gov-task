import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { useAuth } from "./AuthContext";
import { bytesToBase64, getDeviceIdentity, type DeviceIdentity } from "./device";
import { NetworkState } from "../components/NetworkState";
import { RecoveryClaim } from "../components/RecoveryClaim";
import { Eye, EyeOff } from "lucide-react";

export function LoginPage() {
  const { login } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [backupLogin, setBackupLogin] = useState(false);
  const [deviceFingerprint, setDeviceFingerprint] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  useEffect(() => {
    let active = true;
    setDeviceError(null);
    getDeviceIdentity().then(async value => { const publicBytes = await crypto.subtle.exportKey("spki", value.publicKey); const hash = bytesToBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", publicBytes))); if (active) { setIdentity(value); setDeviceFingerprint(hash); } }).catch(reason => { if (active) setDeviceError(reason instanceof Error ? reason.message : "هوية الجهاز غير متاحة."); });
    return () => { active = false; };
  }, [attempt]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || !identity) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true); setError(null);
    try { await login({ userName: String(fields.get("userName")), password: String(fields.get("password")), totp: backupLogin ? "" : String(fields.get("totp")), ...(backupLogin ? { backupCode: String(fields.get("backupCode")) } : {}) }); }
    catch (reason) { setError(reason); }
    finally { form.reset(); setPending(false); }
  }
  return <main className="login-screen" dir="rtl">
    <aside className="login-aside" aria-hidden="true">
      <img src="/eagle-gold.png" alt="" />
      <div><h2>منظومة إدارة المهمات الحكومية</h2><p>منصة مؤسسية لإسناد المهمات ومتابعتها والتواصل بشأنها بتشفير طرفي، تعمل على الشبكة الداخلية للجهة فقط.</p></div>
      <p className="subtle-on-brand">الجمهورية العربية السورية</p>
    </aside>
    <div className="login-panel"><section className="login-card" aria-labelledby="login-title">
      <NetworkState />
      <img src="/eagle-gold.png" alt="شعار الجمهورية العربية السورية" />
      <h1 id="login-title">تسجيل الدخول</h1>
      <p className="muted">الدخول من جهاز معتمد مع رمز التحقق. تنتهي الجلسة بعد 15 دقيقة من الخمول.</p>
      <ServerStatus />
      {!identity && (deviceError ? <div role="alert" className="alert alert-danger"><div className="stack-sm"><span>تعذر تجهيز هوية هذا الجهاز: {deviceError}</span><span><button className="btn btn-secondary btn-sm" onClick={() => setAttempt(n => n + 1)}>إعادة فحص الجهاز</button></span></div></div> : <p role="status" className="subtle">جارٍ تجهيز هوية الجهاز الآمنة…</p>)}
      <form onSubmit={submit}><fieldset disabled={pending || !identity}>
        <label className="field">اسم المستخدم<input name="userName" required autoComplete="username" minLength={3} maxLength={100} dir="auto" /></label>
        <label className="field">كلمة المرور<span className="password-field"><input name="password" type={showPassword ? "text" : "password"} required autoComplete="current-password" maxLength={256} /><button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"} aria-pressed={showPassword}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>
        {backupLogin ? <label className="field">الرمز الاحتياطي<input name="backupCode" type="password" required pattern="[A-Za-z0-9_-]{27}" maxLength={27} autoComplete="off" dir="ltr" /></label> : <label className="field">رمز التحقق (6 أرقام)<input name="totp" required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} dir="ltr" className="otp" /></label>}
        <label className="check"><input type="checkbox" checked={backupLogin} onChange={event => setBackupLogin(event.target.checked)} /> استخدام رمز احتياطي لمرة واحدة</label>
        <button className="btn btn-primary btn-lg" type="submit" aria-busy={pending}>{pending ? "جارٍ التحقق…" : "تسجيل الدخول"}</button>
      </fieldset></form>
      {error !== null && <p role="alert" className="alert alert-danger">{errorMessage(error)}</p>}
      {identity && <details className="device-provision">
        <summary>اعتماد هذا الجهاز لأول مرة</summary>
        <p>إذا لم يُعتمد هذا المتصفح بعد، سلّم البيانات التالية لمسؤول الأجهزة عبر قناة موثوقة. المفتاح الخاص لا يغادر المتصفح، وحذف بيانات المتصفح يفقد هذه الهوية.</p>
        <label className="field">معرّف الجهاز<input value={identity.deviceId} readOnly dir="ltr" /></label>
        <label className="field">المفتاح العام<textarea value={identity.publicKeySpki} readOnly dir="ltr" rows={3} /></label>
        <label className="field">بصمة الجهاز للمقارنة<input value={deviceFingerprint} readOnly dir="ltr" /></label>
      </details>}
      {identity && <RecoveryClaim />}
    </section></div>
  </main>;
}

function ServerStatus() {
  const [state, setState] = useState<"checking" | "ok" | "down">("checking");
  useEffect(() => { const controller = new AbortController(); fetch("/health/live", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).then(response => setState(response.ok ? "ok" : "down")).catch(() => { if (!controller.signal.aborted) setState("down"); }); return () => controller.abort(); }, []);
  return <p className="conn-state" role="status"><span className={`dot ${state === "ok" ? "ok" : state === "down" ? "bad" : "wait"}`} aria-hidden="true" />{state === "ok" ? "الاتصال بالخادم آمن وجاهز" : state === "down" ? "تعذر الوصول إلى الخادم؛ تحقق من الشبكة الداخلية" : "جارٍ فحص الاتصال بالخادم…"}</p>;
}
