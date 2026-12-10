---
name: aws-local
description: Use for any S3, SQS or DynamoDB code, the Moto emulator, the infra init script and docker-compose.yml. AWS SDK for JavaScript v3 only, local emulator, no real AWS.
---

# AWS on a local emulator

## Rules

- AWS SDK for JavaScript v3 only (`@aws-sdk/client-s3`, `client-sqs`, `client-dynamodb` / `lib-dynamodb`, `lib-storage`). Never the v2 `aws-sdk` package.
- Emulator: Moto in Docker, image version pinned (no `latest`). Dummy credentials. No real AWS account.
- Only S3, SQS and DynamoDB. Any other AWS service needs a one-line justification in DESIGN.md first.
- `docker compose up --build` must be the only command. No manual steps.

## Clients

- One small client factory in `packages/shared`. It reads the endpoint from config (inside Docker: `http://moto:5000`), region, dummy credentials.
- S3 needs `forcePathStyle: true` with Moto.
- Create clients at startup and reuse them.

## Resources (created by `infra`)

- S3 bucket: `uploads/{reportId}.csv`, `results/{reportId}/rejected.json`.
- SQS queue `report-jobs` with a DLQ (`maxReceiveCount` 3). Message: `{ "reportId", "s3Key" }`.
- DynamoDB table `Reports`, key `reportId`. Holds metadata and the summary only (400 KB item limit). Rejected rows go to S3.
- The init step must be idempotent (safe to run again) and the services must wait for it (compose `depends_on` with a completed or healthy condition).

## Patterns

- Upload: `@aws-sdk/lib-storage` `Upload` with a stream body.
- Read a file: `GetObject` body as a Node stream, piped into the parser.
- SQS: long polling (`WaitTimeSeconds`), set a visibility timeout longer than normal processing time, delete after success.
- DynamoDB final write uses a `ConditionExpression` so a duplicate message cannot overwrite a completed report.
- `GET /reports` uses Scan (accepted for the exercise, documented in DESIGN.md).
