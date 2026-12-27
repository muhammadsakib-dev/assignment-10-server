import fs from "node:fs";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { logger } from "../config/logger.js";
import type { ApiErrorResponse } from "../types/index.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function notFoundHandler(
  _req: Request,
  res: Response<ApiErrorResponse>
): void {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
}

interface MongoDuplicateError {
  code?: number;
  keyValue?: Record<string, unknown>;
}

export function globalErrorHandler(
  err: unknown,
  req: Request,
  res: Response<ApiErrorResponse>,
  next: NextFunction
): void {
  // Remove any multer-uploaded file on failed requests to prevent orphaned disk exhaustion
  if (req.file?.path) {
    void fs.promises.unlink(req.file.path).catch(() => undefined);
  }

  if (res.headersSent) {
    next(err);
    return;
  }

  let statusCode = 500;
  let message = "Internal server error";
  let errorPayload: unknown;

  const bodyParserType =
    typeof err === "object" && err !== null && "type" in err
      ? (err as { type?: unknown }).type
      : undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
    errorPayload = err.details;
  } else if (bodyParserType === "entity.parse.failed") {
    statusCode = 400;
    message = "Invalid JSON payload";
  } else if (bodyParserType === "entity.too.large") {
    statusCode = 413;
    message = "Request payload exceeds maximum allowed size";
  } else if (err instanceof ZodError) {
    statusCode = 400;
    message = "Validation failed";
    errorPayload = err.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err instanceof multer.MulterError) {
    statusCode = 400;
    message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Uploaded file exceeds the maximum allowed size (50MB)"
        : err.message;
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid identifier for field "${err.path}"`;
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Database validation failed";
    errorPayload = Object.values(err.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }));
  } else if (
    typeof err === "object" &&
    err !== null &&
    (err as MongoDuplicateError).code === 11000
  ) {
    statusCode = 409;
    const duplicateFields = Object.keys(
      (err as MongoDuplicateError).keyValue ?? {}
    );
    message =
      duplicateFields.length > 0
        ? `Duplicate value for field: ${duplicateFields.join(", ")}`
        : "Resource already exists";
  }

  if (statusCode >= 500) {
    logger.error(
      {
        err,
        method: req.method,
        path: req.originalUrl,
        statusCode,
      },
      "Unhandled server error"
    );
  } else {
    logger.warn(
      {
        method: req.method,
        path: req.originalUrl,
        statusCode,
        message,
      },
      "Client request error"
    );
  }

  const responseBody: ApiErrorResponse = {
    success: false,
    message,
  };

  if (errorPayload !== undefined) {
    responseBody.error = errorPayload;
  }

  res.status(statusCode).json(responseBody);
}
