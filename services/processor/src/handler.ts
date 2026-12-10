// Processes one job. All storage access goes through `ReportStore`, so this logic is tested
// without AWS (handler.test.ts) and the real AWS calls live in aws-store.ts.
import type { Readable, Writable } from "node:stream";
import {
  FILE_ERROR_MESSAGES,
  FileError,
  processRecords,
  RATES_TO_ILS,
} from "@app/shared";
import type { JobMessage, Summary } from "@app/shared";
import type { Logger } from "@app/shared/logger";
import { JsonArrayWriter } from "./json-array-writer.js";
import { readRecords } from "./records.js";

export interface RejectedUpload {
  /** Write the JSON array here. It is destroyed with an error if the upload fails. */
  stream: Writable;
  /** Resolves after `stream` was ended and the object is stored. */
  done: Promise<void>;
  /** Stops the upload and discards partial data. Never throws. */
  abort(): Promise<void>;
  key: string;
}

export interface CompletedReport {
  summary: Summary;
  rejectedKey: string;
  ratesUsed: Readonly<Record<string, number>>;
}

export interface ReportStore {
  /** Sets PROCESSING unless the report is already COMPLETED or does not exist. */
  markProcessing(reportId: string): Promise<"started" | "already_completed" | "not_found">;
  openFile(s3Key: string): Promise<Readable>;
  openRejectedUpload(reportId: string): RejectedUpload;
  /** Conditional write: returns "already_completed" if another message finished first. */
  markCompleted(reportId: string, report: CompletedReport): Promise<"saved" | "already_completed">;
  markFailed(reportId: string, errorCode: string, errorMessage: string): Promise<void>;
}

/** What the worker does with the SQS message afterwards. */
export type JobOutcome = "completed" | "failed" | "duplicate" | "not_found";

/**
 * Throws on infrastructure errors (S3, DynamoDB): the message is then not deleted, SQS
 * delivers it again, and after 3 receives it moves to the DLQ (DESIGN.md section 7).
 */
export async function handleJob(
  job: JobMessage,
  store: ReportStore,
  log: Logger,
  rates: Readonly<Record<string, number>> = RATES_TO_ILS,
): Promise<JobOutcome> {
  const { reportId } = job;

  const started = await store.markProcessing(reportId);
  if (started === "already_completed") {
    log.info({ reportId, status: "COMPLETED" }, "duplicate message skipped");
    return "duplicate";
  }
  if (started === "not_found") {
    log.error({ reportId, errorCode: "REPORT_NOT_FOUND" }, "no report for this message");
    return "not_found";
  }
  log.info({ reportId, status: "PROCESSING" }, "processing started");
  const startedAt = Date.now();

  const upload = store.openRejectedUpload(reportId);
  const writer = new JsonArrayWriter(upload.stream);
  let summary: Summary;
  try {
    const source = await store.openFile(job.s3Key);
    summary = await processRecords(readRecords(source), rates, (row) => writer.write(row));
    writer.end();
    await upload.done;
  } catch (error) {
    await upload.abort();
    if (!(error instanceof FileError)) throw error;
    await store.markFailed(reportId, error.code, FILE_ERROR_MESSAGES[error.code]);
    log.warn({ reportId, status: "FAILED", errorCode: error.code }, "report failed");
    return "failed";
  }

  const saved = await store.markCompleted(reportId, {
    summary,
    rejectedKey: upload.key,
    ratesUsed: rates,
  });
  if (saved === "already_completed") {
    log.info({ reportId, status: "COMPLETED" }, "duplicate message skipped");
    return "duplicate";
  }
  log.info(
    {
      reportId,
      status: "COMPLETED",
      acceptedCount: summary.acceptedCount,
      rejectedCount: summary.rejectedCount,
      durationMs: Date.now() - startedAt,
    },
    "report completed",
  );
  return "completed";
}
