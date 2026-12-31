import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { useAuth } from "./AuthContext";
import { getDeviceIdentity, type DeviceIdentity } from "./device";
import { NetworkState } from "../components/NetworkState";

export function LoginPage() {
  const { login } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setDeviceError(null);
    getDeviceIdentity().then(value => { if (active) setIdentity(value); }).catch(reason => { if (active) setDeviceError(reason instanceof Error ? reason.message : "هوية الجهاز غير متاحة."); });
    return () => { active = false; };
  }, [attempt]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || !identity) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true); setError(null);
    try { await login({ userName: String(fields.get("userName")), password: String(fields.get("password")), totp: String(fields.get("totp")) }); }
    catch (reason) { setError(reason); }
    finally { form.reset(); setPending(false); }
  }
  return <main className="login-screen" dir="rtl"><section className="login-card">
    <NetworkState />
    <img src="/eagle-gold.png" alt="" /><h1>منظومة المهمات</h1>
    <p>الدخول الآمن بجهاز معتمد · الجلسة 15 دقيقة</p>
    {identity ? <details className="device-provision" open>
      <summary>بيانات اعتماد الجهاز للمشغّل</summary>
      <p>يجب أن يعتمد المشغّل هذا المعرّف والمفتاح العام في الخادم قبل الدخول. لا يُصدّر المفتاح الخاص؛ يبقى غير قابل للتصدير في IndexedDB. حذف بيانات المتصفح يفقد هذه الهوية.</p>
      <label>معرّف الجهاز<input value={identity.deviceId} readOnly dir="ltr" /></label>
      <label>المفتاح العام SPKI (Base64)<textarea value={identity.publicKeySpki} readOnly dir="ltr" rows={4} /></label>
    </details> : deviceError ? <div role="alert" className="error">
      <p>{deviceError}</p><button className="outline" onClick={() => setAttempt(n => n + 1)}>إعادة فحص الجهاز</button>
    </div> : <p role="status">جارٍ إعداد هوية الجهاز الآمنة…</p>}
    <form onSubmit={submit}><fieldset disabled={pending || !identity}>
      <label>اسم المستخدم<input name="userName" required autoComplete="username" minLength={3} maxLength={100} /></label>
      <label>كلمة المرور<input name="password" type="password" required autoComplete="current-password" maxLength={256} /></label>
      <label>رمز التحقق<input name="totp" required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} dir="ltr" /></label>
      <button className="primary" type="submit">{pending ? "جارٍ التحقق…" : "تسجيل الدخول"}</button>
    </fieldset></form>
    {error !== null && <p role="alert" className="error">{errorMessage(error)}</p>}
    <p className="muted">تُستخدم جلسة Cookie على نفس الأصل. لا تُحفظ كلمات المرور أو رموز الدخول في التخزين المحلي.</p>
  </section></main>;
}
