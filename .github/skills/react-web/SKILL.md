---
name: react-web
description: Use when writing or changing the React and Vite app in web. Covers upload of several files, the reports list with polling, and the report details view.
---

# React web app

## Conventions

- React + Vite + TypeScript. Function components and hooks. No state library and no UI library unless approved.
- Types for API responses come from `packages/shared` so the web and the API cannot drift.
- Plain CSS, clean and usable. Perfect design is out of scope.

## Screens

- **Upload:** the user picks one or more `.csv` files. Send one `POST /reports` request per file (multipart, field `file`). Show a per-file result. A failed file does not stop the others. Check the `.csv` extension in the browser for quick feedback.
- **Reports list:** `GET /reports`, showing status and created time. Do not show anything not returned by the API.
- **Report details:** `GET /reports/:id` and `GET /reports/:id/rejected`. Show status, total in ILS, breakdown by category, accepted and rejected counts, and the rejected rows with line number and reason. For `FAILED`, show `errorCode` and `errorMessage`.

## Behavior

- Polling every 2 seconds while any report is `QUEUED` or `PROCESSING`. Stop on a final status. Clear the timer on unmount.
- The user is never blocked by a spinner. The upload returns right after the file is stored, and the list updates by itself.
- Show API errors using the `{ error: { code, message } }` format. Do not hide failures.
- Format money from integer agorot (divide by 100 only for display).
- Do not write file names or row data to `console`.
