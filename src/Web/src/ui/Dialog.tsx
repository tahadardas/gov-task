import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";

export function Dialog({ title, onClose, children, footer, size = "md", busy = false }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: "md" | "lg"; busy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>(".dialog-body input:not([type=hidden]):not(:disabled),.dialog-body textarea:not(:disabled),.dialog-body select:not(:disabled)") ?? ref.current?.querySelector<HTMLElement>(".dialog-foot button:not(:disabled)");
    (first ?? ref.current)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); onClose(); }
      if (event.key !== "Tab" || !ref.current) return;
      const focusable = [...ref.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex='-1'])")];
      if (!focusable.length) return;
      const [head, tail] = [focusable[0], focusable[focusable.length - 1]];
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus(); }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus?.(); };
  }, [busy, onClose]);
  const body = <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={ref} className={`dialog ${size === "lg" ? "dialog-lg" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <header className="dialog-head"><h2 id={titleId}>{title}</h2><button data-dialog-close className="btn btn-ghost btn-icon" onClick={onClose} disabled={busy} aria-label="إغلاق"><X size={18} /></button></header>
      <div className="dialog-body">{children}</div>
      {footer && <footer className="dialog-foot">{footer}</footer>}
    </div>
  </div>;
  return typeof document === "undefined" ? body : createPortal(body, document.body);
}

export function ConfirmDialog({ title, body, confirmLabel, tone = "danger", busy = false, onConfirm, onCancel }: { title: string; body: ReactNode; confirmLabel: string; tone?: "danger" | "primary"; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <Dialog title={title} onClose={onCancel} busy={busy} footer={<>
    <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>تراجع</button>
    <button className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`} onClick={onConfirm} disabled={busy} aria-busy={busy}>{confirmLabel}</button>
  </>}>
    <div className={`alert ${tone === "danger" ? "alert-danger" : "alert-warning"}`}><AlertTriangle size={18} aria-hidden="true" /><div>{body}</div></div>
  </Dialog>;
}
