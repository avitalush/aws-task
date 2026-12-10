// What upload-api needs from storage. app.ts only knows this interface, so the routes are tested
// without AWS (app.test.ts) and the real AWS calls live in aws-store.ts.
import type { Readable } from "node:stream";
import type { JobMessage, ReportDetails, ReportListItem } from "@app/shared";

export interface NewReport {
  reportId: string;
  fileName: string;
  s3Key: string;
  createdAt: string;
}

export interface ApiStore {
  /** Streams the upload into S3. Rejects if the stream is destroyed or S3 fails. */
  saveUpload(reportId: string, body: Readable): Promise<void>;
  /** Writes the report record with status QUEUED. */
  createReport(report: NewReport): Promise<void>;
  enqueue(job: JobMessage): Promise<void>;
  /** Never overwrites a COMPLETED report. */
  markFailed(
    reportId: string,
    errorCode: string,
    errorMessage: string,
  ): Promise<void>;
  getReport(reportId: string): Promise<ReportDetails | undefined>;
  /** Newest first. */
  listReports(): Promise<ReportListItem[]>;
  /** The rejected.json object as a stream, or null if it does not exist. */
  openRejected(reportId: string): Promise<Readable | null>;
}
