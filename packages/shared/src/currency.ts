// Fixed treasury rates for now (DESIGN.md section 5). Saved on every report as `ratesUsed`.
export const RATES_TO_ILS: Readonly<Record<string, number>> = {
  USD: 3.7,
  EUR: 4.0,
};

const BASE_CURRENCY = "ILS";
// Rates are used as integers (rate x 10,000) so the multiplication has no floating-point error.
const RATE_SCALE = 10_000;

/**
 * Converts integer minor units (cents or agorot) to integer agorot.
 * Rounds half away from zero, so a refund is the exact mirror of an expense.
 * Throws if the currency has no rate: validation must reject such rows before this is called.
 */
export function toIlsAgorot(
  amountMinor: number,
  currency: string,
  rates: Readonly<Record<string, number>>,
): number {
  if (currency === BASE_CURRENCY) return amountMinor;
  if (!Object.hasOwn(rates, currency)) throw new Error("NO_RATE_FOR_CURRENCY");

  const scaledRate = Math.round(rates[currency]! * RATE_SCALE);
  const scaled = amountMinor * scaledRate;
  if (!Number.isSafeInteger(scaled)) throw new Error("AMOUNT_TOO_LARGE");

  const rounded = Math.round(Math.abs(scaled) / RATE_SCALE);
  return scaled < 0 ? -rounded : rounded;
}
