import { describe, expect, it } from "vitest";
import { RATES_TO_ILS, toIlsAgorot } from "./currency.js";

describe("toIlsAgorot", () => {
  const cases: [string, number, string, number][] = [
    ["ILS is unchanged", 12345, "ILS", 12345],
    ["USD", 1000, "USD", 3700],
    ["EUR", 1000, "EUR", 4000],
    ["refund mirrors the expense", -1000, "USD", -3700],
    ["zero", 0, "USD", 0],
    ["rounds up above half (3.7 -> 4)", 1, "USD", 4],
    ["rounds down below half (11.1 -> 11)", 3, "USD", 11],
    ["negative rounds the same way (-11.1 -> -11)", -3, "USD", -11],
  ];

  it.each(cases)("%s", (_name, amountMinor, currency, expected) => {
    expect(toIlsAgorot(amountMinor, currency, RATES_TO_ILS)).toBe(expected);
  });

  it("rounds exact halves away from zero, for expenses and refunds alike", () => {
    const rates = { USD: 0.5 };
    expect(toIlsAgorot(1, "USD", rates)).toBe(1); // 0.5 -> 1
    expect(toIlsAgorot(-1, "USD", rates)).toBe(-1); // -0.5 -> -1
    expect(toIlsAgorot(3, "USD", rates)).toBe(2); // 1.5 -> 2
  });

  it("has no floating-point drift on typical amounts", () => {
    // 0.1 + 0.2 style errors: 1,200.50 USD x 3.70 = 4,441.85 ILS exactly
    expect(toIlsAgorot(120050, "USD", RATES_TO_ILS)).toBe(444185);
  });

  it("throws for a currency without a rate", () => {
    expect(() => toIlsAgorot(100, "GBP", RATES_TO_ILS)).toThrow(
      "NO_RATE_FOR_CURRENCY",
    );
  });

  it("throws instead of losing precision on a huge amount", () => {
    expect(() =>
      toIlsAgorot(Number.MAX_SAFE_INTEGER, "USD", RATES_TO_ILS),
    ).toThrow("AMOUNT_TOO_LARGE");
  });
});
