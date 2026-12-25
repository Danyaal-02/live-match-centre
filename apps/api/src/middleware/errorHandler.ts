import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { getLogger } from "../config/logger";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, message: string, code = "APP_ERROR", details?: unknown) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface MongoDuplicateKeyError extends Error {
  code: number;
  keyPattern?: Record<string, unknown>;
}

function isDuplicateKeyError(err: unknown): err is MongoDuplicateKeyError {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === 11000
  );
}

function isBodyParserSyntaxError(err: unknown): err is SyntaxError & { status: number } {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status: unknown }).status === 400
  );
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, "Route not found", "NOT_FOUND"));
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const logger = req.log ?? getLogger();
  const requestId = req.id ? String(req.id) : undefined;
  const fallbackRequestId = !req.log && requestId ? { requestId } : {};

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ err, ...fallbackRequestId }, err.message);
    } else {
      logger.warn(
        { code: err.code, statusCode: err.statusCode, ...fallbackRequestId },
        err.message,
      );
    }

    const body: Record<string, unknown> = {
      error: err.message,
      code: err.code,
    };
    if (err.details !== undefined) {
      body.details = err.details;
    }
    if (requestId) {
      body.requestId = requestId;
    }
    res.status(err.statusCode).json(body);
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Validation failed",
      code: "VALIDATION_ERROR",
      details: err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
      ...(requestId ? { requestId } : {}),
    });
    return;
  }

  if (isDuplicateKeyError(err)) {
    logger.warn({ keyPattern: err.keyPattern, ...fallbackRequestId }, "Duplicate key conflict");
    res.status(409).json({
      error: "Resource already exists",
      code: "CONFLICT",
      ...(requestId ? { requestId } : {}),
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      error: "Invalid request data",
      code: "INVALID_DATA",
      ...(requestId ? { requestId } : {}),
    });
    return;
  }

  if (isBodyParserSyntaxError(err)) {
    res.status(400).json({
      error: "Malformed JSON payload",
      code: "INVALID_JSON",
      ...(requestId ? { requestId } : {}),
    });
    return;
  }

  logger.error({ err, ...fallbackRequestId }, "Unhandled server error");
  res.status(500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
    ...(requestId ? { requestId } : {}),
  });
}
