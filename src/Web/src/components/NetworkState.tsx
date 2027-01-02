import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
export function NetworkState() {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return offline ? <p className="alert alert-danger" role="status"><WifiOff size={18} aria-hidden="true" /><span>الجهاز غير متصل بالشبكة. الرسائل المشفرة المنتظرة تبقى في صندوق الإرسال المشفّر وتُزامن بعد عودة الاتصال؛ لا تُعرض بيانات تجريبية.</span></p> : null;
}
