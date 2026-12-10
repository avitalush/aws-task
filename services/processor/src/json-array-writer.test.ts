import { describe, expect, it } from "vitest";
import { PassThrough, Writable } from "node:stream";
import { JsonArrayWriter } from "./json-array-writer.js";

function collectText(stream: PassThrough): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    stream.on("data", (chunk: Buffer) => (text += chunk.toString()));
    stream.on("end", () => resolve(text));
    stream.on("error", reject);
  });
}

describe("JsonArrayWriter", () => {
  it("writes an empty array", async () => {
    const out = new PassThrough();
    const text = collectText(out);
    new JsonArrayWriter(out).end();
    expect(await text).toBe("[]");
  });

  it("writes valid JSON for several items", async () => {
    const out = new PassThrough();
    const text = collectText(out);
    const writer = new JsonArrayWriter(out);
    await writer.write({ line: 2, reason: 'has "quotes", commas and \\ slashes' });
    await writer.write({ line: 9, reason: "second" });
    writer.end();
    expect(JSON.parse(await text)).toEqual([
      { line: 2, reason: 'has "quotes", commas and \\ slashes' },
      { line: 9, reason: "second" },
    ]);
  });

  it("waits for the stream to drain instead of buffering without limit", async () => {
    const received: string[] = [];
    let release: (() => void) | undefined;
    const slow = new Writable({
      highWaterMark: 1, // every write asks for a pause
      write(chunk: Buffer, _encoding, callback) {
        received.push(chunk.toString());
        release = callback;
      },
    });
    const writer = new JsonArrayWriter(slow);

    let finished = false;
    const pending = writer.write({ n: 1 }).then(() => (finished = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(finished).toBe(false); // still waiting: nobody consumed the chunks

    // Consume until the write resolves.
    while (!finished) {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await pending;
    expect(received.join("")).toBe('[{"n":1}');
  });

  it("rejects when the stream fails while waiting", async () => {
    const broken = new Writable({
      highWaterMark: 1,
      write() {
        /* never calls back: stays full */
      },
    });
    const writer = new JsonArrayWriter(broken);
    const pending = writer.write({ n: 1 });
    setTimeout(() => broken.destroy(new Error("UPLOAD_FAILED")), 5);
    await expect(pending).rejects.toThrow("UPLOAD_FAILED");
  });
});
