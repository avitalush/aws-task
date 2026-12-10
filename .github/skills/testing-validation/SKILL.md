---
name: testing-validation
description: Use when writing or changing row validation, currency conversion, totals, unit tests, or the demo scenarios that prove the system works (happy path and failure cases).
---

# Testing and validation

## Unit tests (pure functions in packages/shared)

- Run with `npm test` from the repo root.
- Table-driven tests, one case per row of the validation table in DESIGN.md section 5:
  - `2026-13-01` and `15/11/2026` -> rejected `INVALID_DATE`
  - `GBP` -> rejected `UNSUPPORTED_CURRENCY`
  - `99.999` -> rejected `INVALID_AMOUNT`
  - wrong number of columns -> rejected `WRONG_COLUMN_COUNT`
  - `"1,200.50"` -> accepted as 120050 agorot
  - `ils`, `Taxi`, `travel` -> accepted, normalized
  - `-12.00` -> accepted as a refund
  - empty category -> accepted as `Uncategorized`
  - empty lines -> skipped, not counted
- Header check: missing column -> `MISSING_COLUMNS`; case, spaces and BOM are tolerated.
- Totals: check integer math, for example mixed ILS, USD and EUR with the saved rates, and refunds reducing the total.
- Keep test data synthetic. Never use real employee data.

## Demo scenarios (evidence for the reviewers)

Document them in the README with exact commands and expected results.

1. **Happy path:** upload `expenses-sample.csv`. Expect `COMPLETED`, a total in ILS, a category breakdown, and the rejected rows with reasons.
2. **Failure: not a CSV or wrong header.** Expect `FAILED` with `NOT_A_CSV` or `MISSING_COLUMNS`, visible in the UI.
3. **Failure: duplicate SQS message.** Send the same message twice. Expect one result and no change after the first `COMPLETED`.
4. Optional: a large file (about 50 MB) to show streaming with stable memory.

## When reviewing AI output

- Run the tests and read the failing cases, do not trust a green summary.
- Check that no log line contains row data or file names.
- Note in AI_USAGE.md every case where the AI was wrong or weak and what was changed.
