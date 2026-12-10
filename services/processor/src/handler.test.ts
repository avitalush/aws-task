import { describe, expect, it } from "vitest";
import { PassThrough, Readable } from "node:stream";
import { RATES_TO_ILS, rejectedKey, uploadKey } from "@app/shared";
import { createLogger } from "@app/shared/logger";
import { handleJob } from "./handler.js";
import type { CompletedReport, RejectedUpload, ReportStore } from "./handler.js";

interface Item {
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
  totalIlsAgorot?: number;
  byCategory?: Record<string, number>;
  acceptedCount?: number;
  rejectedCount?: number;
  errorCode?: string;
  errorMessage?: string;
}

/** In-memory store with the same conditional rules as the DynamoDB implementation. */
class FakeStore implements ReportStore {
  items = new Map<string, Item>();
  files = new Map<string, string>();
  rejectedObjects = new Map<string, string>();
  abortedUploads: string[] = [];
  filesOpened = 0;
  /** Lets a test run code between "processing started" and "final write". */
  beforeComplete?: () => Promise<void>;
  failOpenWith?: Error;

  addReport(reportId: string, csv: string): void {
    this.items.set(reportId, { status: "QUEUED" });
    this.files.set(uploadKey(reportId), csv);
  }

  async markProcessing(reportId: string) {
    const item = this.items.get(reportId);
    if (!item) return "not_found" as const;
    if (item.status === "COMPLETED") return "already_completed" as const;
    item.status = "PROCESSING";
    return "started" as const;
  }

  async openFile(s3Key: string): Promise<Readable> {
    this.filesOpened++;
    if (this.failOpenWith) throw this.failOpenWith;
    return Readable.from([Buffer.from(this.files.get(s3Key) ?? "", "utf8")]);
  }

  openRejectedUpload(reportId: string): RejectedUpload {
    const key = rejectedKey(reportId);
    const stream = new PassThrough();
    let text = "";
    stream.on("data", (chunk: Buffer) => (text += chunk.toString()));
    const done = new Promise<void>((resolve) =>
      stream.on("end", () => {
        this.rejectedObjects.set(key, text);
        resolve();
      }),
    );
    return {
      key,
      stream,
      done,
      abort: async () => {
        this.abortedUploads.push(key);
        stream.destroy();
      },
    };
  }

  async markCompleted(reportId: string, report: CompletedReport) {
    await this.beforeComplete?.();
    const item = this.items.get(reportId);
    if (!item || item.status === "COMPLETED") return "already_completed" as const;
    Object.assign(item, {
      status: "COMPLETED",
      totalIlsAgorot: report.summary.totalIlsAgorot,
      byCategory: { ...report.summary.byCategory },
      acceptedCount: report.summary.acceptedCount,
      rejectedCount: report.summary.rejectedCount,
    });
    return "saved" as const;
  }

  async markFailed(reportId: string, errorCode: string, errorMessage: string) {
    const item = this.items.get(reportId);
    if (!item || item.status === "COMPLETED") return;
    Object.assign(item, { status: "FAILED", errorCode, errorMessage });
  }
}

function setup() {
  const logLines: string[] = [];
  const log = createLogger("test", { write: (line: string) => void logLines.push(line) });
  const store = new FakeStore();
  const run = (reportId: string) =>
    handleJob({ reportId, s3Key: uploadKey(reportId) }, store, log, RATES_TO_ILS);
  return { store, run, logText: () => logLines.join("") };
}

const GOOD_CSV = [
  "date,description,category,amount,currency",
  "2026-11-01,Flight to Eilat,Travel,1200.50,ILS",
  "2026-11-02,Taxi,travel,10.00,USD",
  "2026-13-01,Dinner with Dana Levi,Food,50,ILS",
  "2026-11-03,Lunch,Food,12.345,EUR",
  "",
].join("\n");

describe("handleJob: happy path", () => {
  it("completes the report and stores the rejected rows", async () => {
    const { store, run } = setup();
    store.addReport("r1", GOOD_CSV);

    expect(await run("r1")).toBe("completed");

    expect(store.items.get("r1")).toMatchObject({
      status: "COMPLETED",
      totalIlsAgorot: 120050 + 3700,
      byCategory: { Travel: 123750 },
      acceptedCount: 2,
      rejectedCount: 2,
    });
    const rejected = JSON.parse(store.rejectedObjects.get(rejectedKey("r1")) ?? "null");
    expect(rejected).toEqual([
      expect.objectContaining({ line: 4, code: "INVALID_DATE" }),
      expect.objectContaining({ line: 5, code: "INVALID_AMOUNT" }),
    ]);
  });

  it("stores an empty rejected list when every row is fine", async () => {
    const { store, run } = setup();
    store.addReport("r1", "date,description,category,amount,currency\n2026-11-01,x,Food,1,ILS\n");
    await run("r1");
    expect(JSON.parse(store.rejectedObjects.get(rejectedKey("r1")) ?? "null")).toEqual([]);
  });
});

describe("handleJob: duplicate messages", () => {
  it("skips a message that arrives after the report is COMPLETED", async () => {
    const { store, run } = setup();
    store.addReport("r1", GOOD_CSV);
    await run("r1");
    const before = structuredClone(store.items.get("r1"));
    const opened = store.filesOpened;

    expect(await run("r1")).toBe("duplicate");

    expect(store.items.get("r1")).toEqual(before);
    expect(store.filesOpened).toBe(opened); // the file was not read again
  });

  it("does not overwrite the result when two copies run at the same time", async () => {
    const { store, run } = setup();
    store.addReport("r1", GOOD_CSV);

    // The second copy finishes while the first one is about to write its result.
    let injected = false;
    store.beforeComplete = async () => {
      if (injected) return;
      injected = true;
      store.beforeComplete = undefined;
      expect(await run("r1")).toBe("completed");
    };

    expect(await run("r1")).toBe("duplicate");
    expect(store.items.get("r1")?.status).toBe("COMPLETED");
    expect(store.items.get("r1")?.acceptedCount).toBe(2);
  });
});

describe("handleJob: failures", () => {
  it("marks FAILED with MISSING_COLUMNS when the header is wrong", async () => {
    const { store, run } = setup();
    store.addReport("r1", "name,total\nDana,10\n");

    expect(await run("r1")).toBe("failed");

    expect(store.items.get("r1")).toMatchObject({
      status: "FAILED",
      errorCode: "MISSING_COLUMNS",
    });
    expect(store.items.get("r1")?.errorMessage).toContain("header");
    expect(store.abortedUploads).toEqual([rejectedKey("r1")]);
  });

  it("marks FAILED with NOT_A_CSV for a broken file", async () => {
    const { store, run } = setup();
    store.addReport("r1", 'date,description\n"never closed,1\n');
    expect(await run("r1")).toBe("failed");
    expect(store.items.get("r1")).toMatchObject({ status: "FAILED", errorCode: "NOT_A_CSV" });
  });

  it("marks FAILED for an empty file", async () => {
    const { store, run } = setup();
    store.addReport("r1", "");
    expect(await run("r1")).toBe("failed");
    expect(store.items.get("r1")?.errorCode).toBe("MISSING_COLUMNS");
  });

  it("throws on an infrastructure error and leaves the report for a retry", async () => {
    const { store, run } = setup();
    store.addReport("r1", GOOD_CSV);
    store.failOpenWith = Object.assign(new Error("connection reset"), { name: "NetworkError" });

    await expect(run("r1")).rejects.toThrow("connection reset");

    expect(store.items.get("r1")?.status).toBe("PROCESSING"); // not FAILED: it will be retried
    expect(store.abortedUploads).toEqual([rejectedKey("r1")]);

    // The retry works once the problem is gone.
    store.failOpenWith = undefined;
    expect(await run("r1")).toBe("completed");
  });

  it("reports an unknown report so the message is not deleted", async () => {
    const { run } = setup();
    expect(await run("missing")).toBe("not_found");
  });
});

describe("handleJob: logging", () => {
  it("never writes row content or descriptions to the log", async () => {
    const { store, run, logText } = setup();
    store.addReport("r1", GOOD_CSV);
    await run("r1");

    const text = logText();
    expect(text).toContain("r1");
    expect(text).toContain("COMPLETED");
    expect(text).not.toContain("Dana");
    expect(text).not.toContain("Flight");
    expect(text).not.toContain("Eilat");
    expect(text).not.toContain("1200");
  });

  it("logs only the error code for a failed file", async () => {
    const { store, run, logText } = setup();
    store.addReport("r1", 'date,description\n"secret raw line,1\n');
    await run("r1");
    expect(logText()).toContain("NOT_A_CSV");
    expect(logText()).not.toContain("secret");
  });
});
