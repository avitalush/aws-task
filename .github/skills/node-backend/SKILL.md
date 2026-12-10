---
name: node-backend
description: Use when writing or changing Node.js and TypeScript code in services/upload-api, services/processor or packages/shared. Covers layout, error format, logging, streaming and idempotency.
---

# Node backend

## Conventions

- Node.js 22, TypeScript, ESM (`import`, explicit `.js` extensions in relative imports).
- Small functions, no abstractions that are not needed now.
- Business logic (parsing, validation, currency conversion, totals) lives in `packages/shared` as pure functions. AWS calls stay at the edges (the service entry points).
- Config (endpoints, bucket and queue names, rates) comes from `packages/shared` config, read from environment variables. No secrets in code.

## upload-api

- Express. Routes: `POST /reports`, `GET /reports`, `GET /reports/:id`, `GET /reports/:id/rejected`, `GET /health`.
- `POST /reports` returns `202 { reportId, status: "QUEUED" }` as soon as the file is stored. It never parses content.
- Stream the upload to S3. Do not buffer the file. Limit: 60 MB, then `413`. Extension must be `.csv`, otherwise `400 UNSUPPORTED_FILE_TYPE`.
- Order: store in S3, write the report item (`QUEUED`), send the SQS message. If a dependency fails, return `503` and mark an existing record `FAILED`.

## processor

- Long-poll SQS, stream the CSV from S3, validate each row, write `rejected.json` to S3 and the summary to DynamoDB.
- Idempotent: the same message can arrive twice. The final write is conditional (`status <> COMPLETED`). A duplicate is skipped and the message is deleted.
- Money is integer agorot and cents. Never use floats for totals.
- Delete the SQS message only after the result is written. A failing message goes back to the queue and reaches the DLQ after 3 receives.

## Errors

- API error format on every route: `{ "error": { "code": "STRING", "message": "human readable text" } }`.
- Never swallow an error. Log it (code only) and set a status the user can see (`FAILED` with `errorCode` and `errorMessage`).
- Library errors (for example from the CSV parser) can contain raw lines. Log the error code, never the library message.

## Logging

- `pino` (once approved). Allowed fields: `reportId`, `status`, row numbers, counts, error codes, durations.
- Never log: row content, descriptions, amounts per row, file names, request bodies, names.
