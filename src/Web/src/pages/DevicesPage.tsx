import { useState, type FormEvent } from "react";
import { Ban, CheckCircle2, Hourglass } from "lucide-react";
import { useDirectory } from "../api/directory";
import { ConfirmDialog } from "../ui/Dialog";
import { ApiError } from "../api/client";
import { parseDevices, uuidPattern, validUuid, validateDevicePublicKey } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, Loading } from "../components/States";
import { MutationState } from "../components/MutationState";
import { permitted } from "../api/contracts";

export function DevicesPage() {
  const { api, session, refresh } = useAuth();
  const devices = useResource("/api/v1/auth/devices", parseDevices);
  const mutation = useMutation();
  const manager = permitted(session, "devices.manage");
  const { name } = useDirectory();
  const [revoking, setRevoking] = useState<string | null>(null);
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    await mutation.run(async () => {
      const data = new FormData(form);
      const body = { userId: String(data.get("userId") ?? "").trim(), deviceId: String(data.get("deviceId") ?? "").trim(), devicePublicKey: String(data.get("devicePublicKey") ?? "").trim() };
      if (!validUuid(body.userId) || !validUuid(body.deviceId)) throw new ApiError(400, "معرّفات المستخدم والجهاز يجب أن تكون UUID صالحة.");
      await validateDevicePublicKey(body.devicePublicKey);
      await api.request("/api/v1/auth/devices/approve", { method: "POST", body }); form.reset(); devices.refresh();
    });
  }
  return <><div className="page-head"><div><h1>الأجهزة المعتمدة</h1><p>الأجهزة التي يحق لها الدخول وعضوية التشفير. إعدادات المصادقة والنسخ الاحتياطي في صفحة الإعدادات.</p></div></div><section className="card"><div className="card-head"><h2>الأجهزة المسموح لك إدارتها</h2></div>
    {devices.loading ? <Loading /> : devices.error ? <ErrorState error={devices.error} retry={devices.refresh} /> : !devices.data?.length ? <p role="status">لا توجد أجهزة.</p> : <div className="table-wrap"><table className="table"><caption className="sr-only">الأجهزة</caption><thead><tr><th scope="col">الجهاز</th><th scope="col">المستخدم</th><th scope="col">الاعتماد</th><th scope="col">النوع</th><th scope="col"><span className="sr-only">الإجراء</span></th></tr></thead><tbody>{devices.data.map(device => <tr key={device.id}>
      <td><span className="stack-sm"><span>جهاز <bdi className="num">…{device.id.slice(-6)}</bdi>{device.id === session?.deviceId && <span className="badge badge-brand">الجهاز الحالي</span>}</span><details className="diagnostics"><summary>المعرف الكامل</summary><pre>{device.id}</pre></details></span></td>
      <td>{name(device.userId)}</td>
      <td>{device.revoked ? <span className="badge badge-danger"><Ban aria-hidden="true" />ملغى</span> : device.approved ? <span className="badge badge-success"><CheckCircle2 aria-hidden="true" />معتمد</span> : <span className="badge badge-warning"><Hourglass aria-hidden="true" />بانتظار الاعتماد</span>}</td>
      <td>{device.managed ? "هاتف مُدار" : "متصفح/جهاز غير مُدار"}</td>
      <td>{!device.revoked && <button className="btn btn-danger-outline btn-sm" disabled={mutation.pending} onClick={() => setRevoking(device.id)}>إلغاء الاعتماد</button>}</td></tr>)}</tbody></table></div>}
    {revoking && <ConfirmDialog title="إلغاء اعتماد جهاز" confirmLabel="إلغاء الاعتماد" busy={mutation.pending} body={revoking === session?.deviceId ? "إلغاء الجهاز الحالي ينهي جلساتك ويمنعه من المحتوى المشفر الجديد. لا يمكن التراجع." : "سيُنهى كل جلسات الجهاز ويُمنع من المحتوى المشفر الجديد. النسخ المفكوكة سابقاً على الجهاز لا تُمحى. لا يمكن التراجع."}
      onCancel={() => setRevoking(null)} onConfirm={() => { const id = revoking; const own = id === session?.deviceId; void mutation.run(async () => { await api.request(`/api/v1/auth/devices/${id}`, { method: "DELETE" }); setRevoking(null); if (own) refresh(); else devices.refresh(); }); }} />}
    <MutationState {...mutation} /></section>
    {manager && <section className="card"><div className="card-head"><h2>اعتماد جهاز لمستخدم</h2></div><p>تحقق من هوية المستخدم ومصدر المفتاح العام عبر قناة موثوقة قبل الاعتماد.</p><form onSubmit={approve}><fieldset disabled={mutation.pending} className="form-grid"><label>معرّف المستخدم<input name="userId" required pattern={uuidPattern} dir="ltr" /></label><label>معرّف الجهاز<input name="deviceId" required pattern={uuidPattern} dir="ltr" /></label><label className="wide">المفتاح العام SPKI (Base64)<textarea name="devicePublicKey" required maxLength={256} dir="ltr" rows={3} /></label><button className="btn btn-primary" type="submit">اعتماد الجهاز</button></fieldset></form></section>}
  </>;
}
