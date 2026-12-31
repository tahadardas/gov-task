import type { Message } from "../e2ee/types";
export type Expense = { id: string; encryptedDetails: string; state: string; revision: number; submittedBy: string };
export type ExpenseEvent = { id: string; actorId: string; fromState: string; toState: string; encryptedReason: string | null; revision: number };
export function provenApproval(expense: Expense, events: readonly ExpenseEvent[], messages: readonly Message[]): boolean {
  return events.some(event => event.toState === "approved" && event.actorId !== expense.submittedBy && event.revision <= expense.revision && messages.some(message => {
    const payload = message.payload;
    return payload.type === "expense.decision" && payload.expenseId === expense.id && payload.state === "approved" && payload.messageId === event.id && payload.expectedRevision + 1 === event.revision && message.senderUserId === event.actorId && message.senderUserId !== expense.submittedBy && message.ciphertext === event.encryptedReason && ["received", "sent"].includes(message.status);
  }));
}
