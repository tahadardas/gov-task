import { errorMessage } from "../api/client";
export function MutationState({ error, success }: { error: unknown; success: boolean }) {
  return error !== null ? <p className="error" role="alert">{errorMessage(error)}</p> : success ? <p role="status">اكتملت العملية؛ راجع التأكيد الخاص بها.</p> : null;
}
