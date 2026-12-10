# CLAUDE.md

## Project
Internal tool for the finance team: employees upload expense CSV files,
the system processes them asynchronously and shows status, total in ILS,
breakdown by category, and rejected rows with the reason.
Source of truth for design decisions: DESIGN.md. Read it before changing code.
If something you are asked to do contradicts DESIGN.md, stop and say so.

## Stack (fixed)
- Node.js 22, TypeScript, ESM
- React + Vite for the web app
- AWS SDK for JavaScript v3 only (no v2, no aws-sdk package)
- Local AWS emulator: Moto in Docker. Dummy credentials. No real AWS.
- Everything runs with: docker compose up --build (no manual steps)

## Repository layout
- services/upload-api   – receives uploads, stores in S3, writes report record, sends SQS message, serves status/results
- services/processor    – SQS worker: reads file from S3, validates rows, writes results
- packages/shared       – shared types, config, logger, validation (pure functions)
- web                   – React app
- infra                 – init script that creates bucket, queues (incl. DLQ) and table

## Rules
- Small, readable code. No abstractions that are not needed now.
- No new libraries without asking me first and saying why.
- Business logic (parsing, validation, currency conversion) stays in pure
  functions with unit tests. AWS calls stay at the edges.
- Stream files; never load a whole upload into memory (files can be 50 MB).
- Processing must be idempotent: the same SQS message may arrive twice.
- Errors are never swallowed: log them and set a status the user can see.
- Consistent API error format: { "error": { "code": string, "message": string } }

## Security / logging
- Never log file contents, row descriptions, names or any personal data.
- Logs may contain: reportId, status, row numbers, counts, error codes.
- No secrets, .env files, node_modules or build output in git.

## How to work with me
- Before writing code for a task, give a short plan (files to touch, approach).
- Keep changes small, one concern per change, so I can review and commit.
- After a change, tell me how to verify it (test or command).
- If the brief or DESIGN.md is unclear, say so instead of guessing.

## Commands
- Run all:   docker compose up --build
- Tests:     npm test (from repo root)
