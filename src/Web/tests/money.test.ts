import { describe, expect, it } from "vitest";
import { aggregateExpenses, formatMinorUnits, parseMinorUnits } from "../src/finance/money";
describe("exact client-only money", () => {
  it("acceptance: approved 80/20/15 USD gives 115 USD, pending 40 EUR stays separate", () => {
    const totals = aggregateExpenses([{ amount: "80", currency: "USD", state: "approved" }, { amount: "20", currency: "USD", state: "approved" }, { amount: "15", currency: "USD", state: "approved" }, { amount: "40", currency: "EUR", state: "pending" }]);
    expect(totals.approved).toEqual(new Map([["USD", 11500n]])); expect(totals.pending).toEqual(new Map([["EUR", 4000n]]));
    expect(formatMinorUnits(totals.approved.get("USD")!, "USD")).toBe("115.00");
  });
  it("uses BigInt beyond Number precision and never adds binary floating point", () => { expect(parseMinorUnits("9007199254740993.01", "USD")).toBe(900719925474099301n); const totals = aggregateExpenses([{ amount: "0.10", currency: "USD", state: "approved" }, { amount: "0.20", currency: "USD", state: "approved" }]); expect(totals.approved.get("USD")).toBe(30n); });
  it("does not mix currencies, pending or rejected amounts with approved totals", () => { const totals = aggregateExpenses([{ amount: "1", currency: "USD", state: "approved" }, { amount: "2", currency: "EUR", state: "approved" }, { amount: "3", currency: "USD", state: "pending" }, { amount: "100", currency: "USD", state: "rejected" }]); expect(totals.approved).toEqual(new Map([["USD", 100n], ["EUR", 200n]])); expect(totals.pending.get("USD")).toBe(300n); });
  it.each(["1.001", "1e3", "-1", "NaN", "Infinity", "1,000", "", " 1", ".5"])("rejects inexact or ambiguous amount %s", amount => { expect(() => parseMinorUnits(amount, "USD")).toThrow(); });
  it("rejects unsupported currency instead of guessing precision or FX", () => { expect(() => parseMinorUnits("1", "UNKNOWN")).toThrow(); expect(() => formatMinorUnits(-1n, "USD")).toThrow(); });
});
