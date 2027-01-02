import { CheckCircle2, OctagonAlert } from "lucide-react";
import { errorMessage } from "../api/client";
export function MutationState({ error, success }: { error: unknown; success: boolean }) {
  return error !== null ? <p className="alert alert-danger" role="alert"><OctagonAlert size={18} aria-hidden="true" /><span>{errorMessage(error)}</span></p> : success ? <p className="alert alert-success" role="status"><CheckCircle2 size={18} aria-hidden="true" /><span>اكتملت العملية بنجاح.</span></p> : null;
}
