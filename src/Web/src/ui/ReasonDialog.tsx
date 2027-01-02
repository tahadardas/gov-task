import { useState } from "react";
import { Dialog } from "./Dialog";

/** Collects a reason that is encrypted on this device before it is sent (replaces window.prompt). */
export function ReasonDialog({ title, label, confirmLabel, required = true, busy, error, onSubmit, onCancel, tone = "primary" }: { title: string; label: string; confirmLabel: string; required?: boolean; busy: boolean; error?: string | null; onSubmit: (reason: string) => void; onCancel: () => void; tone?: "primary" | "danger" }) {
  const [reason, setReason] = useState("");
  const invalid = required && !reason.trim();
  return <Dialog title={title} onClose={onCancel} busy={busy} footer={<>
    <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>تراجع</button>
    <button className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`} disabled={busy || invalid} aria-busy={busy} onClick={() => onSubmit(reason.trim())}>{confirmLabel}</button>
  </>}>
    <label className="field">{label}<textarea value={reason} onChange={event => setReason(event.target.value)} rows={4} maxLength={4000} aria-invalid={invalid} /><span className="field-hint">يُشفر النص على هذا الجهاز ولا يراه الخادم.</span></label>
    {error && <p className="alert alert-danger" role="alert">{error}</p>}
  </Dialog>;
}
