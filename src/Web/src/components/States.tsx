import { errorMessage } from "../api/client";

export function Loading() { return <p className="state" role="status">جارٍ تحميل البيانات من الخدمة…</p>; }
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) { return <div className="state error" role="alert"><p>{errorMessage(error)}</p><button className="outline" onClick={retry}>إعادة المحاولة</button></div>; }
export function CryptoBlocker() { return <section className="capability" aria-label="حالة التشفير"><h2>المحتوى الحساس غير متاح</h2><p>إنشاء المهمات وعرض محتواها الحساس محظوران حتى اكتمال ربط عضوية القنوات وبروتوكول Welcome وإدارة المفاتيح بالخادم وتوافر WASM الرسمي. نجاح فحص WASM وحده لا يفعّل العمليات الحساسة؛ المعروض بيانات وصفية عامة فقط. لن تُرسل نصوص واضحة ولن يُستخدم Base64 بديلاً عن التشفير.</p></section>; }
