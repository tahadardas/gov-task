import { errorMessage } from "../api/client";

export function Loading() { return <p className="state" role="status">جارٍ تحميل البيانات من الخدمة…</p>; }
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) { return <div className="state error" role="alert"><p>{errorMessage(error)}</p><button className="outline" onClick={retry}>إعادة المحاولة</button></div>; }
