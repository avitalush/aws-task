import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import type { JobMessage, ReportDetails } from "@app/shared";
import { createLogger } from "@app/shared/logger";
import { createApp } from "./app.js";
import type { ApiStore, NewReport } from "./store.js";

/** In-memory store. Each failure flag makes one dependency "go down". */
class FakeStore implements ApiStore {
  uploads = new Map<string, string>();
  reports = new Map<string, ReportDetails>();
  jobs: JobMessage[] = [];
  failedWith: { reportId: string; code: string }[] = [];
  rejected = new Map<string, string>();
  s3Down = false;
  dbDown = false;
  queueDown = false;

  async saveUpload(reportId: string, body: Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(chunk as Buffer);
    if (this.s3Down) throw new Error("S3_DOWN");
    this.uploads.set(reportId, Buffer.concat(chunks).toString("utf8"));
  }
  async createReport(report: NewReport) {
    if (this.dbDown) throw new Error("DB_DOWN");
    this.reports.set(report.reportId, {
      reportId: report.reportId,
      fileName: report.fileName,
      status: "QUEUED",
      createdAt: report.createdAt,
      updatedAt: report.createdAt,
    });
  }
  async enqueue(job: JobMessage) {
    if (this.queueDown) throw new Error("QUEUE_DOWN");
    this.jobs.push(job);
  }
  async markFailed(reportId: string, code: string) {
    this.failedWith.push({ reportId, code });
  }
  async getReport(reportId: string) {
    return this.reports.get(reportId);
  }
  async listReports() {
    return [...this.reports.values()];
  }
  async openRejected(reportId: string) {
    const text = this.rejected.get(reportId);
    return text === undefined ? null : Readable.from([text]);
  }
}

const silent = createLogger("test", { write() {} });
let store: FakeStore;
let server: Server;
let base: string;

beforeAll(async () => {
  store = new FakeStore();
  server = createApp({ store, log: silent, maxUploadBytes: 1000 }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  store.uploads.clear();
  store.reports.clear();
  store.jobs.length = 0;
  store.failedWith.length = 0;
  store.rejected.clear();
  store.s3Down = store.dbDown = store.queueDown = false;
});

function upload(
  content: string | Blob,
  fileName = "expenses.csv",
  field = "file",
) {
  const form = new FormData();
  form.append(
    field,
    content instanceof Blob ? content : new Blob([content]),
    fileName,
  );
  return fetch(`${base}/reports`, { method: "POST", body: form });
}

async function errorOf(res: Response) {
  return ((await res.json()) as { error: { code: string; message: string } })
    .error;
}

describe("POST /reports", () => {
  it("stores the file, creates a QUEUED report and sends one job", async () => {
    const res = await upload("date,description\n2026-11-01,Lunch\n");
    expect(res.status).toBe(202);
    const { reportId, status } = (await res.json()) as {
      reportId: string;
      status: string;
    };
    expect(status).toBe("QUEUED");
    expect(store.uploads.get(reportId)).toBe(
      "date,description\n2026-11-01,Lunch\n",
    );
    expect(store.reports.get(reportId)?.status).toBe("QUEUED");
    expect(store.jobs).toEqual([
      { reportId, s3Key: `uploads/${reportId}.csv` },
    ]);
  });

  it("keeps a Hebrew file name intact", async () => {
    const { reportId } = (await (
      await upload("a", "הוצאות נובמבר.csv")
    ).json()) as { reportId: string };
    expect(store.reports.get(reportId)?.fileName).toBe("הוצאות נובמבר.csv");
  });

  it("accepts an upper-case extension", async () => {
    expect((await upload("a", "EXPENSES.CSV")).status).toBe(202);
  });

  it("rejects a file that is not .csv, and stores nothing", async () => {
    const res = await upload("a", "expenses.xlsx");
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(store.uploads.size + store.reports.size + store.jobs.length).toBe(0);
  });

  it("answers 413 when the file is too large, and stores nothing", async () => {
    const res = await upload("x".repeat(5000));
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe("FILE_TOO_LARGE");
    expect(store.reports.size + store.jobs.length).toBe(0);
  });

  it("answers 400 when the field is not called file", async () => {
    const res = await upload("a", "expenses.csv", "document");
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("MISSING_FILE");
  });

  it("answers 400 when the request is not multipart", async () => {
    const res = await fetch(`${base}/reports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("INVALID_REQUEST");
  });

  it("answers 503 and creates no report when S3 is down", async () => {
    store.s3Down = true;
    const res = await upload("a");
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe("STORAGE_UNAVAILABLE");
    expect(store.reports.size + store.jobs.length).toBe(0);
  });

  it("answers 503 and sends no job when the database is down", async () => {
    store.dbDown = true;
    const res = await upload("a");
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe("DATABASE_UNAVAILABLE");
    expect(store.jobs).toHaveLength(0);
  });

  it("marks the report FAILED when the queue is down", async () => {
    store.queueDown = true;
    const res = await upload("a");
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe("QUEUE_UNAVAILABLE");
    const [reportId] = [...store.reports.keys()];
    expect(store.failedWith).toEqual([{ reportId, code: "ENQUEUE_FAILED" }]);
  });
});

describe("GET routes", () => {
  const completed: ReportDetails = {
    reportId: "r-1",
    fileName: "a.csv",
    status: "COMPLETED",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:05.000Z",
    totalIlsAgorot: 123750,
    byCategory: { Travel: 113750 },
    acceptedCount: 4,
    rejectedCount: 1,
  };

  it("GET /health", async () => {
    expect(await (await fetch(`${base}/health`)).json()).toEqual({
      status: "ok",
    });
  });

  it("GET /reports lists the reports", async () => {
    store.reports.set("r-1", completed);
    expect(await (await fetch(`${base}/reports`)).json()).toEqual([completed]);
  });

  it("GET /reports/:id returns the details", async () => {
    store.reports.set("r-1", completed);
    expect(await (await fetch(`${base}/reports/r-1`)).json()).toEqual(
      completed,
    );
  });

  it("GET /reports/:id answers 404 in the error format", async () => {
    const res = await fetch(`${base}/reports/nope`);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("REPORT_NOT_FOUND");
  });

  it("GET /reports/:id/rejected streams the stored JSON", async () => {
    store.reports.set("r-1", completed);
    store.rejected.set(
      "r-1",
      '[{"line":4,"code":"INVALID_DATE","reason":"x"}]',
    );
    const res = await fetch(`${base}/reports/r-1/rejected`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual([
      { line: 4, code: "INVALID_DATE", reason: "x" },
    ]);
  });

  it("GET /reports/:id/rejected answers 409 before the report is completed", async () => {
    store.reports.set("r-2", {
      ...completed,
      reportId: "r-2",
      status: "PROCESSING",
    });
    const res = await fetch(`${base}/reports/r-2/rejected`);
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe("REPORT_NOT_COMPLETED");
  });

  it("answers an unknown route with the error format", async () => {
    const res = await fetch(`${base}/nothing`);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("NOT_FOUND");
  });
});
