import { useEffect, useState, type FormEvent } from "react";
import { Check, KeyRound, RefreshCw, RotateCcw, ShieldCheck, Smartphone } from "lucide-react";
import { useE2EE } from "../e2ee/Context";
import { useAuth } from "../auth/AuthContext";
import type { CryptoStatus } from "../e2ee/types";
import type { EnrollmentRequest } from "../e2ee/engine";
import { useMutation } from "../api/resources";
import { MutationState } from "../components/MutationState";
import { ErrorState, Loading } from "../components/States";
import { EnrollmentApproval } from "../components/EnrollmentApproval";
import { ConfirmDialog } from "../ui/Dialog";
import { Link } from "../ui/Link";
import { roleLabels } from "../shell/navigation";
import { formatDate } from "../ui/format";

const groupFingerprint = (value: string) => value.match(/.{1,4}/g)?.join(" ") ?? value;
const kindLabels: Record<string, string> = { http: "طلب", membership: "تحديث عضوية", packet: "رسالة مشفرة", task: "إنشاء مهمة", attachment: "مرفق" };

function Step({ index, title, done, active, children }: { index: number; title: string; done: boolean; active: boolean; children: React.ReactNode }) {
  return <li className={`setup-step ${done ? "done" : active ? "active" : ""}`}>
    <span className="step-no" aria-hidden="true">{done ? <Check size={14} /> : index}</span>
    <div className="stack-sm grow"><h3>{title}{done && <span className="sr-only"> (مكتملة)</span>}</h3>{(active || done) && children}</div>
  </li>;
}

export function CryptoSetupPage() {
  const { engine, loading, error } = useE2EE(); const { session } = useAuth(); const mutation = useMutation();
  const [status, setStatus] = useState<CryptoStatus | null>(null); const [root, setRoot] = useState<string | null | undefined>(undefined); const [requests, setRequests] = useState<EnrollmentRequest[]>([]); const [loadError, setLoadError] = useState<unknown>(null);
  const [primary, setPrimary] = useState<{ publicKey: string; fingerprint: string } | null>(null); const [confirmRoot, setConfirmRoot] = useState(false);
  async function refresh() { if (!engine) return; setLoadError(null); try { setStatus(await engine.status()); setRoot((await engine.root()).publicKey); if (session?.role === "principal") setRequests(await engine.requests()); } catch (reason) { setLoadError(reason); } }
  useEffect(() => { if (!engine) return; void engine.bootstrap().catch(() => undefined).finally(() => void refresh()); }, [engine]);
  async function pin(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; if (!root || !engine) return; const value = String(new FormData(form).get("fingerprint") ?? "").replace(/\s+/g, ""); await mutation.run(async () => { setStatus(await engine.pin(root, value)); form.reset(); await refresh(); }); }
  if (loading) return <Loading label="جارٍ تشغيل عامل التشفير" />;
  if (error || !engine) return <ErrorState error={error ?? new Error("Secure worker unavailable")} retry={() => window.location.reload()} />;
  const pinned = Boolean(status?.pinnedPublicKey); const requested = Boolean(status?.mlsPublicKey); const enrolled = Boolean(status?.enrolled); const packages = status?.keyPackagesPublished ?? 0;
  const ready = enrolled && packages >= 5;
  const needsRootDevice = session?.role === "principal" && !status?.primaryFingerprint && requests.some(request => Boolean(request.credential));
  const pendingRequests = requests.filter(request => !request.credential); const approved = requests.filter(request => request.credential);
  return <>
    <div className="page-head"><div><h1>هوية التشفير</h1><p>تُجهّز هوية هذا الجهاز تلقائياً بعد تسجيل الدخول واعتماد المسؤول. المفاتيح الخاصة لا تغادر الجهاز.</p></div><div className="page-actions"><button className="btn btn-secondary" onClick={() => void refresh()}><RefreshCw size={16} aria-hidden="true" />تحديث</button></div></div>
    <div className={`alert ${ready ? "alert-success" : "alert-warning"}`} role="status"><ShieldCheck size={18} aria-hidden="true" /><span>{ready ? `هذا الجهاز جاهز للتشفير الطرفي${status?.credentialExpiresAt ? ` · الشهادة صالحة حتى ${formatDate(new Date(status.credentialExpiresAt * 1000))}` : ""}.` : "هذا الجهاز لم يكمل إعداد التشفير بعد؛ لن يتمكن من قراءة المهمات أو المحادثات المشفرة."}</span></div>
    {needsRootDevice && <div className="alert alert-warning" role="alert"><ShieldCheck size={18} aria-hidden="true" /><span>هذا جهاز رئيسي إضافي وليس جهاز جذر الثقة. افتح الجهاز الرئيسي الذي أنشأ الجذر لاعتماد هذا الجهاز تلقائياً، أو استعد النسخة الاحتياطية المشفرة للجذر من الإعدادات.</span></div>}
    <section className="card">
      <ol className="setup-steps">
        <Step index={1} title="جذر الثقة للجهة" done={pinned} active={!pinned}>
          {root === undefined ? <p className="subtle">جارٍ التحقق…</p> : root ? <>
            {session?.role === "principal" ? <p className="subtle">قارن بصمة الجذر كاملة مع مصدر موثوق مستقل (لقاء مباشر أو قناة مؤسسية موثقة). لا تعتمد الجذر لمجرد أن الخادم أرسله.</p> : <p className="subtle">سيُثبّت هذا الجهاز جذر الجهة المنشور تلقائياً بعد تسجيل الدخول. لا يحتاج الموظف إلى نسخ بصمة أو رمز.</p>}
            {!pinned && session?.role === "principal" && <form onSubmit={pin} className="stack"><fieldset className="form-grid plain" disabled={mutation.pending}><label className="field wide">البصمة المستقلة (64 خانة سداسية)<input name="fingerprint" required pattern="[0-9a-fA-F\s]{64,80}" autoComplete="off" dir="ltr" className="mono" /></label><label className="check wide"><input type="checkbox" required />تحققت مستقلاً من هوية الجذر وبصمته</label><span><button className="btn btn-primary">تثبيت الجذر</button></span></fieldset></form>}
            {!pinned && session?.role !== "principal" && <span><button className="btn btn-secondary btn-sm" disabled={mutation.pending} onClick={() => void mutation.run(async () => { await engine.bootstrap(); await refresh(); })}>إعادة التجهيز تلقائياً</button></span>}
            {status?.fingerprint && <details className="diagnostics"><summary>عرض بصمة الجذر المثبّت</summary><code className="fingerprint" dir="ltr">{groupFingerprint(status.fingerprint)}</code></details>}
          </> : session?.role === "principal" ? <>
            <p className="subtle">لا يوجد جذر ثقة منشور. أنشئه على الجهاز الرئيسي المعتمد فقط؛ السر يبقى مشفراً داخل هذا المتصفح، ولا يوجد استرداد تلقائي له.</p>
            <span><button className="btn btn-primary" disabled={mutation.pending} onClick={() => setConfirmRoot(true)}><KeyRound size={16} aria-hidden="true" />إنشاء جذر الثقة</button></span>
          </> : <p className="alert alert-warning">لم يُنشئ صاحب الصلاحية جذر الثقة بعد. راجع مسؤول النظام.</p>}
          {(primary || status?.primaryFingerprint) && <details className="diagnostics"><summary>عرض بصمة الجذر للمقارنة المستقلة</summary><div className="stack-sm"><strong>شارك هذه البصمة عبر قناة مستقلة فقط</strong><code className="fingerprint" dir="ltr">{groupFingerprint(primary?.fingerprint ?? status!.primaryFingerprint!)}</code></div></details>}
        </Step>
        <Step index={2} title="طلب اعتماد هوية الجهاز" done={requested} active={pinned && !requested}>
          <p className="subtle">يُنشئ هذا الجهاز مفتاح التشفير ويرسل المفتاح العام فقط. لا ينسخ الموظف مفاتيح أو UUIDs.</p>
          {!requested && <span><button className="btn btn-primary" disabled={mutation.pending} aria-busy={mutation.pending} onClick={() => void mutation.run(async () => { await engine.publishIdentity(); await refresh(); })}>إرسال طلب الاعتماد</button></span>}
          {status?.verificationCode && <details className="diagnostics"><summary>رمز التحقق اليدوي (اختياري)</summary><div className="sas-box"><span className="subtle">يُستخدم فقط إذا طلبت سياسة الجهة مقارنة مستقلة بين جهازين:</span><strong className="sas" dir="ltr">{status.verificationCode}</strong></div></details>}
        </Step>
        <Step index={3} title="الشهادة وحزم المفاتيح" done={ready} active={requested && !ready}>
          <p className="subtle">بعد اعتماد المسؤول بنقرة واحدة، يجلب هذا الجهاز الشهادة الموقعة وينشر حزم المفاتيح تلقائياً.</p>
          {!ready && <span><button className="btn btn-primary" disabled={mutation.pending || !pinned} aria-busy={mutation.pending} onClick={() => void mutation.run(async () => { await engine.bootstrap(); await refresh(); })}>تحديث التسجيل الآن</button></span>}
          {enrolled && <p>الحزم المنشورة: <strong className="num">{packages}</strong></p>}
        </Step>
      </ol>
      <MutationState error={mutation.error} success={false} />
      {loadError !== null && <ErrorState error={loadError} retry={() => void refresh()} />}
    </section>
    {session?.role === "principal" && status?.primaryPublicKey && <section className="card" aria-labelledby="requests-head">
      <div className="card-head"><h2 id="requests-head"><Smartphone size={18} aria-hidden="true" /> طلبات اعتماد الأجهزة ({pendingRequests.length})</h2></div>
      {!pendingRequests.length ? <p className="subtle">لا توجد طلبات معلقة.</p> : <ul className="record-list">{pendingRequests.map(request => <li key={request.deviceId} className="request-row"><div className="stack-sm grow"><strong>{request.userName} · {roleLabels[request.role] ?? request.role}</strong><span className="subtle">{request.managed ? "هاتف مُدار" : "متصفح/جهاز شخصي"}</span><details className="diagnostics"><summary>تفاصيل الاعتماد المتقدمة</summary><code className="mono" dir="ltr">{request.deviceId}</code><pre>{`MLS: ${request.mlsPublicKey}\nLogin: ${request.authPublicKey}`}</pre></details></div><EnrollmentApproval request={request} refresh={refresh} /></li>)}</ul>}
      {approved.length > 0 && <details className="diagnostics"><summary>الأجهزة المعتمدة تشفيرياً ({approved.length})</summary><ul className="record-list">{approved.map(request => <li key={request.deviceId}><div className="stack-sm grow"><span>{request.userName} · {request.managed ? "هاتف مُدار" : "متصفح شخصي"}</span><details><summary>إصدار شهادة مجدّدة بعد مقارنة مستقلة</summary><EnrollmentApproval request={request} refresh={refresh} /></details></div></li>)}</ul></details>}
    </section>}
    {status && status.pending.length > 0 && <section className="card"><div className="card-head"><h2>عمليات مشفرة تنتظر المصالحة</h2></div><p className="subtle">لا يُعاد التشفير عند الشك في قبول طلب؛ تُستخدم الحزمة الأصلية ومعرّف العملية نفسه.</p>
      <ul className="record-list">{status.pending.map(row => <li key={row.id}><span className="stack-sm"><span>{kindLabels[row.kind] ?? row.kind} · {row.status === "uncertain" ? "غير مؤكد" : row.status === "rejected" ? "مرفوض" : "جاهز للإرسال"}</span>{row.taskId && <Link to={`/tasks/${row.taskId}`} className="subtle">فتح المهمة</Link>}</span>{row.status !== "rejected" && <button className="btn btn-secondary btn-sm" disabled={mutation.pending} onClick={() => void mutation.run(async () => { await engine.flush(row); await refresh(); })}><RotateCcw size={14} aria-hidden="true" />مصالحة</button>}</li>)}</ul></section>}
    <p className="subtle">تظهر المفاتيح مؤقتاً في ذاكرة عامل التشفير فقط. حذف بيانات المتصفح يفقد هذه الهوية؛ استخدم النسخ الاحتياطي المشفر في الإعدادات. المتصفح لا يفتح قناة RESTRICTED.</p>
    {confirmRoot && <ConfirmDialog title="إنشاء جذر الثقة" tone="primary" confirmLabel="إنشاء الجذر" busy={mutation.pending} body="هل هذا هو الجهاز الرئيسي المعتمد للجهة؟ احتفظ به ونسخته الاحتياطية المشفرة؛ لا يوجد استرداد تلقائي للجذر." onCancel={() => setConfirmRoot(false)} onConfirm={() => void mutation.run(async () => { setPrimary(await engine.createAuthority()); setConfirmRoot(false); await refresh(); })} />}
  </>;
}
