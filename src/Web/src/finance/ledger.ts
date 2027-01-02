import { isRecord, type ApiClient } from "../api/client";
import { validUuid } from "../api/management";
import type { EncryptedEngine, GroupView } from "../e2ee/engine";
import type { Payload } from "../e2ee/types";
import { aggregateExpenses } from "./money";
import { provenApproval, type Expense, type ExpenseEvent } from "./proofs";

export type LedgerRow = { expense: Expense; details: Extract<Payload, { type: "expense.details" }> | null; approved: boolean; invoices: number };

/** Loads one task's sealed expense metadata and approval events, and binds them to decrypted FINANCE messages. */
export async function loadLedger(api: ApiClient, taskId: string, view: GroupView, signal?: AbortSignal): Promise<LedgerRow[]> {
  const value = await api.request(`/api/v1/tasks/${taskId}/expenses`, { signal });
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) throw new Error("Invalid expense list");
  const items = value.items.map(item => {
    if (!isRecord(item) || !validUuid(item.id) || !validUuid(item.submittedBy) || typeof item.encryptedDetails !== "string" || !["draft", "submitted", "approved", "rejected", "paid", "cancelled"].includes(item.state as string) || !Number.isSafeInteger(item.revision)) throw new Error("Invalid expense metadata");
    return item as Expense;
  });
  const events: Record<string, ExpenseEvent[]> = {};
  for (const item of items.filter(row => ["approved", "paid"].includes(row.state))) {
    const history = await api.request(`/api/v1/tasks/${taskId}/expenses/${item.id}/events`, { signal });
    if (!isRecord(history) || !Array.isArray(history.items) || history.items.length > 100) throw new Error("Approval history required");
    events[item.id] = history.items as ExpenseEvent[];
  }
  return items.map(expense => {
    const message = view.messages.find(row => row.payload.type === "expense.details" && row.payload.expenseId === expense.id && row.ciphertext === expense.encryptedDetails && row.senderUserId === expense.submittedBy);
    const details = message?.payload.type === "expense.details" ? message.payload : null;
    const invoices = view.messages.filter(row => row.payload.type === "expense.invoice" && row.payload.expenseId === expense.id).length;
    return { expense, details, invoices, approved: Boolean(details) && ["approved", "paid"].includes(expense.state) && provenApproval(expense, events[expense.id] ?? [], view.messages) };
  });
}

/**
 * Totals per currency. Invoices are evidence, never separate expenses; unverifiable approvals are
 * excluded; rejected/cancelled rows are ignored; currencies are never summed together.
 */
export function ledgerTotals(rows: readonly LedgerRow[]) {
  return aggregateExpenses(rows.filter(row => row.details && (row.approved || ["draft", "submitted"].includes(row.expense.state))).map(row => ({ amount: row.details!.amount, currency: row.details!.currency, state: row.approved ? "approved" as const : "pending" as const })));
}

export function mergeTotals(into: { approved: Map<string, bigint>; pending: Map<string, bigint> }, add: { approved: Map<string, bigint>; pending: Map<string, bigint> }) {
  for (const key of ["approved", "pending"] as const) for (const [currency, amount] of add[key]) into[key].set(currency, (into[key].get(currency) ?? 0n) + amount);
  return into;
}

/** Sequential, bounded decryption of FINANCE channels for the given tasks (never all at once). */
export async function loadLedgers(api: ApiClient, engine: EncryptedEngine, taskIds: readonly string[], onProgress?: (done: number) => void, signal?: AbortSignal) {
  const result = new Map<string, LedgerRow[] | Error>();
  for (const [index, taskId] of taskIds.entries()) {
    if (signal?.aborted) break;
    try { const view = await engine.sync(taskId, "FINANCE"); result.set(taskId, await loadLedger(api, taskId, view, signal)); }
    catch (reason) { result.set(taskId, reason instanceof Error ? reason : new Error("تعذر فك قناة المالية")); }
    onProgress?.(index + 1);
  }
  return result;
}
