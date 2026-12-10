// The only place in the processor that talks to S3 and DynamoDB (AWS SDK v3).
// Business rules live in handler.ts; this file only maps them to AWS calls.
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { PassThrough } from "node:stream";
import type { Readable } from "node:stream";
import { awsClientOptions, rejectedKey } from "@app/shared";
import type { AppConfig } from "@app/shared";
import type { CompletedReport, RejectedUpload, ReportStore } from "./handler.js";

const STATUS = { "#s": "status" };

function isErrorNamed(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

export function createAwsStore(config: AppConfig): ReportStore {
  const options = awsClientOptions(config);
  const s3 = new S3Client({ ...options, forcePathStyle: true });
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(options), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const TableName = config.tableName;

  return {
    async markProcessing(reportId) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName,
            Key: { reportId },
            UpdateExpression: "SET #s = :processing, updatedAt = :now",
            // Not COMPLETED yet, and the record exists (no phantom reports from a bad message).
            ConditionExpression: "attribute_exists(reportId) AND #s <> :completed",
            ExpressionAttributeNames: STATUS,
            ExpressionAttributeValues: {
              ":processing": "PROCESSING",
              ":completed": "COMPLETED",
              ":now": new Date().toISOString(),
            },
          }),
        );
        return "started";
      } catch (error) {
        if (!isErrorNamed(error, "ConditionalCheckFailedException")) throw error;
      }
      // The condition failed: either there is no record, or it is already COMPLETED.
      const { Item } = await dynamo.send(new GetCommand({ TableName, Key: { reportId } }));
      return Item ? "already_completed" : "not_found";
    },

    async openFile(s3Key): Promise<Readable> {
      const { Body } = await s3.send(new GetObjectCommand({ Bucket: config.bucketName, Key: s3Key }));
      if (!Body) throw Object.assign(new Error("EMPTY_BODY"), { name: "EmptyBody" });
      return Body as Readable; // a Node stream: the file is never loaded whole
    },

    openRejectedUpload(reportId): RejectedUpload {
      const key = rejectedKey(reportId);
      const stream = new PassThrough();
      const upload = new Upload({
        client: s3,
        params: { Bucket: config.bucketName, Key: key, Body: stream, ContentType: "application/json" },
      });
      const done = upload.done().then(() => undefined);
      // If the upload fails, stop the writer too, and never leave an unhandled rejection.
      done.catch((error: unknown) => stream.destroy(error instanceof Error ? error : undefined));
      return {
        key,
        stream,
        done,
        abort: async () => {
          stream.destroy();
          await upload.abort().catch(() => undefined);
        },
      };
    },

    async markCompleted(reportId, report: CompletedReport) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName,
            Key: { reportId },
            UpdateExpression:
              "SET #s = :completed, totalIlsAgorot = :total, byCategory = :byCategory, " +
              "acceptedCount = :accepted, rejectedCount = :rejected, rejectedKey = :rejectedKey, " +
              "ratesUsed = :rates, updatedAt = :now REMOVE errorCode, errorMessage",
            // A duplicate message that finished first wins; this write is skipped.
            ConditionExpression: "attribute_exists(reportId) AND #s <> :completed",
            ExpressionAttributeNames: STATUS,
            ExpressionAttributeValues: {
              ":completed": "COMPLETED",
              ":total": report.summary.totalIlsAgorot,
              // fromEntries keeps a category called "__proto__" as a normal key
              ":byCategory": Object.fromEntries(Object.entries(report.summary.byCategory)),
              ":accepted": report.summary.acceptedCount,
              ":rejected": report.summary.rejectedCount,
              ":rejectedKey": report.rejectedKey,
              ":rates": { ...report.ratesUsed },
              ":now": new Date().toISOString(),
            },
          }),
        );
        return "saved";
      } catch (error) {
        if (isErrorNamed(error, "ConditionalCheckFailedException")) return "already_completed";
        throw error;
      }
    },

    async markFailed(reportId, errorCode, errorMessage) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName,
            Key: { reportId },
            UpdateExpression: "SET #s = :failed, errorCode = :code, errorMessage = :message, updatedAt = :now",
            ConditionExpression: "attribute_exists(reportId) AND #s <> :completed",
            ExpressionAttributeNames: STATUS,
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
        // A report that is already COMPLETED must not be turned into FAILED by a late copy.
        if (!isErrorNamed(error, "ConditionalCheckFailedException")) throw error;
      }
    },
  };
}
