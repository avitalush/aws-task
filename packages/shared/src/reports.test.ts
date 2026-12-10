import { describe, expect, it } from "vitest";
import {
  parseJobMessage,
  rejectedKey,
  ROW_ERROR_MESSAGES,
  uploadKey,
} from "./reports.js";

describe("parseJobMessage", () => {
  it("accepts a valid message", () => {
    const body = JSON.stringify({ reportId: "abc-123", s3Key: "uploads/abc-123.csv" });
    expect(parseJobMessage(body)).toEqual({
      reportId: "abc-123",
      s3Key: "uploads/abc-123.csv",
    });
  });

  it.each([
    ["undefined body", undefined],
    ["not JSON", "{oops"],
    ["JSON null", "null"],
    ["JSON array", "[]"],
    ["missing reportId", JSON.stringify({ s3Key: "uploads/a.csv" })],
    ["missing s3Key", JSON.stringify({ reportId: "a" })],
    ["reportId with a slash", JSON.stringify({ reportId: "a/b", s3Key: "uploads/a.csv" })],
    ["empty reportId", JSON.stringify({ reportId: "", s3Key: "uploads/a.csv" })],
    ["key outside uploads/", JSON.stringify({ reportId: "a", s3Key: "results/a.csv" })],
    ["numeric reportId", JSON.stringify({ reportId: 1, s3Key: "uploads/a.csv" })],
  ])("rejects: %s", (_name, body) => {
    expect(parseJobMessage(body)).toBeNull();
  });
});

describe("keys and messages", () => {
  it("builds the S3 keys from DESIGN.md", () => {
    expect(uploadKey("r1")).toBe("uploads/r1.csv");
    expect(rejectedKey("r1")).toBe("results/r1/rejected.json");
  });

  it("has a reason for every row error code", () => {
    for (const code of [
      "INVALID_DATE",
      "UNSUPPORTED_CURRENCY",
      "INVALID_AMOUNT",
      "WRONG_COLUMN_COUNT",
    ] as const) {
      expect(ROW_ERROR_MESSAGES[code].length).toBeGreaterThan(0);
    }
  });
});
