import { describe, expect, it } from "vitest";
import { awsClientOptions, loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("uses local defaults", () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      awsEndpoint: "http://localhost:5000",
      bucketName: "expense-reports",
      jobsQueueName: "report-jobs",
      jobsDlqName: "report-jobs-dlq",
      tableName: "Reports",
      maxReceiveCount: 3,
      visibilityTimeoutSeconds: 300,
    });
  });

  it("reads overrides from the environment", () => {
    const config = loadConfig({ AWS_ENDPOINT_URL: "http://moto:5000", MAX_RECEIVE_COUNT: "5" });
    expect(config.awsEndpoint).toBe("http://moto:5000");
    expect(config.maxReceiveCount).toBe(5);
  });

  it("treats an empty variable as not set", () => {
    expect(loadConfig({ BUCKET_NAME: "" }).bucketName).toBe("expense-reports");
  });

  it.each(["abc", "0", "-1", "2.5"])("rejects an invalid number: %s", (value) => {
    expect(() => loadConfig({ MAX_RECEIVE_COUNT: value })).toThrow("INVALID_CONFIG_MAX_RECEIVE_COUNT");
  });
});

describe("awsClientOptions", () => {
  it("points at the configured endpoint with dummy credentials", () => {
    const options = awsClientOptions(loadConfig({ AWS_ENDPOINT_URL: "http://moto:5000" }));
    expect(options.endpoint).toBe("http://moto:5000");
    expect(options.credentials.accessKeyId).toBe("test");
  });
});
