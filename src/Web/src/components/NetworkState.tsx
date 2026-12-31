import { useEffect, useState } from "react";
export function NetworkState() {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return offline ? <p className="state error" role="status">المتصفح غير متصل بالشبكة. لا توجد بيانات تجريبية أو حفظ محلي للمهمات؛ أعد المحاولة بعد استعادة الاتصال.</p> : null;
}
