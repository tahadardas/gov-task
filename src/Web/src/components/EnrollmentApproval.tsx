import { useEffect, useState, type FormEvent } from "react";
import type { EnrollmentRequest } from "../e2ee/engine";
import { useE2EE } from "../e2ee/Context";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
export function EnrollmentApproval({ request, refresh }: { request: EnrollmentRequest; refresh: () => Promise<void> }) {
  const { engine } = useE2EE(); const mutation = useMutation();
  const [manualOpen, setManualOpen] = useState(false);
  async function approve(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const code = String(new FormData(form).get("sas") ?? ""); await mutation.run(async () => { if (!engine) throw new Error("Authenticated primary worker required"); await engine.approve(request, code); form.reset(); await refresh(); }); }
  async function approveAutomatically() {
    await mutation.run(async () => { if (!engine) throw new Error("Authenticated primary worker required"); await engine.approveAutomatically(request); await refresh(); });
  }
  return <div className="approval-form stack-sm">
    <p className="subtle">اعتماد تلقائي آمن: يُجلب المفتاح العام من الطلب، وتُوقّع الشهادة داخل جهاز المسؤول فقط. لا يرى الموظف رموزاً ولا ينسخ مفاتيح.</p>
    <button type="button" className="btn btn-primary btn-sm" disabled={mutation.pending || Boolean(request.credential)} onClick={() => void approveAutomatically()}>
      {request.credential ? "التشفير معتمد" : "اعتماد وتجهيز التشفير تلقائياً"}
    </button>
    <details open={manualOpen} onToggle={event => setManualOpen(event.currentTarget.open)}>
      <summary>استخدام تحقق مستقل متقدم (اختياري)</summary>
      <form onSubmit={approve}>
        <fieldset disabled={mutation.pending} className="plain stack-sm">
          <p className="subtle">استخدمه فقط إذا كانت سياسة الجهة تتطلب مقارنة رمز بين جهازين.</p>
          <label className="field">رمز التحقق (12 رقماً)<input name="sas" required pattern="[0-9]{4} ?[0-9]{4} ?[0-9]{4}" autoComplete="off" dir="ltr" /></label>
          <label className="check"><input type="checkbox" required /> تحققت من هوية الشخص ومطابقة الرمز</label>
          <span><button className="btn btn-secondary btn-sm">توقيع الشهادة بعد المقارنة</button></span>
        </fieldset>
      </form>
    </details>
    <MutationState {...mutation} />
  </div>;
}

/** One-click device action used beside each trusted login device in the admin panel. */
export function AutomaticDeviceApproval({ deviceId, initialRequest, refreshDevices }: { deviceId: string; initialRequest?: EnrollmentRequest; refreshDevices: () => void }) {
  const { engine } = useE2EE();
  const mutation = useMutation();
  const [request, setRequest] = useState<EnrollmentRequest | null>(initialRequest ?? null);
  useEffect(() => { setRequest(initialRequest ?? null); }, [initialRequest]);

  async function approve() {
    await mutation.run(async () => {
      if (!engine) throw new Error("Authenticated primary worker required");
      await engine.bootstrap();
      const current = (await engine.requests()).find(row => row.deviceId === deviceId);
      if (!current) throw new Error("افتح التطبيق على جهاز الموظف مرة واحدة ليُرسل طلب التشفير تلقائياً.");
      if (!current.credential) await engine.approveAutomatically(current);
      setRequest({ ...current, credential: current.credential ?? "issued" });
      refreshDevices();
    });
  }

  return <div className="stack-sm device-crypto-action">
    <span className="subtle">{request?.credential ? "هوية التشفير معتمدة" : request ? "طلب التشفير جاهز" : "بانتظار فتح التطبيق على الجهاز"}</span>
    <button type="button" className={`btn btn-sm ${request?.credential ? "btn-secondary" : "btn-primary"}`} disabled={mutation.pending || Boolean(request?.credential)} onClick={() => void approve()}>
      {request?.credential ? "التشفير جاهز" : mutation.pending ? "جارٍ جلب معلومات التشفير…" : "اعتماد وتجهيز التشفير"}
    </button>
    <MutationState {...mutation} />
  </div>;
}
