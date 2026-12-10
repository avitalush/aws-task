// Logger for all services. The rule is to never write personal data (DESIGN.md section 6):
// only reportId, status, counts, line numbers, error codes and durations are logged.
// `redact` is a safety net for a field added by mistake, not the main protection.
import { pino } from "pino";
import type { DestinationStream, Logger } from "pino";

export type { Logger };

const SENSITIVE_FIELDS = [
  "description",
  "fileName",
  "filename",
  "fields",
  "row",
  "body",
  "req.body",
  "req.headers.authorization",
  "*.description",
  "*.fileName",
  "*.fields",
  "*.row",
];

export function createLogger(service: string, destination?: DestinationStream): Logger {
  return pino(
    {
      name: service,
      level: process.env["LOG_LEVEL"] || "info",
      redact: { paths: SENSITIVE_FIELDS, censor: "[REDACTED]" },
    },
    destination,
  );
}

/**
 * A short code that is safe to log for any error. Library messages are never used:
 * a CSV parser or SDK message can contain the raw line or request details.
 */
export function errorCode(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]+$/.test(code)) return code;
    if (error.name && error.name !== "Error") return error.name;
  }
  return "UNEXPECTED_ERROR";
}
