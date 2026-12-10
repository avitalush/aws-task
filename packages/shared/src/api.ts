// API response shapes shared by upload-api and web (types only, no runtime code).
import type { ReportStatus } from "./reports.js";

/** Every error on every route (DESIGN.md section 4). */
export interface ApiError {
  error: { code: string; message: string };
}

/** `GET /reports` returns an array of these, newest first. */
export interface ReportListItem {
  reportId: string;
  fileName: string;
  status: ReportStatus;
  createdAt: string;
}

/** `GET /reports/:id`. The result fields exist only when the report is COMPLETED. */
export interface ReportDetails extends ReportListItem {
  updatedAt: string;
  /** Integer agorot. The UI divides by 100 only to display. */
  totalIlsAgorot?: number;
  /** Category -> integer agorot. */
  byCategory?: Record<string, number>;
  acceptedCount?: number;
  rejectedCount?: number;
  ratesUsed?: Record<string, number>;
  /** Present when the report is FAILED. */
  errorCode?: string;
  errorMessage?: string;
}

/** `POST /reports` answer, status 202. */
export interface UploadAccepted {
  reportId: string;
  status: "QUEUED";
}
