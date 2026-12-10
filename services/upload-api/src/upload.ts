// Receives one CSV from a multipart request as a stream. The file is never held in memory:
// it flows from the request through a pass-through into `save` (S3).
import busboy from "busboy";
import { PassThrough } from "node:stream";
import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";

export type UploadResult =
  | { kind: "stored"; fileName: string }
  | { kind: "no_file" }
  | { kind: "bad_type" }
  | { kind: "too_large" }
  | { kind: "malformed" };

/**
 * Resolves after the whole request body was read, so the client always receives the answer.
 * Rejects only if `save` fails (S3 is down): the caller answers 503.
 */
export function receiveCsv(
  req: IncomingMessage,
  maxBytes: number,
  save: (body: Readable) => Promise<void>,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    let parser: busboy.Busboy;
    try {
      // utf8 so that a Hebrew file name is not garbled
      parser = busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: { fileSize: maxBytes, files: 1 },
      });
    } catch {
      resolve({ kind: "malformed" }); // not multipart, or no boundary
      return;
    }

    let result: UploadResult = { kind: "no_file" };
    let saving: Promise<void> | undefined;
    let saveError: unknown;
    let tooLarge = false;
    let stopFile = () => {};

    parser.on("file", (field, file, info) => {
      if (field !== "file" || saving || result.kind === "bad_type") {
        file.resume(); // not the file we want: read and discard it
        return;
      }
      const fileName = info.filename ?? "";
      if (!/\.csv$/i.test(fileName)) {
        result = { kind: "bad_type" };
        file.resume();
        return;
      }

      const sink = new PassThrough();
      sink.on("error", () => {}); // the error reaches us through `saving`
      // Stop feeding S3 but keep reading the request, otherwise busboy stalls and the client hangs.
      stopFile = () => {
        file.unpipe(sink);
        sink.destroy(new Error("UPLOAD_STOPPED"));
        file.resume();
      };
      file.pipe(sink);
      file.on("limit", () => {
        tooLarge = true;
        stopFile();
      });
      saving = save(sink).catch((error: unknown) => {
        saveError = error;
        stopFile();
      });
      result = { kind: "stored", fileName };
    });

    parser.on("close", () => {
      void (async () => {
        await saving; // never rejects: errors are kept in saveError
        if (tooLarge) resolve({ kind: "too_large" });
        else if (saveError !== undefined) reject(saveError);
        else resolve(result);
      })();
    });

    const abandon = () => {
      stopFile();
      resolve({ kind: "malformed" });
    };
    parser.on("error", abandon);
    // The client went away before sending everything.
    req.on("close", () => {
      if (!req.complete) abandon();
    });

    req.pipe(parser);
  });
}
