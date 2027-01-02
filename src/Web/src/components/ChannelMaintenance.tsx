import { useState } from "react";
import { RotateCcw, ShieldAlert } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { permitted } from "../api/contracts";
import { useMutation } from "../api/resources";
import type { EncryptedEngine, GroupView } from "../e2ee/engine";
import type { Channel } from "../e2ee/types";
import { ConfirmDialog } from "../ui/Dialog";
import { MutationState } from "./MutationState";

const kindLabels: Record<string, string> = { http: "طلب", membership: "تحديث عضوية", packet: "رسالة مشفرة", task: "إنشاء مهمة", attachment: "مرفق" };
const statusLabels: Record<string, string> = { prepared: "جاهز للإرسال", uncertain: "غير مؤكد", accepted: "مقبول", rejected: "مرفوض" };

/** Reconciliation, quarantine and credential renewal for one channel (previously inline in the channel view). */
export function ChannelMaintenance({ engine, taskId, channel, view, owner, onView }: { engine: EncryptedEngine; taskId: string; channel: Channel; view: GroupView; owner: boolean; onView: (view: GroupView) => void }) {
  const { session } = useAuth(); const mutation = useMutation(); const [quarantine, setQuarantine] = useState(false);
  const canRenew = owner && permitted(session, "crypto.manage") && ["principal", "manager"].includes(session?.role ?? "") && Boolean(session && view.members.includes(session.deviceId));
  const pending = view.outbox.filter(row => row.status !== "accepted");
  if (!view.blocked && !view.quarantined && !pending.length && !canRenew) return null;
  return <div className="stack maintenance">
    {view.blocked && <div className="alert alert-danger" role="alert"><ShieldAlert size={18} aria-hidden="true" /><div className="stack-sm"><span>رُفضت حزمة في قناة {channel} لفشل التحقق من مصدرها أو محتواها. لم تُطبق أي حالة ناتجة عنها ولم يتقدم المؤشر.</span><span><button className="btn btn-danger-outline btn-sm" disabled={mutation.pending} onClick={() => setQuarantine(true)}>حجر الحزمة محلياً ومتابعة المزامنة</button></span></div></div>}
    {Boolean(view.quarantined) && <p className="alert alert-warning">حُجرت {view.quarantined} حزم محلياً؛ لا تُعامل كمحتوى مقروء ولا تُحذف من الخادم.</p>}
    {pending.length > 0 && <div className="alert alert-warning"><div className="stack-sm"><strong>عمليات مشفرة تنتظر المصالحة</strong>{pending.map(row => <span key={row.id} className="row between"><span>{kindLabels[row.kind] ?? row.kind} · {statusLabels[row.status] ?? row.status}</span>{row.status !== "rejected" && <button className="btn btn-secondary btn-sm" disabled={mutation.pending} onClick={() => void mutation.run(async () => { await engine.flush(row); onView(await engine.sync(taskId, channel)); })}><RotateCcw size={14} aria-hidden="true" />مصالحة وإعادة نفس العملية</button>}</span>)}<span className="subtle">لا يُعاد التشفير عند الشك في قبول طلب؛ تُستخدم الحزمة الأصلية ومعرّف العملية نفسه.</span></div></div>}
    {canRenew && <details className="diagnostics"><summary>تجديد شهادة الجهاز في القناة</summary><p>بعد اعتماد شهادة جديدة، انشرها كتحديث ذاتي لهذه القناة. لا تُضاف عضوية أو صلاحية كتابة.</p><button className="btn btn-secondary btn-sm" disabled={mutation.pending || Boolean(view.blocked)} onClick={() => void mutation.run(async () => { onView(await engine.renewCredential(taskId, channel)); })}>نشر الشهادة المعتمدة</button></details>}
    <MutationState error={mutation.error} success={false} />
    {quarantine && view.blocked && <ConfirmDialog title="حجر حزمة مرفوضة" confirmLabel="حجر ومتابعة" busy={mutation.pending} body="يبقى السجل المشفر محفوظاً على الخادم، ويُتجاوز هذا المؤشر على هذا الجهاز فقط دون تطبيق أي حالة تشفير. هل تؤكد؟" onCancel={() => setQuarantine(false)} onConfirm={() => void mutation.run(async () => { onView(await engine.quarantine(taskId, channel, view.blocked!.sequence)); setQuarantine(false); })} />}
  </div>;
}
