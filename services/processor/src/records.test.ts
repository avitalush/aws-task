import { describe, expect, it } from "vitest";
import { Readable } from "node:stream";
import { readRecords } from "./records.js";
import type { RowRecord } from "@app/shared";

async function collect(source: Readable): Promise<RowRecord[]> {
  const out: RowRecord[] = [];
  for await (const record of readRecords(source)) out.push(record);
  return out;
}

const fromText = (text: string) => Readable.from([Buffer.from(text, "utf8")]);

describe("readRecords", () => {
  it("returns fields with the line where each record starts", async () => {
    const text = 'date,description\r\n2026-11-01,a\r\n\r\n2026-11-02,"multi\nline"\r\nx\r\n';
    const records = await collect(fromText(text));
    expect(records).toEqual([
      { fields: ["date", "description"], line: 1 },
      { fields: ["2026-11-01", "a"], line: 2 },
      { fields: [""], line: 3 },
      { fields: ["2026-11-02", "multi\nline"], line: 4 },
      { fields: ["x"], line: 6 },
    ]);
  });

  it("removes a BOM from the first field", async () => {
    const records = await collect(fromText("\uFEFFdate,amount\n"));
    expect(records[0]?.fields).toEqual(["date", "amount"]);
  });

  it("keeps quoted commas inside one field", async () => {
    const records = await collect(fromText('a,b\n"1,200.50",x\n'));
    expect(records[1]?.fields).toEqual(["1,200.50", "x"]);
  });

  it("passes a wrong column count through, to be rejected as a row", async () => {
    const records = await collect(fromText("a,b,c\n1,2\n1,2,3,4\n"));
    expect(records.map((r) => r.fields.length)).toEqual([3, 2, 4]);
  });

  it("handles chunk boundaries inside a record", async () => {
    const source = Readable.from([Buffer.from("a,b\n1,"), Buffer.from("2\n3"), Buffer.from(",4\n")]);
    const records = await collect(source);
    expect(records.map((r) => r.fields)).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("fails with NOT_A_CSV on an unclosed quote", async () => {
    await expect(collect(fromText('a,b\n"never closed,1\n'))).rejects.toMatchObject({
      name: "FileError",
      code: "NOT_A_CSV",
    });
  });

  it("fails with NOT_A_CSV on binary content", async () => {
    const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x0a]);
    await expect(collect(Readable.from([binary]))).rejects.toMatchObject({ code: "NOT_A_CSV" });
  });

  it("fails with NOT_A_CSV when one record is huge", async () => {
    const huge = "x".repeat(2 * 1024 * 1024);
    await expect(collect(fromText(huge))).rejects.toMatchObject({ code: "NOT_A_CSV" });
  });

  it("does not hide a broken source as NOT_A_CSV", async () => {
    const source = new Readable({
      read() {
        this.push("a,b\n1,2\n");
        this.destroy(new Error("CONNECTION_RESET"));
      },
    });
    const error = await collect(source).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).not.toBe("FileError");
  });
});
