import { Ban, CheckCircle2, CircleDashed, Flag, FilePen, Hourglass, PlayCircle, Send, Siren, type LucideIcon } from "lucide-react";
import { phases, priorities } from "../api/contracts";

const phaseStyle: { tone: string; icon: LucideIcon }[] = [
  { tone: "badge-info", icon: FilePen },
  { tone: "badge-warning", icon: Send },
  { tone: "badge-primary", icon: PlayCircle },
  { tone: "badge-warning", icon: Hourglass },
  { tone: "badge-success", icon: CheckCircle2 },
  { tone: "badge-outline", icon: Ban }
];

export function PhaseBadge({ phase }: { phase: number }) {
  const style = phaseStyle[phase] ?? { tone: "badge-info", icon: CircleDashed };
  const Icon = style.icon;
  return <span className={`badge ${style.tone}`}><Icon aria-hidden="true" />{phases[phase] ?? "غير معروفة"}</span>;
}

/** Urgency is independent of the task phase and is always conveyed with an icon plus text. */
export function PriorityBadge({ priority }: { priority: number }) {
  if (priority >= 3) return <span className={`badge ${priority >= 4 ? "badge-danger-solid" : "badge-danger"} urgency-flag`}>{priority >= 4 ? <Siren aria-hidden="true" /> : <Flag aria-hidden="true" />}<span>{priorities[priority]}</span><span className="sr-only">أولوية عاجلة، مستقلة عن مرحلة المهمة</span></span>;
  return <span className={`badge ${priority === 2 ? "badge-warning" : "badge-outline"}`}>{priority === 2 && <Flag aria-hidden="true" />}<span>{priorities[priority]}</span></span>;
}

export function DueLabel({ dueAt, phase, now = Date.now() }: { dueAt: string; phase: number; now?: number }) {
  const due = Date.parse(dueAt); const open = phase < 4;
  if (open && due < now) return <span className="due late"><span className="dot bad" aria-hidden="true" />متأخرة</span>;
  if (open && due - now < 24 * 3600 * 1000) return <span className="due soon"><span className="dot wait" aria-hidden="true" />خلال 24 ساعة</span>;
  return null;
}
