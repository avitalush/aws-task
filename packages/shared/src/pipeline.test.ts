import { describe, expect, it } from "vitest";
import { FileError, processRecords } from "./pipeline.js";
import type { RowRecord } from "./pipeline.js";
import { RATES_TO_ILS } from "./currency.js";
import type { RejectedRow } from "./reports.js";

const HEADER = ["date", "description", "category", "amount", "currency"];

/** Builds records the way a reader would: one record per line, starting at line 1. */
async function* records(rows: string[][]): AsyncGenerator<RowRecord> {
  let line = 1;
  for (const fields of rows) yield { fields, line: line++ };
}

async function run(rows: string[][]) {
  const rejected: RejectedRow[] = [];
  const summary = await processRecords(records(rows), RATES_TO_ILS, (row) => {
    rejected.push(row);
  });
  return { summary, rejected };
}

describe("processRecords", () => {
  it("summarises accepted rows and lists rejected rows with line and reason", async () => {
    const { summary, rejected } = await run([
      HEADER,
      ["2026-11-01", "Flight", "Travel", "1,200.50", "ILS"], // line 2: ok
      ["2026-11-02", "Taxi", " taxi ", "10.00", "USD"], // line 3: 37.00 ILS
      ["2026-13-01", "Lunch", "Food", "10", "ILS"], // line 4: bad date
      ["2026-11-03", "Hotel", "Travel", "99.999", "EUR"], // line 5: bad amount
      ["2026-11-04", "Train", "Travel", "5", "GBP"], // line 6: bad currency
      ["2026-11-05", "Refund", "Travel", "-100.00", "ILS"], // line 7: refund
      ["2026-11-06", "Short"], // line 8: wrong column count
    ]);

    expect(summary.acceptedCount).toBe(3);
    expect(summary.rejectedCount).toBe(4);
    expect(summary.totalIlsAgorot).toBe(120050 + 3700 - 10000);
    expect({ ...summary.byCategory }).toEqual({ Travel: 120050 - 10000, Taxi: 3700 });
    expect(rejected.map((r) => [r.line, r.code])).toEqual([
      [4, "INVALID_DATE"],
      [5, "INVALID_AMOUNT"],
      [6, "UNSUPPORTED_CURRENCY"],
      [8, "WRONG_COLUMN_COUNT"],
    ]);
    expect(rejected.every((r) => r.reason.length > 0)).toBe(true);
  });

  it("skips empty lines without counting them, and keeps line numbers", async () => {
    const { summary, rejected } = await run([
      [""], // blank line before the header
      HEADER, // line 2
      [""], // line 3: skipped
      ["2026-11-01", "Lunch", "Food", "10", "ILS"], // line 4
      ["", "", "", "", ""], // line 5: only separators, skipped
      ["bad", "Lunch", "Food", "10", "ILS"], // line 6
    ]);
    expect(summary.acceptedCount).toBe(1);
    expect(summary.rejectedCount).toBe(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.line).toBe(6);
  });

  it("accepts duplicate rows", async () => {
    const row = ["2026-11-01", "Lunch", "Food", "10", "ILS"];
    const { summary } = await run([HEADER, row, row]);
    expect(summary.acceptedCount).toBe(2);
    expect(summary.totalIlsAgorot).toBe(2000);
  });

  it("completes with zero rows when there is only a header", async () => {
    const { summary, rejected } = await run([HEADER]);
    expect(summary.acceptedCount).toBe(0);
    expect(summary.totalIlsAgorot).toBe(0);
    expect(rejected).toEqual([]);
  });

  it("rejects an amount too large to convert, instead of failing the report", async () => {
    const { summary, rejected } = await run([
      HEADER,
      ["2026-11-01", "Huge", "Food", "90000000000000.00", "USD"],
      ["2026-11-01", "Lunch", "Food", "10", "ILS"],
    ]);
    expect(summary.acceptedCount).toBe(1);
    expect(rejected.map((r) => [r.line, r.code])).toEqual([[2, "INVALID_AMOUNT"]]);
  });

  it("fails with MISSING_COLUMNS when the header is wrong", async () => {
    await expect(run([["date", "amount"]])).rejects.toMatchObject({
      name: "FileError",
      code: "MISSING_COLUMNS",
    });
  });

  it("fails with MISSING_COLUMNS for an empty file", async () => {
    await expect(run([])).rejects.toBeInstanceOf(FileError);
    await expect(run([[""], [""]])).rejects.toMatchObject({ code: "MISSING_COLUMNS" });
  });

  it("waits for onRejected, so the caller can apply back-pressure", async () => {
    const order: string[] = [];
    await processRecords(
      records([HEADER, ["bad", "x", "y", "1", "ILS"], ["bad", "x", "y", "1", "ILS"]]),
      RATES_TO_ILS,
      async (row) => {
        order.push(`start ${row.line}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end ${row.line}`);
      },
    );
    expect(order).toEqual(["start 2", "end 2", "start 3", "end 3"]);
  });

  it("propagates unexpected errors from the record source", async () => {
    async function* broken(): AsyncGenerator<RowRecord> {
      yield { fields: HEADER, line: 1 };
      throw new Error("SOURCE_BROKE");
    }
    await expect(processRecords(broken(), RATES_TO_ILS, () => {})).rejects.toThrow(
      "SOURCE_BROKE",
    );
  });
});
