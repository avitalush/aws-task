// Runtime config shared by all services. Read from environment variables with local defaults.
// The names live here once so the init script and the services can never disagree.

export interface AppConfig {
  /** AWS endpoint. Inside Docker: http://moto:5000. */
  awsEndpoint: string;
  awsRegion: string;
  bucketName: string;
  jobsQueueName: string;
  jobsDlqName: string;
  tableName: string;
  /** A message moves to the DLQ after this many failed receives (DESIGN.md section 7). */
  maxReceiveCount: number;
  /** Seconds. Must be longer than the time it takes to process the largest file. */
  visibilityTimeoutSeconds: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function readInt(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`INVALID_CONFIG_${name}`);
  return value;
}

export function loadConfig(env: Env = process.env): AppConfig {
  return {
    awsEndpoint: env["AWS_ENDPOINT_URL"] || "http://localhost:5000",
    awsRegion: env["AWS_REGION"] || "us-east-1",
    bucketName: env["BUCKET_NAME"] || "expense-reports",
    jobsQueueName: env["JOBS_QUEUE_NAME"] || "report-jobs",
    jobsDlqName: env["JOBS_DLQ_NAME"] || "report-jobs-dlq",
    tableName: env["REPORTS_TABLE_NAME"] || "Reports",
    maxReceiveCount: readInt(env, "MAX_RECEIVE_COUNT", 3),
    visibilityTimeoutSeconds: readInt(env, "VISIBILITY_TIMEOUT_SECONDS", 300),
  };
}

/** Options common to every AWS SDK v3 client. Dummy credentials: the emulator accepts any. */
export function awsClientOptions(config: AppConfig) {
  return {
    endpoint: config.awsEndpoint,
    region: config.awsRegion,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  };
}
