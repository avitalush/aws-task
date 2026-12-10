// HTTP routes. Error format on every route: { "error": { "code", "message" } } (DESIGN.md section 4).
import express from "express";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { isReportId, uploadKey } from "@app/shared";
import type { ApiError, UploadAccepted } from "@app/shared";
import { errorCode } from "@app/shared/logger";
import type { Logger } from "@app/shared/logger";
import type { ApiStore } from "./store.js";
import { receiveCsv } from "./upload.js";

export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;

export interface AppDeps {
  store: ApiStore;
  log: Logger;
  maxUploadBytes?: number;
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
): void {
  const body: ApiError = { error: { code, message } };
  res.status(status).json(body);
}

export function createApp({
  store,
  log,
  maxUploadBytes = MAX_UPLOAD_BYTES,
}: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.post("/reports", async (req, res) => {
    const reportId = randomUUID();
    const s3Key = uploadKey(reportId);

    let upload;
    try {
      upload = await receiveCsv(req, maxUploadBytes, (body) =>
        store.saveUpload(reportId, body),
      );
    } catch (error) {
      log.error(
        { reportId, errorCode: errorCode(error) },
        "storing the upload failed",
      );
      return sendError(
        res,
        503,
        "STORAGE_UNAVAILABLE",
        "The file could not be stored. Please try again.",
      );
    }

    switch (upload.kind) {
      case "malformed":
        return sendError(
          res,
          400,
          "INVALID_REQUEST",
          "Send the file as multipart/form-data in the field 'file'.",
        );
      case "no_file":
        return sendError(
          res,
          400,
          "MISSING_FILE",
          "No file was sent in the field 'file'.",
        );
      case "bad_type":
        log.warn({ errorCode: "UNSUPPORTED_FILE_TYPE" }, "upload rejected");
        return sendError(
          res,
          400,
          "UNSUPPORTED_FILE_TYPE",
          "Only .csv files are accepted.",
        );
      case "too_large":
        log.warn({ errorCode: "FILE_TOO_LARGE" }, "upload rejected");
        return sendError(
          res,
          413,
          "FILE_TOO_LARGE",
          `The file is larger than ${maxUploadBytes / (1024 * 1024)} MB.`,
        );
    }

    try {
      await store.createReport({
        reportId,
        fileName: upload.fileName,
        s3Key,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      log.error(
        { reportId, errorCode: errorCode(error) },
        "creating the report failed",
      );
      return sendError(
        res,
        503,
        "DATABASE_UNAVAILABLE",
        "The report could not be saved. Please try again.",
      );
    }

    try {
      await store.enqueue({ reportId, s3Key });
    } catch (error) {
      log.error(
        { reportId, errorCode: errorCode(error) },
        "queueing the report failed",
      );
      // The record exists, so the user sees what happened instead of a report stuck in QUEUED.
      await store
        .markFailed(
          reportId,
          "ENQUEUE_FAILED",
          "The report could not be queued for processing. Please upload it again.",
        )
        .catch((markError: unknown) =>
          log.error(
            { reportId, errorCode: errorCode(markError) },
            "marking the report failed did not work",
          ),
        );
      return sendError(
        res,
        503,
        "QUEUE_UNAVAILABLE",
        "The report could not be queued. Please try again.",
      );
    }

    log.info({ reportId, status: "QUEUED" }, "report queued");
    const accepted: UploadAccepted = { reportId, status: "QUEUED" };
    res.status(202).json(accepted);
  });

  app.get("/reports", async (_req, res) => {
    res.json(await store.listReports());
  });

  app.get("/reports/:id", async (req, res) => {
    const { id } = req.params;
    const report = isReportId(id) ? await store.getReport(id) : undefined;
    if (!report)
      return sendError(
        res,
        404,
        "REPORT_NOT_FOUND",
        "There is no report with this id.",
      );
    res.json(report);
  });

  app.get("/reports/:id/rejected", async (req, res) => {
    const { id } = req.params;
    const report = isReportId(id) ? await store.getReport(id) : undefined;
    if (!report)
      return sendError(
        res,
        404,
        "REPORT_NOT_FOUND",
        "There is no report with this id.",
      );
    if (report.status !== "COMPLETED") {
      return sendError(
        res,
        409,
        "REPORT_NOT_COMPLETED",
        "The rejected rows are available after the report is completed.",
      );
    }
    const rejected = await store.openRejected(id);
    if (!rejected)
      return sendError(
        res,
        404,
        "RESULT_NOT_FOUND",
        "The result of this report is missing.",
      );
    res.type("application/json");
    try {
      await pipeline(rejected, res); // streamed: the list can be long
    } catch (error) {
      log.error(
        { reportId: id, errorCode: errorCode(error) },
        "sending the rejected rows failed",
      );
    }
  });

  app.use((_req, res) => {
    sendError(res, 404, "NOT_FOUND", "There is no such route.");
  });

  // Express 5 passes errors from async handlers here.
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: Response,
      _next: express.NextFunction,
    ) => {
      log.error({ errorCode: errorCode(error) }, "request failed");
      if (res.headersSent) return res.destroy();
      sendError(
        res,
        500,
        "INTERNAL_ERROR",
        "Something went wrong. Please try again.",
      );
    },
  );

  return app;
}
