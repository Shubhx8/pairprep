import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import crypto from "node:crypto";
import { AppError } from "../errors/AppError.js";
import {
  RequestWithId,
  hashActorIdForLog,
  isValidUUID,
  sanitizeLogPath,
} from "./logger.js";
import { captureServerException } from "../observability/sentry.js";

/**
 * Central Error Middleware enforcing standard unified error shape:
 * { "error": { "code": "STABLE_CODE", "message": "...", "requestId": "..." } }
 * Standardizes body-parser errors (PAYLOAD_TOO_LARGE, INVALID_JSON) and never exposes stack traces.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const reqWithId = req as RequestWithId;
  const headerId = res.getHeader("X-Request-Id") as string | undefined;
  const requestId = isValidUUID(reqWithId.id)
    ? reqWithId.id!
    : isValidUUID(headerId)
      ? headerId!
      : crypto.randomUUID();

  let statusCode = 500;
  let code = "INTERNAL_ERROR";
  let message = "An internal server error occurred";
  let fields: Record<string, string> | undefined;

  const errObj =
    typeof err === "object" && err !== null ? (err as Record<string, unknown>) : {};

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    fields = err.fields;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Request validation failed";
    fields = {};
    for (const issue of err.issues) {
      const fieldPath = issue.path.join(".") || "body";
      fields[fieldPath] = issue.message;
    }
  } else if (
    errObj["type"] === "entity.too.large" ||
    errObj["status"] === 413 ||
    errObj["statusCode"] === 413
  ) {
    statusCode = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "Payload exceeds 100 KB limit";
  } else if (
    errObj["type"] === "encoding.unsupported" ||
    errObj["status"] === 415 ||
    errObj["statusCode"] === 415
  ) {
    statusCode = 415;
    code = "UNSUPPORTED_MEDIA_TYPE";
    message = "Unsupported content encoding";
  } else if (
    errObj["type"] === "entity.parse.failed" ||
    (err instanceof SyntaxError &&
      (errObj["status"] === 400 || errObj["statusCode"] === 400))
  ) {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Malformed JSON payload";
  } else if (err instanceof Error) {
    message =
      process.env["NODE_ENV"] === "production"
        ? "An internal server error occurred"
        : err.message || "An internal server error occurred";
  }

  const responseBody: {
    error: {
      code: string;
      message: string;
      requestId: string;
      fields?: Record<string, string>;
    };
  } = {
    error: {
      code,
      message,
      requestId,
      ...(fields && Object.keys(fields).length > 0 ? { fields } : {}),
    },
  };

  const isClientAborted =
    errObj["code"] === "ECONNABORTED" ||
    errObj["type"] === "request.aborted" ||
    Boolean((req as Request & { aborted?: boolean }).aborted);

  if (statusCode >= 500 && !isClientAborted) {
    try {
      const roomObj = (req as Request & { room?: { id?: unknown; _id?: unknown } }).room;
      const roomId =
        typeof roomObj?.id === "string" && roomObj.id
          ? roomObj.id
          : roomObj?._id != null
            ? String(roomObj._id)
            : undefined;
      const userIdHash = hashActorIdForLog(
        (req as Request & { principal?: { id?: string } }).principal?.id
      );
      captureServerException(err, {
        requestId,
        route: sanitizeLogPath(req.originalUrl || req.url || "/"),
        source: "express_error_handler",
        ...(userIdHash ? { userIdHash } : {}),
        ...(roomId ? { roomId } : {}),
        request: {
          method: req.method,
          url: req.originalUrl || req.url || "/",
          headers: {
            "user-agent":
              typeof req.headers["user-agent"] === "string"
                ? req.headers["user-agent"]
                : undefined,
            "x-request-id": requestId,
          },
        },
      });
    } catch {
      // Never allow telemetry failures to break HTTP error responses
    }
  }

  res.status(statusCode).json(responseBody);
}
