// Turns a byte stream into rows. Streaming: only one record is held in memory at a time.
import { CsvError, parse } from "csv-parse";
import type { Readable } from "node:stream";
import { FileError } from "@app/shared";
import type { RowRecord } from "@app/shared";

// A single record larger than this means the file is not a real CSV (for example a binary
// file with no line breaks). Protects memory for files of up to 50 MB.
const MAX_RECORD_BYTES = 1024 * 1024;

export async function* readRecords(source: Readable): AsyncGenerator<RowRecord> {
  const parser = parse({
    bom: true,
    relax_column_count: true, // a wrong column count is a rejected row, not a failed file
    skip_empty_lines: false, // empty lines come back as [""] so line numbers stay exact
    max_record_size: MAX_RECORD_BYTES,
    info: true,
  });
  source.on("error", (error) => parser.destroy(error));
  source.pipe(parser);

  let previousEnd = 0; // `info.lines` is the last line of the record just read
  let first = true;
  try {
    for await (const { record, info } of parser) {
      const fields = record as string[];
      if (first && fields.some((field) => field.includes("\u0000"))) {
        throw new FileError("NOT_A_CSV"); // binary content
      }
      first = false;
      yield { fields, line: previousEnd + 1 };
      previousEnd = info.lines;
    }
  } catch (error) {
    // Only parser errors mean "not a CSV". Anything else (for example a broken S3 stream)
    // is an infrastructure problem and must be retried, so it is passed on unchanged.
    if (error instanceof CsvError) throw new FileError("NOT_A_CSV");
    throw error;
  } finally {
    source.destroy();
  }
}
