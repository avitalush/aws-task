// upload-api entry point: receives uploads, serves status and results. Never parses CSV content.
import { loadConfig } from "@app/shared";
import { createLogger, errorCode } from "@app/shared/logger";
import { createApp } from "./app.js";
import { createAwsStore } from "./aws-store.js";

const log = createLogger("upload-api");

try {
  const config = loadConfig();
  const app = createApp({ store: createAwsStore(config), log });
  const port = Number(process.env["PORT"] || 3000);
  const server = app.listen(port, () =>
    log.info({ port }, "upload-api started"),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
} catch (error) {
  log.fatal({ errorCode: errorCode(error) }, "upload-api cannot start");
  process.exit(1);
}
