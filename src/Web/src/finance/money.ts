/** Used only after a future documented client-side decrypt; never sends totals to the API. */
export type ExpenseAmount = { amount: string; currency: string; state: "approved" | "pending" | "rejected" };
const scales: Readonly<Record<string, number>> = { USD: 2, EUR: 2, SYP: 2 };
export function parseMinorUnits(amount: string, currency: string): bigint {
  const scale = scales[currency];
  if (scale === undefined || !/^\d{1,100}(?:\.\d{1,2})?$/.test(amount)) throw new Error("Unsupported currency or invalid exact monetary amount");
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, "0"));
}
export function formatMinorUnits(amount: bigint, currency: string): string {
  const scale = scales[currency]; if (scale === undefined || amount < 0n) throw new Error("Invalid currency or negative amount");
  const factor = 10n ** BigInt(scale);
  return `${amount / factor}.${String(amount % factor).padStart(scale, "0")}`;
}
export function aggregateExpenses(expenses: readonly ExpenseAmount[]) {
  const approved = new Map<string, bigint>(); const pending = new Map<string, bigint>();
  for (const expense of expenses) {
    const amount = parseMinorUnits(expense.amount, expense.currency);
    if (!["approved", "pending", "rejected"].includes(expense.state)) throw new Error("Invalid expense state");
    if (expense.state === "rejected") continue;
    const target = expense.state === "approved" ? approved : pending;
    target.set(expense.currency, (target.get(expense.currency) ?? 0n) + amount);
  }
  return { approved, pending };
}
