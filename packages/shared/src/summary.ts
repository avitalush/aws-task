import { toIlsAgorot } from "./currency.js";
import type { ValidRow } from "./validation.js";

/** Running totals for one report. All money is integer agorot. Built one row at a time (streaming). */
export interface Summary {
  totalIlsAgorot: number;
  /** Category -> total in agorot. No prototype, so a category called "__proto__" is just a key. */
  byCategory: Record<string, number>;
  acceptedCount: number;
  rejectedCount: number;
}

export function createSummary(): Summary {
  return {
    totalIlsAgorot: 0,
    byCategory: Object.create(null) as Record<string, number>,
    acceptedCount: 0,
    rejectedCount: 0,
  };
}

/** Adds one accepted row. Mutates `summary`: it is called once per row of a file up to 50 MB. */
export function addAccepted(
  summary: Summary,
  row: ValidRow,
  rates: Readonly<Record<string, number>>,
): void {
  const ils = toIlsAgorot(row.amountMinor, row.currency, rates);
  summary.totalIlsAgorot += ils;
  summary.byCategory[row.category] =
    (summary.byCategory[row.category] ?? 0) + ils;
  summary.acceptedCount += 1;
}

export function addRejected(summary: Summary): void {
  summary.rejectedCount += 1;
}
