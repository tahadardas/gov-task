import type { FormEvent } from "react";
import { ApiError } from "../api/client";
import { parseDevices, uuidPattern, validUuid, validateDevicePublicKey } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { ErrorState, Loading } from "../components/States";
import { MutationState } from "../components/MutationState";
import { permitted } from "../api/contracts";
import { MfaSettings } from "../components/MfaSettings";
import { RecoveryTicket } from "../components/RecoveryTicket";
import { ClientBackupRecovery } from "../components/ClientBackupRecovery";

export function DevicesPage() {
  const { api, session, refresh } = useAuth();
  const devices = useResource("/api/v1/auth/devices", parseDevices);
  const mutation = useMutation();
  const manager = permitted(session, "devices.manage");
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
  return <><div className="page-head"><h1>الأجهزة وأمان الحساب</h1></div><ClientBackupRecovery /><MfaSettings /><RecoveryTicket /><section className="priority-card form-card"><h2>الأجهزة المسموح لك إدارتها</h2>
    {devices.loading ? <Loading /> : devices.error ? <ErrorState error={devices.error} retry={devices.refresh} /> : !devices.data?.length ? <p role="status">لا توجد أجهزة.</p> : <div className="task-table"><table><thead><tr><th>الجهاز</th><th>المستخدم</th><th>الاعتماد</th><th>الإدارة</th><th>الإجراء</th></tr></thead><tbody>{devices.data.map(device => <tr key={device.id}><td><bdi>{device.id}</bdi>{device.id === session?.deviceId && <strong> · الجهاز الحالي</strong>}</td><td><bdi>{device.userId}</bdi></td><td>{device.revoked ? "ملغى" : device.approved ? "معتمد" : "غير معتمد"}</td><td>{device.managed ? "مُدار" : "غير مُدار"}</td><td>{!device.revoked && <button className="outline" disabled={mutation.pending} onClick={() => {
      const own = device.id === session?.deviceId;
      if (window.confirm(own ? "إلغاء الجهاز الحالي ينهي جلساتك. هل تؤكد؟" : "هل تؤكد إلغاء اعتماد الجهاز وإنهاء جلساته؟")) void mutation.run(async () => { await api.request(`/api/v1/auth/devices/${device.id}`, { method: "DELETE" }); if (own) refresh(); else devices.refresh(); });
    }}>إلغاء الاعتماد</button>}</td></tr>)}</tbody></table></div>}
    <MutationState {...mutation} /></section>
    {manager && <section className="priority-card form-card"><h2>اعتماد جهاز لمستخدم</h2><p>تحقق من هوية المستخدم ومصدر المفتاح العام عبر قناة موثوقة قبل الاعتماد.</p><form onSubmit={approve}><fieldset disabled={mutation.pending} className="form-grid"><label>معرّف المستخدم<input name="userId" required pattern={uuidPattern} dir="ltr" /></label><label>معرّف الجهاز<input name="deviceId" required pattern={uuidPattern} dir="ltr" /></label><label className="wide">المفتاح العام SPKI (Base64)<textarea name="devicePublicKey" required maxLength={256} dir="ltr" rows={3} /></label><button className="primary" type="submit">اعتماد الجهاز</button></fieldset></form></section>}
  </>;
}
