import type { FormEvent } from "react";
import type { EnrollmentRequest } from "../e2ee/engine";
import { useE2EE } from "../e2ee/Context";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
export function EnrollmentApproval({ request, refresh }: { request: EnrollmentRequest; refresh: () => Promise<void> }) {
  const { engine } = useE2EE(); const mutation = useMutation();
  async function approve(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const code = String(new FormData(form).get("sas") ?? ""); await mutation.run(async () => { if (!engine) throw new Error("Authenticated primary worker required"); await engine.approve(request, code); form.reset(); await refresh(); }); }
  return <form onSubmit={approve} className="approval-form"><fieldset disabled={mutation.pending} className="plain stack-sm"><p className="subtle">أدخل الرمز الظاهر على جهاز الموظف بعد مقارنته معه مباشرة أو عبر قناة مستقلة موثقة.</p><label className="field">رمز التحقق (12 رقماً)<input name="sas" required pattern="[0-9]{4} ?[0-9]{4} ?[0-9]{4}" autoComplete="off" dir="ltr" /></label><label className="check"><input type="checkbox" required /> تحققت من هوية الشخص ومطابقة الرمز</label><span><button className="btn btn-primary btn-sm">توقيع الشهادة واعتماد الجهاز</button></span></fieldset><MutationState {...mutation} /></form>;
}
