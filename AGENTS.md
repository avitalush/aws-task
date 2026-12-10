# AGENTS.md

Instructions for AI coding agents working in this repo.

## Read first

1. [DESIGN.md](DESIGN.md) is the source of truth. If a task contradicts it, stop and say so.
2. [CLAUDE.md](CLAUDE.md) has the stack, rules and logging policy. Follow it.

## Skills

Load the matching skill before working on that area. Skills live in `.github/skills/`.

| Skill                | Use when                                                                       |
| -------------------- | ------------------------------------------------------------------------------ |
| `node-backend`       | Working in `services/upload-api`, `services/processor` or `packages/shared`    |
| `aws-local`          | Any S3, SQS or DynamoDB code, the Moto emulator, `infra`, `docker-compose.yml` |
| `react-web`          | Working in `web`                                                               |
| `testing-validation` | Writing or changing validation logic, unit tests, or the demo scenarios        |

## Working agreement

- Start with a short plan: files to touch and approach. Wait for approval on non-trivial work.
- One concern per change, so each change is one reviewable commit.
- No new libraries without asking first and saying why.
- After a change, say how to verify it (a test or a command).
- If the brief or DESIGN.md is unclear, say so instead of guessing.
- Never log file contents, row data, file names or personal data.
- When behavior changes, update DESIGN.md in the same change. The doc must match the code.
