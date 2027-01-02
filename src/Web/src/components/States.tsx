import type { ReactNode } from "react";
import { AlertOctagon, Inbox, RotateCcw } from "lucide-react";
import { errorMessage } from "../api/client";
import { Skeleton } from "../ui/Skeleton";

export function Loading({ label = "جارٍ تحميل البيانات" }: { label?: string }) {
  return <div className="skeleton-card" role="status" aria-label={label}><span className="sr-only">{label}…</span><Skeleton width="35%" height={16} /><Skeleton /><Skeleton width="80%" /><Skeleton width="60%" /></div>;
}
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="state error" role="alert"><span className="empty-icon danger" aria-hidden="true"><AlertOctagon /></span><p>{errorMessage(error)}</p><button className="btn btn-secondary" onClick={retry}><RotateCcw size={16} aria-hidden="true" />إعادة المحاولة</button></div>;
}
export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="state" role="status"><span className="empty-icon" aria-hidden="true">{icon ?? <Inbox />}</span><h3>{title}</h3>{children}</div>;
}
