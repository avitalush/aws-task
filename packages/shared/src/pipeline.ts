// The pure core of report processing: rows in, summary and rejected rows out. No I/O.
// The input is any async list of already split rows, so a CSV reader today and an
// XLSX reader later can feed the same validation and totals (DESIGN.md section 10).
import { addAccepted, addRejected, createSummary } from "./summary.js";
import type { Summary } from "./summary.js";
import { isEmptyLine, parseHeader, validateRow } from "./validation.js";
import type { RowErrorCode } from "./validation.js";
import { ROW_ERROR_MESSAGES } from "./reports.js";
import type { FileErrorCode, RejectedRow } from "./reports.js";

export interface RowRecord {
  fields: string[];
  /** 1-based line number where the record starts (the header is line 1). */
  line: number;
}

/** Thrown when the whole file cannot be used. The report becomes FAILED with this code. */
export class FileError extends Error {
  readonly code: FileErrorCode;
  constructor(code: FileErrorCode) {
    super(code);
    this.name = "FileError";
    this.code = code;
  }
}

/**
 * Validates every row and builds the summary.
 * `onRejected` is called once per omitted row, so a huge file never needs the whole
 * list in memory. Awaiting it lets the caller apply back-pressure.
 */
export async function processRecords(
  records: AsyncIterable<RowRecord>,
  rates: Readonly<Record<string, number>>,
  onRejected: (row: RejectedRow) => void | Promise<void>,
): Promise<Summary> {
  const summary = createSummary();
  let columns: ReturnType<typeof headerColumns> | undefined;

  const reject = async (line: number, code: RowErrorCode) => {
    addRejected(summary);
    await onRejected({ line, code, reason: ROW_ERROR_MESSAGES[code] });
  };

  for await (const { fields, line } of records) {
    if (isEmptyLine(fields)) continue; // also skips blank lines before the header

    if (!columns) {
      columns = headerColumns(fields);
      continue;
    }

    const result = validateRow(fields, line, columns, rates);
    if (!result.ok) {
      await reject(line, result.code);
      continue;
    }
    try {
      addAccepted(summary, result.row, rates);
    } catch (error) {
      // An amount too large to convert exactly is an invalid amount, not a failed report.
      if (error instanceof Error && error.message === "AMOUNT_TOO_LARGE") {
        await reject(line, "INVALID_AMOUNT");
        continue;
      }
      throw error;
    }
  }

  if (!columns) throw new FileError("MISSING_COLUMNS"); // empty file
  return summary;
}

function headerColumns(fields: string[]) {
  const header = parseHeader(fields);
  if (!header.ok) throw new FileError("MISSING_COLUMNS");
  return header.columns;
}
