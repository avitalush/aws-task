// Contracts shared by upload-api, processor and web: statuses, error codes, job message, S3 keys.
import type { RowErrorCode } from "./validation.js";

export type ReportStatus = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

/** File-level errors: the whole report is FAILED (DESIGN.md section 5). */
export type FileErrorCode = "NOT_A_CSV" | "MISSING_COLUMNS";

export const FILE_ERROR_MESSAGES: Readonly<Record<FileErrorCode, string>> = {
  NOT_A_CSV: "The file could not be read as a CSV file.",
  MISSING_COLUMNS:
    "The header row must contain the columns: date, description, category, amount, currency.",
};

export const ROW_ERROR_MESSAGES: Readonly<Record<RowErrorCode, string>> = {
  INVALID_DATE: "The date is not a valid date in the format YYYY-MM-DD.",
  UNSUPPORTED_CURRENCY:
    "The currency is not supported. Supported: ILS, USD, EUR.",
  INVALID_AMOUNT:
    "The amount is not a valid number with at most 2 decimal places.",
  WRONG_COLUMN_COUNT:
    "The row has a different number of columns than the header.",
};

/** One omitted row, as stored in results/{reportId}/rejected.json and returned by the API. */
export interface RejectedRow {
  /** 1-based line number in the file (the header is line 1). */
  line: number;
  code: RowErrorCode;
  reason: string;
}

/** The SQS message sent by upload-api and consumed by processor. */
export interface JobMessage {
  reportId: string;
  s3Key: string;
}

const REPORT_ID = /^[A-Za-z0-9-]{1,64}$/;

export const isReportId = (value: string): boolean => REPORT_ID.test(value);

export const uploadKey = (reportId: string): string =>
  `uploads/${reportId}.csv`;
export const rejectedKey = (reportId: string): string =>
  `results/${reportId}/rejected.json`;

/** Returns the job, or null if the body is not a valid job message. Never throws. */
export function parseJobMessage(body: string | undefined): JobMessage | null {
  if (body === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { reportId, s3Key } = value as Record<string, unknown>;
  if (typeof reportId !== "string" || !REPORT_ID.test(reportId)) return null;
  if (typeof s3Key !== "string" || !s3Key.startsWith("uploads/")) return null;
  return { reportId, s3Key };
}
