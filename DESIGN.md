# DESIGN.md

> Status: v1, written before any application code. Section 9 is filled at the end.

## 1. The problem in my own words

Employees upload expense reports as CSV files. Each file is processed in the background,
and for every report the user can see its status, the total in ILS, a breakdown by
category, and the rows that were left out with the reason.

What matters most, by stakeholder:

- **Finance manager:** correct totals, exact list of rejected rows and why, and no
  waiting while a large (up to 50 MB) file is processed.
- **Platform lead:** receiving uploads and processing them are separate services that
  deploy and scale independently. Only S3, SQS and DynamoDB.
- **Support:** "what happened to my report?" is answerable from the UI and the report
  status, without reading code. Restarts and duplicate messages must not break results.
- **Security:** no employee names or personal details in logs.

### How I read "nobody staring at a spinner"

The upload request returns as soon as the file is stored, before any processing.
Processing runs in a separate worker. The user sees the report in a list with its status,
can keep working or upload more files, and the status updates by itself. The file is
read as a stream, so a 50 MB file does not need 50 MB of memory.

### What is unclear in the brief, and my assumptions

| Question I would ask                                   | Assumption for now                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Who may see which reports?                             | Authentication is out of scope, so there is no user identity: all reports are visible to everyone. In production: SSO and an `ownerId` on every report |
| Is a negative amount a refund or an error?             | Refund: accepted, reduces the total                                                                                                                    |
| Are two identical rows a mistake?                      | Accepted. Duplicate detection is next quarter's feature                                                                                                |
| Which date formats are valid?                          | Only ISO `YYYY-MM-DD`. `15/11/2026` could be DD/MM or MM/DD in other files                                                                             |
| Currencies without a rate (GBP)?                       | Row rejected: `UNSUPPORTED_CURRENCY`                                                                                                                   |
| When treasury rates arrive, should old reports change? | No. The rates used are stored on each report                                                                                                           |
| A row with no category?                                | Accepted as `Uncategorized`, so the total stays correct                                                                                                |
| Retention of files and results?                        | Kept for now; a production decision                                                                                                                    |

## 2. Architecture

```
Browser (React)
  │ POST /reports (one request per file)     GET /reports, GET /reports/:id (polling)
  ▼
upload-api ──► S3        uploads/{reportId}.csv
           ──► DynamoDB  Reports item, status QUEUED
           ──► SQS       report-jobs: { reportId, s3Key }
                              │
                              ▼
                processor (worker), DLQ after 3 failed receives
                  ├─ streams the file from S3, validates every row
                  ├─► S3        results/{reportId}/rejected.json
                  └─► DynamoDB  totals, breakdown, counts, status COMPLETED / FAILED
```

| Component                      | Responsibility                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **web** (React + Vite)         | Upload one or more CSV files, list of reports with status, report details                                    |
| **upload-api** (Node, Express) | Accept files, store them, create the report, enqueue a job, serve status and results. Does not parse content |
| **processor** (Node)           | Consume jobs, parse and validate, convert to ILS, write results. No public API                               |
| **shared** package             | Types, config (rates, endpoints), logger, validation as pure functions                                       |
| **Moto** (pinned image)        | Emulates S3, SQS and DynamoDB in one container, no account or token                                          |
| **init** step                  | Creates bucket, queue, DLQ and table, so `docker compose up --build` is the only command                     |

### Why the file is processed on the server, not in the browser

A 50 MB file would freeze the browser tab; the brief requires a separate processing
service that scales on its own; money totals must not be computed by the client; and the
result must be stored so support can look at it later.

### Why the original file is kept in S3

- **Hand-off between services:** an SQS message is limited to 256 KB, so the file cannot
  travel in the message. The message carries only the S3 key.
- **Retries:** if the worker crashes, the message returns to the queue and the worker
  reads the same file again.
- **Support:** the original file is the evidence when someone asks why a row was rejected.
- **Future analysis:** a second analysis (duplicates) can read the same file without a
  new upload.
- DynamoDB items are limited to 400 KB, so DynamoDB holds report metadata and the summary,
  not files and not long lists of rejected rows.

### Multiple files

The UI lets the user pick several files. It sends one request per file, so each file
becomes its own report and its own SQS message. A broken file never affects the others,
and several workers can process files in parallel.

### Alternatives considered and rejected

- **One service doing upload and processing:** violates independent deploy and scale, and
  a large file would block the API.
- **A separate users service / login:** authentication is out of scope; it would be
  over-engineering for this exercise.
- **Presigned URL upload directly to S3:** the right choice in production for large files,
  but locally the signed host (`moto:5000` inside Docker) is not the host the browser
  reaches. The API streams the upload to S3 instead (`@aws-sdk/lib-storage`).
- **S3 event notifications → SQS:** production-like, but more emulator setup risk in
  3 hours. The API sends the message explicitly.
- **WebSocket / SSE for progress:** polling every 2 seconds is enough for an internal tool
  and keeps the API stateless.

## 3. Decisions where the brief was open

| Topic                 | Options                         | Choice                                   | Reason                                                                         |
| --------------------- | ------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| User identity         | ID number / localStorage / none | None, all reports visible                | Out of scope; an ID number is itself personal data                             |
| Where results live    | DynamoDB / S3 / both            | Summary in DynamoDB, rejected rows in S3 | 400 KB item limit                                                              |
| Progress              | Polling / WebSocket / SSE       | Polling until a final status             | Simple, stateless                                                              |
| Money math            | Floats / integer minor units    | Integer agorot and cents                 | No floating-point rounding in totals                                           |
| Parsing               | Load whole file / stream        | Stream with `csv-parse`                  | Constant memory for 50 MB                                                      |
| Listing reports       | Scan / GSI                      | Scan                                     | Small data here; GSI on `createdAt` in production                              |
| Duplicate SQS message | Ignore / conditional write      | Conditional final write                  | SQS delivers at least once                                                     |
| File type check       | Extension only / content        | Both                                     | `.csv` in browser and API for quick feedback; content checked by the processor |

## 4. API, messages and data

### API

| Route                                     | Result                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `POST /reports` (multipart, field `file`) | `202 { reportId, status: "QUEUED" }`                                                |
| `GET /reports`                            | List: reportId, fileName, status, createdAt                                         |
| `GET /reports/:id`                        | status, totalIls, byCategory, acceptedCount, rejectedCount, errorCode, errorMessage |
| `GET /reports/:id/rejected`               | `[{ line, reason }]`                                                                |
| `GET /health`                             | `200`                                                                               |

Errors on every route: `{ "error": { "code": "STRING", "message": "human readable text" } }`

### SQS message

`{ "reportId": "...", "s3Key": "uploads/....csv" }` (version field added if the format changes)

### Report lifecycle

`QUEUED → PROCESSING → COMPLETED | FAILED`

- `COMPLETED` may include rejected rows: a few bad rows never block a report.
- `FAILED` always has an error code and a message the user and support can read.

### DynamoDB table `Reports` (key: `reportId`)

`reportId, fileName, status, createdAt, updatedAt, s3Key, totalIlsAgorot, byCategory (map),
acceptedCount, rejectedCount, rejectedKey, ratesUsed, errorCode, errorMessage`

## 5. Validation rules

**File level** (report `FAILED`): the file is not readable as CSV, or the header is missing
any of `date, description, category, amount, currency` (case-insensitive, trimmed, BOM removed).

**Row level** (row rejected, report continues):

| Case (from the sample)  | Decision                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `2026-13-01`            | Rejected: `INVALID_DATE`                                                           |
| `15/11/2026`            | Rejected: `INVALID_DATE` (ISO only, see assumptions)                               |
| `GBP`                   | Rejected: `UNSUPPORTED_CURRENCY`                                                   |
| `99.999`                | Rejected: `INVALID_AMOUNT` (more than 2 decimals is ambiguous)                     |
| Wrong number of columns | Rejected: `WRONG_COLUMN_COUNT`                                                     |
| `"1,200.50"`            | Accepted: thousands separator removed                                              |
| `ils`, `Taxi`, `travel` | Accepted: trimmed, currency upper-cased, category normalized (`travel` = `Travel`) |
| `-12.00`                | Accepted as refund                                                                 |
| Empty category          | Accepted as `Uncategorized`                                                        |
| Duplicate rows          | Accepted                                                                           |
| Empty lines             | Skipped, not counted                                                               |

Rates come from config (`USD = 3.70`, `EUR = 4.00`) and are saved on the report as `ratesUsed`.

**Conversion and rounding:** each accepted row is converted to integer agorot and rounded
half away from zero, then added to the total and to its category. So the category totals
always add up exactly to the report total, and a refund is the exact mirror of an expense.
If a row has several problems, only the first one is reported, in this order: column
count, date, amount, currency.

## 6. Logging and personal data

The rule is not to hide personal data in logs but never to write it:

- Logs contain only: reportId, status, counts, line numbers, error codes, durations.
- Never logged: row content, descriptions, amounts per row, **file names** (a file name
  can contain an employee's name, e.g. `avital_cohen_nov.csv`).
- Errors from libraries (e.g. the CSV parser) can include the raw line in their message,
  so only the error code is logged, not the full message.
- HTTP request bodies are not logged.
- `pino` `redact` on known sensitive fields as a safety net, not as the main protection.

Rejected rows are shown to the user in the UI (that is the requirement); they live in S3,
not in logs.

## 7. Failure modes

| What can go wrong                             | Handling                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| File is not a CSV / header is wrong           | Report `FAILED` with `NOT_A_CSV` / `MISSING_COLUMNS`                                               |
| Same message delivered twice                  | Final write is conditional (`status <> COMPLETED`); the duplicate is skipped and deleted           |
| Worker or container restarts mid-file         | Message becomes visible again and is retried; processing is deterministic, results are overwritten |
| A message keeps failing                       | Moved to the DLQ after 3 receives                                                                  |
| S3 / DynamoDB / SQS unavailable during upload | API returns `503` in the error format; if the report record exists it is marked `FAILED`           |
| File larger than 60 MB                        | API returns `413`                                                                                  |
| Wrong file extension                          | API returns `400` `UNSUPPORTED_FILE_TYPE`                                                          |

**Consciously not handled:** a report whose message ended in the DLQ stays `PROCESSING`
(production: DLQ alarm and a reconciliation job that marks old `PROCESSING` reports);
no virus scanning; no retention or deletion.

## 8. Cut or postponed

- Progress percentage during processing (status only).
- Pagination of reports and rejected rows.
- Download of rejected rows as CSV.
- Retry button for failed reports.
- "My reports" per user (needs identity).

## 9. Production and scale

**On real AWS:** presigned uploads directly to S3; S3 event notifications to SQS; both
services on ECS Fargate (or Lambda for the processor), scaled independently, the processor
on queue depth; IAM roles instead of keys; CloudWatch alarms on the DLQ and on the age of
the oldest message; SSO and `ownerId`; rates from the treasury system, saved per report;
encryption at rest and S3 lifecycle rules for retention.

**At 100× volume:** more processor instances (the queue already decouples them); a GSI on
`createdAt` instead of Scan; pagination everywhere; very large files split into chunks
processed in parallel.

## 10. Extension question (not implemented)

**Excel (.xlsx):** validation works on rows, not on CSV text. I would add a "row source"
interface (CSV reader, XLSX reader) so validation and totals stay the same. The harder
part: XLSX is a zip file and is hard to stream, so memory needs care for large files.

**Second analysis (duplicates, suspicious expenses):** today one queue feeds one worker,
so a second analysis would compete with the summary. First change: fan-out. One event is
published to SNS (new service, justified because one upload must trigger two independent
consumers), delivered to two SQS queues: one for the summary processor, one for a new
analyzer service. Each writes its own results, so the summary is never slowed down.
Keeping the original file in S3 is what makes this easy: the analyzer reads the same file.

## 11. What changed between the first design and the final solution

_To be filled at the end._
