// Worker entry point: long-polls SQS and processes one job at a time.
import {
  DeleteMessageCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import { awsClientOptions, loadConfig, parseJobMessage } from "@app/shared";
import { createLogger, errorCode } from "@app/shared/logger";
import { createAwsStore } from "./aws-store.js";
import { handleJob } from "./handler.js";

const config = loadConfig();
const log = createLogger("processor");
const sqs = new SQSClient(awsClientOptions(config));
const store = createAwsStore(config);

const stopping = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log.info({ signal }, "stopping after the current job");
    stopping.abort();
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const { QueueUrl } = await sqs.send(new GetQueueUrlCommand({ QueueName: config.jobsQueueName }));
  if (!QueueUrl) throw new Error("QUEUE_URL_MISSING");
  log.info({ queue: config.jobsQueueName }, "processor started");

  while (!stopping.signal.aborted) {
    let messages;
    try {
      const response = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl,
          MaxNumberOfMessages: 1, // one file at a time keeps memory flat; scale with more workers
          WaitTimeSeconds: 20, // long polling
          VisibilityTimeout: config.visibilityTimeoutSeconds,
        }),
        { abortSignal: stopping.signal },
      );
      messages = response.Messages ?? [];
    } catch (error) {
      if (stopping.signal.aborted) break;
      log.error({ errorCode: errorCode(error) }, "receive failed, retrying");
      await sleep(2000);
      continue;
    }

    for (const message of messages) {
      const job = parseJobMessage(message.Body);
      if (!job) {
        // Not deleted: after 3 receives SQS moves it to the DLQ, where support can look.
        log.error({ errorCode: "INVALID_MESSAGE" }, "message skipped");
        continue;
      }
      try {
        const outcome = await handleJob(job, store, log);
        if (outcome === "not_found") continue; // not deleted, goes to the DLQ
        await sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle: message.ReceiptHandle }));
      } catch (error) {
        // Not deleted: the message becomes visible again and is retried (DLQ after 3 receives).
        log.error(
          { reportId: job.reportId, errorCode: errorCode(error) },
          "processing failed, message will be retried",
        );
      }
    }
  }
  log.info("processor stopped");
} catch (error) {
  log.fatal({ errorCode: errorCode(error) }, "processor cannot start");
  process.exit(1);
}
