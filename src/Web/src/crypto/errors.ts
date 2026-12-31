export class CryptoOperationError extends Error {
  constructor(public readonly code: string) { super("Encrypted operation rejected"); }
}
export function cryptoErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/principal|authentication|session/i.test(message)) return "session_required";
  if (/authority|fingerprint|pin|certificate|enrollment/i.test(message)) return "trust_required";
  if (/pending|reconcile|different plaintext|different file/i.test(message)) return "pending_write";
  if (/welcome|membership|removed|revoked/i.test(message)) return "membership_required";
  if (/epoch|cursor gap/i.test(message)) return "stale_epoch";
  if (/storage|quota|too large|limit|bound/i.test(message)) return "storage_limit";
  return "crypto_rejected";
}
