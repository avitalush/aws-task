// Creates the bucket, queues and table the services need. Safe to run again.
// Runs once at startup as the `init` step in docker-compose.yml.
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { awsClientOptions, loadConfig } from "@app/shared";

const config = loadConfig();
const options = awsClientOptions(config);
const s3 = new S3Client({ ...options, forcePathStyle: true });
const sqs = new SQSClient(options);
const dynamo = new DynamoDBClient(options);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

/** The emulator container may still be starting, so retry the first call. */
async function waitForEmulator(): Promise<void> {
  const attempts = 30;
  for (let i = 1; i <= attempts; i++) {
    try {
      await dynamo.send(new DescribeTableCommand({ TableName: "__ping__" }));
      return;
    } catch (error) {
      // A "table not found" answer means the emulator is up.
      if (errorName(error) === "ResourceNotFoundException") return;
      console.log(`waiting for emulator (${i}/${attempts})`);
      await sleep(1000);
    }
  }
  throw new Error("EMULATOR_NOT_REACHABLE");
}

async function ensureBucket(): Promise<void> {
  try {
    await s3.send(new CreateBucketCommand({ Bucket: config.bucketName }));
    console.log(`bucket created: ${config.bucketName}`);
  } catch (error) {
    if (errorName(error) !== "BucketAlreadyOwnedByYou") throw error;
    console.log(`bucket exists: ${config.bucketName}`);
  }
}

async function ensureQueue(name: string, attributes: Record<string, string>): Promise<string> {
  const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: name, Attributes: attributes }));
  if (!QueueUrl) throw new Error("QUEUE_URL_MISSING");
  console.log(`queue ready: ${name}`);
  return QueueUrl;
}

async function ensureQueues(): Promise<void> {
  const dlqUrl = await ensureQueue(config.jobsDlqName, {});
  const { Attributes } = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ["QueueArn"] }),
  );
  const dlqArn = Attributes?.["QueueArn"];
  if (!dlqArn) throw new Error("DLQ_ARN_MISSING");

  await ensureQueue(config.jobsQueueName, {
    VisibilityTimeout: String(config.visibilityTimeoutSeconds),
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: dlqArn,
      maxReceiveCount: config.maxReceiveCount,
    }),
  });
}

async function ensureTable(): Promise<void> {
  try {
    await dynamo.send(
      new CreateTableCommand({
        TableName: config.tableName,
        AttributeDefinitions: [{ AttributeName: "reportId", AttributeType: "S" }],
        KeySchema: [{ AttributeName: "reportId", KeyType: "HASH" }],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
    console.log(`table created: ${config.tableName}`);
  } catch (error) {
    if (errorName(error) !== "ResourceInUseException") throw error;
    console.log(`table exists: ${config.tableName}`);
  }
}

try {
  await waitForEmulator();
  await ensureBucket();
  await ensureQueues();
  await ensureTable();
  console.log("init done");
} catch (error) {
  // Only the error name is logged: a library message could contain request details.
  console.error(`init failed: ${errorName(error)}`);
  process.exit(1);
}
