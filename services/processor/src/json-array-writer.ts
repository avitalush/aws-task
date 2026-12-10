// Writes a JSON array one item at a time, so thousands of rejected rows never sit in memory.
import { once } from "node:events";
import type { Writable } from "node:stream";

export class JsonArrayWriter {
  private first = true;

  constructor(private readonly out: Writable) {
    out.write("[");
  }

  /** Resolves when the item was accepted; waits when the stream asks for a pause. */
  async write(item: unknown): Promise<void> {
    const chunk = (this.first ? "" : ",") + JSON.stringify(item);
    this.first = false;
    if (!this.out.write(chunk)) await once(this.out, "drain"); // rejects if the stream errors
  }

  end(): void {
    this.out.end("]");
  }
}
