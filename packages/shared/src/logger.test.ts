import { describe, expect, it } from "vitest";
import { createLogger, errorCode } from "./logger.js";

function capture() {
  const lines: string[] = [];
  const stream = { write: (line: string) => void lines.push(line) };
  return { lines, logger: createLogger("test", stream) };
}

describe("createLogger", () => {
  it("writes allowed fields", () => {
    const { lines, logger } = capture();
    logger.info({ reportId: "r1", status: "COMPLETED", acceptedCount: 3 }, "done");
    const entry = JSON.parse(lines[0] ?? "{}");
    expect(entry).toMatchObject({ reportId: "r1", status: "COMPLETED", acceptedCount: 3 });
  });

  it("redacts sensitive fields added by mistake", () => {
    const { lines, logger } = capture();
    logger.info({
      reportId: "r1",
      description: "dinner with Dana Levi",
      fileName: "avital_cohen_nov.csv",
      fields: ["2026-11-01", "dinner with Dana Levi"],
      row: { description: "secret" },
      nested: { description: "secret", fileName: "secret.csv" },
    });
    const output = lines.join("");
    expect(output).not.toContain("Dana");
    expect(output).not.toContain("avital");
    expect(output).not.toContain("secret");
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("r1");
  });
});

describe("errorCode", () => {
  it("uses the code property when it looks like a code", () => {
    expect(errorCode(Object.assign(new Error("x"), { code: "NOT_A_CSV" }))).toBe("NOT_A_CSV");
  });

  it("uses the error name for SDK-style errors", () => {
    const error = new Error("a long message with a raw row 2026-11-01,secret");
    error.name = "NoSuchKey";
    expect(errorCode(error)).toBe("NoSuchKey");
  });

  it("never returns the message", () => {
    expect(errorCode(new Error("raw row: dinner with Dana"))).toBe("UNEXPECTED_ERROR");
    expect(errorCode("a string")).toBe("UNEXPECTED_ERROR");
  });
});
