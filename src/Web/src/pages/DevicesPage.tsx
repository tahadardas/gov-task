import { useEffect, useState, type FormEvent } from "react";
import { Ban, CheckCircle2, Hourglass, KeyRound, MonitorSmartphone, Smartphone } from "lucide-react";
import { useDirectory } from "../api/directory";
import { ConfirmDialog } from "../ui/Dialog";
import { ApiError } from "../api/client";
import { parseDevices, uuidPattern, validUuid, validateDevicePublicKey } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, Loading } from "../components/States";
import { MutationState } from "../components/MutationState";
import { permitted } from "../api/contracts";
import { AutomaticDeviceApproval } from "../components/EnrollmentApproval";
import { useE2EE } from "../e2ee/Context";
import type { EnrollmentRequest } from "../e2ee/engine";
import { formatDateTime } from "../ui/format";

const deviceTypeLabels: Record<string, string> = { phone: "هاتف", tablet: "جهاز لوحي", desktop: "حاسوب", browser: "متصفح", other: "جهاز آخر", unknown: "جهاز غير محدد" };
const platformLabels: Record<string, string> = { android: "Android", web: "متصفح الويب", unknown: "غير محدد" };

export function DevicesPage() {
  const { api, session, refresh } = useAuth();
  const devices = useResource("/api/v1/auth/devices", parseDevices);
  const mutation = useMutation();
  const manager = permitted(session, "devices.manage");
  const { engine } = useE2EE();
  const { name } = useDirectory();
  const [revoking, setRevoking] = useState<string | null>(null);
  const [cryptoRequests, setCryptoRequests] = useState<EnrollmentRequest[]>([]);

  useEffect(() => {
    if (!engine || session?.role !== "principal") { setCryptoRequests([]); return; }
    let active = true;
    void engine.requests().then(rows => { if (active) setCryptoRequests(rows); }).catch(() => { if (active) setCryptoRequests([]); });
    return () => { active = false; };
  }, [engine, session?.role]);

  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    await mutation.run(async () => {
      const data = new FormData(form);
      const body = { userId: String(data.get("userId") ?? "").trim(), deviceId: String(data.get("deviceId") ?? "").trim(), devicePublicKey: String(data.get("devicePublicKey") ?? "").trim() };
      if (!validUuid(body.userId) || !validUuid(body.deviceId)) throw new ApiError(400, "تحقق من معرّف المستخدم والجهاز.");
      await validateDevicePublicKey(body.devicePublicKey);
      await api.request("/api/v1/auth/devices/approve", { method: "POST", body });
      form.reset();
      devices.refresh();
    });
  }

  return <>
    <div className="page-head"><div><h1>الأجهزة المعتمدة</h1><p>تحكم بالأجهزة التي يمكنها الوصول إلى الحساب والمحتوى المشفّر.</p></div></div>
    <section className="card">
      <div className="card-head"><div><h2>أجهزتك الموثوقة</h2><p className="subtle">يمكنك إلغاء جهاز مفقود أو غير معروف فوراً.</p></div><span className="badge badge-success"><CheckCircle2 size={14} aria-hidden="true" />حماية مفعّلة</span></div>
      {devices.loading ? <Loading /> : devices.error ? <ErrorState error={devices.error} retry={devices.refresh} /> : !devices.data?.length ? <p role="status" className="state">لا توجد أجهزة مسجلة لهذا الحساب.</p> : <div className="table-wrap"><table className="table"><caption className="sr-only">الأجهزة الموثوقة</caption><thead><tr><th scope="col">الجهاز</th><th scope="col">المستخدم</th><th scope="col">الحالة</th><th scope="col">التشفير</th><th scope="col">المنصة</th><th scope="col"><span className="sr-only">الإجراء</span></th></tr></thead><tbody>{devices.data.map(device => {
        const current = device.id === session?.deviceId;
        const DeviceIcon = device.managed ? Smartphone : MonitorSmartphone;
        return <tr key={device.id}>
          <td><span className="device-summary"><span className="stat-icon info" aria-hidden="true"><DeviceIcon size={18} /></span><span className="stack-sm"><strong>{current ? "هذا الجهاز" : device.model ?? deviceTypeLabels[device.deviceType] ?? "جهاز معتمد"}</strong><span className="subtle">{[device.manufacturer, device.model, platformLabels[device.platform] ?? device.platform].filter(Boolean).join(" · ")}</span>{current && <span className="badge badge-brand">الجلسة الحالية</span>}<details className="diagnostics"><summary>معلومات الجهاز الكاملة</summary><div className="stack-sm"><span>النوع: {deviceTypeLabels[device.deviceType] ?? device.deviceType}</span><span>المنصة: {platformLabels[device.platform] ?? device.platform}</span>{device.osName && <span>النظام: {device.osName}{device.osVersion ? ` ${device.osVersion}` : ""}</span>}{device.browserName && <span>المتصفح: {device.browserName}{device.browserVersion ? ` ${device.browserVersion}` : ""}</span>}{device.appVersion && <span>إصدار التطبيق: {device.appVersion}</span>}{device.lastSeenAt && <span>آخر ظهور: {formatDateTime(device.lastSeenAt)}</span>}<span>رقم الهاتف وIMEI: غير متاحين للتطبيق العادي</span><code className="mono" dir="ltr">{device.id}</code></div></details></span></span></td>
          <td>{name(device.userId)}</td>
          <td>{device.revoked ? <span className="badge badge-danger"><Ban size={14} aria-hidden="true" />ملغى</span> : device.approved ? <span className="badge badge-success"><CheckCircle2 size={14} aria-hidden="true" />معتمد</span> : <span className="badge badge-warning"><Hourglass size={14} aria-hidden="true" />بانتظار الاعتماد</span>}</td>
          <td>{manager && session?.role === "principal" && !device.revoked && !current ? <AutomaticDeviceApproval deviceId={device.id} initialRequest={cryptoRequests.find(request => request.deviceId === device.id)} refreshDevices={devices.refresh} /> : <span className="subtle">{current ? "محمي على هذا الجهاز" : "يتطلب مسؤولاً رئيسياً"}</span>}</td>
          <td>{device.managed ? "هاتف مُدار" : "متصفح شخصي"}</td>
          <td>{!device.revoked && <button type="button" className="btn btn-danger-outline btn-sm" disabled={mutation.pending} onClick={() => setRevoking(device.id)}>إلغاء الاعتماد</button>}</td>
        </tr>;
      })}</tbody></table></div>}
      {revoking && <ConfirmDialog title="إلغاء اعتماد جهاز" confirmLabel="إلغاء الاعتماد" busy={mutation.pending} body={revoking === session?.deviceId ? "سيُنهي هذا الإجراء جلستك الحالية ويمنع الجهاز من الوصول إلى المحتوى المشفّر الجديد. لا يمكن التراجع." : "سيُنهي هذا الإجراء جلسات الجهاز ويمنعه من المحتوى المشفّر الجديد. النسخ التي فُتحت سابقاً على الجهاز لا تُمحى."}
        onCancel={() => setRevoking(null)} onConfirm={() => { const id = revoking; const own = id === session?.deviceId; void mutation.run(async () => { await api.request(`/api/v1/auth/devices/${id}`, { method: "DELETE" }); setRevoking(null); if (own) refresh(); else devices.refresh(); }); }} />}
      <MutationState {...mutation} />
    </section>
    {manager && <section className="card advanced-panel">
      <div className="card-head"><div><h2><KeyRound size={18} aria-hidden="true" /> اعتماد جهاز جديد</h2><p className="subtle">تظهر هذه الخطوة فقط لمسؤول الأجهزة وبعد التحقق من هوية صاحب الجهاز عبر قناة موثوقة.</p></div></div>
      <details className="advanced-details"><summary>فتح نموذج الاعتماد المتقدم</summary>
        <form onSubmit={approve}><fieldset disabled={mutation.pending} className="form-grid"><p className="field-hint wide">الحقول التالية تقنية وتُستخدم مرة واحدة لإضافة جهاز موثوق. لا تشارك المفتاح الخاص أو كلمة المرور.</p><label>معرّف المستخدم<input name="userId" required pattern={uuidPattern} dir="ltr" autoComplete="off" /></label><label>معرّف الجهاز<input name="deviceId" required pattern={uuidPattern} dir="ltr" autoComplete="off" /></label><label className="wide">المفتاح العام للجهاز<textarea name="devicePublicKey" required maxLength={256} dir="ltr" rows={3} /></label><button className="btn btn-primary" type="submit" aria-busy={mutation.pending}><KeyRound size={16} aria-hidden="true" />اعتماد الجهاز</button></fieldset></form>
      </details>
    </section>}
  </>;
}
