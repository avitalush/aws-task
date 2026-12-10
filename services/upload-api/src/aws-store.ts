// The only place in upload-api that talks to AWS (SDK v3). Routes live in app.ts.
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import {
  GetQueueUrlCommand,
  SendMessageCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type { Readable } from "node:stream";
import { awsClientOptions, rejectedKey, uploadKey } from "@app/shared";
import type { AppConfig, ReportDetails, ReportListItem } from "@app/shared";
import type { ApiStore } from "./store.js";

export function createAwsStore(config: AppConfig): ApiStore {
  const options = awsClientOptions(config);
  const s3 = new S3Client({ ...options, forcePathStyle: true });
  const sqs = new SQSClient(options);
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(options), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const TableName = config.tableName;
  let queueUrl: string | undefined;

  return {
    async saveUpload(reportId, body: Readable) {
      await new Upload({
        client: s3,
        params: {
          Bucket: config.bucketName,
          Key: uploadKey(reportId),
          Body: body,
        },
      }).done();
    },

    async createReport(report) {
      await dynamo.send(
        new PutCommand({
          TableName,
          Item: {
            reportId: report.reportId,
            fileName: report.fileName,
            status: "QUEUED",
            createdAt: report.createdAt,
            updatedAt: report.createdAt,
            s3Key: report.s3Key,
          },
          ConditionExpression: "attribute_not_exists(reportId)",
        }),
      );
    },

    async enqueue(job) {
      if (!queueUrl) {
        const { QueueUrl } = await sqs.send(
          new GetQueueUrlCommand({ QueueName: config.jobsQueueName }),
        );
        queueUrl = QueueUrl;
      }
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify(job),
        }),
      );
    },

    async markFailed(reportId, errorCode, errorMessage) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName,
            Key: { reportId },
            UpdateExpression:
              "SET #s = :failed, errorCode = :code, errorMessage = :message, updatedAt = :now",
            ConditionExpression:
              "attribute_exists(reportId) AND #s <> :completed",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
              ":failed": "FAILED",
              ":completed": "COMPLETED",
              ":code": errorCode,
              ":message": errorMessage,
              ":now": new Date().toISOString(),
            },
          }),
        );
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            error.name === "ConditionalCheckFailedException"
          )
        )
          throw error;
      }
    },

    async getReport(reportId) {
      const { Item } = await dynamo.send(
        new GetCommand({ TableName, Key: { reportId } }),
      );
      return Item as ReportDetails | undefined;
    },

    async listReports() {
      // Scan is fine at this size; production would use a GSI on createdAt (DESIGN.md section 3).
      const items: ReportListItem[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const page = await dynamo.send(
          new ScanCommand({
            TableName,
            ProjectionExpression: "reportId, fileName, #s, createdAt",
            ExpressionAttributeNames: { "#s": "status" },
            ExclusiveStartKey: startKey,
          }),
        );
        items.push(...((page.Items ?? []) as ReportListItem[]));
        startKey = page.LastEvaluatedKey;
      } while (startKey);
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async openRejected(reportId) {
      try {
        const { Body } = await s3.send(
          new GetObjectCommand({
            Bucket: config.bucketName,
            Key: rejectedKey(reportId),
          }),
        );
        return (Body as Readable | undefined) ?? null;
      } catch (error) {
        if (error instanceof Error && error.name === "NoSuchKey") return null;
        throw error;
      }
    },
  };
}
