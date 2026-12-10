import { describe, expect, it } from "vitest";
import { RATES_TO_ILS } from "./currency.js";
import { addAccepted, addRejected, createSummary } from "./summary.js";
import type { ValidRow } from "./validation.js";

function row(
  category: string,
  amountMinor: number,
  currency: string,
): ValidRow {
  return {
    date: "2026-11-01",
    description: "x",
    category,
    amountMinor,
    currency,
  };
}

describe("summary", () => {
  it("starts empty", () => {
    expect(createSummary()).toEqual({
      totalIlsAgorot: 0,
      byCategory: {},
      acceptedCount: 0,
      rejectedCount: 0,
    });
  });

  it("adds mixed currencies and groups by category", () => {
    const summary = createSummary();
    addAccepted(summary, row("Travel", 10000, "ILS"), RATES_TO_ILS); // 100.00
    addAccepted(summary, row("Travel", 1000, "USD"), RATES_TO_ILS); // 10.00 USD = 37.00
    addAccepted(summary, row("Food", 2500, "EUR"), RATES_TO_ILS); // 25.00 EUR = 100.00
    expect(summary.totalIlsAgorot).toBe(10000 + 3700 + 10000);
    expect({ ...summary.byCategory }).toEqual({ Travel: 13700, Food: 10000 });
    expect(summary.acceptedCount).toBe(3);
  });

  it("subtracts refunds", () => {
    const summary = createSummary();
    addAccepted(summary, row("Travel", 10000, "ILS"), RATES_TO_ILS);
    addAccepted(summary, row("Travel", -2500, "ILS"), RATES_TO_ILS);
    expect(summary.totalIlsAgorot).toBe(7500);
    expect(summary.byCategory["Travel"]).toBe(7500);
  });

  it("counts rejected rows without touching the total", () => {
    const summary = createSummary();
    addRejected(summary);
    addRejected(summary);
    expect(summary.rejectedCount).toBe(2);
    expect(summary.totalIlsAgorot).toBe(0);
  });

  it("treats a category called __proto__ as a normal key", () => {
    const summary = createSummary();
    addAccepted(summary, row("__proto__", 100, "ILS"), RATES_TO_ILS);
    expect(Object.keys(summary.byCategory)).toEqual(["__proto__"]);
    expect(summary.byCategory["__proto__"]).toBe(100);
  });
});
