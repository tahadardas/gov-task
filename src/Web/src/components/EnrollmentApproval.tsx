import type { FormEvent } from "react";
import type { EnrollmentRequest } from "../e2ee/engine";
import { useE2EE } from "../e2ee/Context";
import { useMutation } from "../api/resources";
import { MutationState } from "./MutationState";
export function EnrollmentApproval({ request, refresh }: { request: EnrollmentRequest; refresh: () => Promise<void> }) {
  const { engine } = useE2EE(); const mutation = useMutation();
  async function approve(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; const code = String(new FormData(form).get("sas") ?? ""); await mutation.run(async () => { if (!engine) throw new Error("Authenticated primary worker required"); await engine.approve(request, code); form.reset(); await refresh(); }); }
  return <form onSubmit={approve}><fieldset disabled={mutation.pending}><p>أدخل الرمز الذي قارنتَه مباشرة على الجهاز أو عبر قناة مستقلة موثّقة. الرمز الرسمي يربط مفتاح MLS ومفتاح تسجيل الدخول P-256 معاً؛ لا يُؤخذ من بيانات الطلب على الخادم.</p><label>رمز الجهاز المستقل (SAS)<input name="sas" required pattern="[0-9]{4} ?[0-9]{4} ?[0-9]{4}" autoComplete="off" dir="ltr" /></label><label className="permission-choice"><input type="checkbox" required /> قارنت كلا المفتاحين وهوية الشخص عبر قناة مستقلة</label><button className="outline">توقيع الشهادة واعتماد الجهاز</button></fieldset><MutationState {...mutation} /></form>;
}
