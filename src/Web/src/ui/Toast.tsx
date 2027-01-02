import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Info, OctagonAlert, X } from "lucide-react";

export type ToastTone = "success" | "danger" | "info";
type Toast = { id: number; tone: ToastTone; text: string };
const ToastContext = createContext<(text: string, tone?: ToastTone) => void>(() => {});
const icons = { success: CheckCircle2, danger: OctagonAlert, info: Info };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems(list => list.filter(item => item.id !== id)), []);
  const push = useCallback((text: string, tone: ToastTone = "success") => {
    const id = next.current++;
    setItems(list => [...list.slice(-3), { id, tone, text }]);
    window.setTimeout(() => dismiss(id), tone === "danger" ? 8000 : 4500);
  }, [dismiss]);
  return <ToastContext.Provider value={push}>
    {children}
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {items.map(item => { const Icon = icons[item.tone]; return <div key={item.id} className={`toast toast-${item.tone}`} role={item.tone === "danger" ? "alert" : "status"}>
        <Icon size={18} aria-hidden="true" /><span className="grow">{item.text}</span>
        <button className="btn btn-ghost btn-icon btn-sm" onClick={() => dismiss(item.id)} aria-label="إغلاق الإشعار"><X size={16} /></button>
      </div>; })}
    </div>
  </ToastContext.Provider>;
}

export const useToast = () => useContext(ToastContext);
