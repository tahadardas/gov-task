import { ApiError } from "../api/client";

// Retaining an already verified snapshot never authorizes a new write. The
// engine still checks current membership/epoch and reconciles durable outboxes.
export function retainVerifiedSnapshot(reason: unknown): boolean {
  return reason instanceof ApiError && (reason.status === 429 || reason.status >= 500)
    || reason instanceof TypeError;
}
