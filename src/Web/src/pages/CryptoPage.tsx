import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { WorkerCrypto } from "../crypto/WorkerCrypto";
import type { CryptoSmoke } from "../crypto/types";
import { CryptoBlocker } from "../components/States";
export function CryptoPage() {
  const { session } = useAuth();
  const worker = useRef<WorkerCrypto | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CryptoSmoke | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => () => worker.current?.close(), []);
  async function check() {
    if (!session || pending) return;
    setPending(true); setResult(null); setError(false); worker.current?.close();
    try { const provider = new WorkerCrypto(); worker.current = provider; await provider.initialize(`${session.userId}:${session.deviceId}`); setResult(await provider.smoke()); }
    catch { setError(true); } finally { worker.current?.close(); setPending(false); }
  }
  return <><div className="page-head"><h1>قدرات التشفير</h1></div><CryptoBlocker /><section className="priority-card"><h2>فحص WASM الرسمي داخل Web Worker</h2><p>الفحص ينشئ هوية OpenMLS اختبارية ويختبر تشفيراً محلياً عشوائياً دون إرسال بيانات أو إنشاء مهمة.</p><button className="primary" disabled={pending} onClick={check}>{pending ? "جارٍ الفحص…" : "فحص قدرات التشفير"}</button>{result && <p role="status">نجح تحميل WASM وإنشاء الهوية وفك التشفير المحلي. هذا ليس دليلاً على جاهزية إنشاء المهمات.</p>}{error && <p className="error" role="alert">تعذر فحص WASM أو التخزين الآمن. يلزم نشر بناء الإنتاج والملفات الرسمية عبر HTTPS، وسياسة Trusted Types المسماة gov-task-worker والسماح المحدود بـ wasm-unsafe-eval في CSP. لا يوجد بديل غير آمن.</p>}<p className="capability">مفتاح التغليف AES-GCM غير قابل للتصدير، والمفتاح الخام لحالة Rust يُخزّن مشفراً في IndexedDB لكل مستخدم وجهاز. لكنه يوجد أثناء التشغيل في ذاكرة WASM/JavaScript؛ لا يمكن ضمان محو السلاسل أو الحماية من XSS/إضافات المتصفح. البيئة غير مُدارة ولا تدعم RESTRICTED. حذف تخزين المتصفح يفقد المفاتيح؛ لم تُنفّذ آلية استرداد.</p></section></>;
}
