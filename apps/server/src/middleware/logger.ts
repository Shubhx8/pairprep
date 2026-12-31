import { Request, Response, NextFunction } from "express";
import crypto from "node:crypto";
import pino, { DestinationStream, Logger } from "pino";
import { recordHttpRequest } from "../observability/runtimeMetrics.js";

export interface RequestWithId extends Request {
  id?: string;
  log?: Logger;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_ERR_MESSAGE_LEN = 500;
const MAX_ERR_STACK_LEN = 2000;
const EPHEMERAL_DEV_SALT = crypto.randomBytes(32).toString("hex");

function resolveLogHashKey(): string {
  const configured =
    process.env["LOG_HASH_SALT"]?.trim() || process.env["SESSION_SECRET"]?.trim();
  if (configured && configured.length >= 16) return configured;
  return EPHEMERAL_DEV_SALT;
}

/**
 * Hashes human actor IDs deterministically with HMAC-SHA256 for structured logs.
 * Preserves system actor markers unhashed for attribution debugging.
 */
export function hashActorIdForLog(rawId: string | null | undefined): string | undefined {
  if (typeof rawId !== "string") return undefined;
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  if (trimmed === "__system__" || trimmed === "system:problem_change") {
    return trimmed;
  }
  const digest = crypto
    .createHmac("sha256", resolveLogHashKey())
    .update(trimmed, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `u_${digest}`;
}

/**
 * Scrubs room slugs, share tokens, query secrets, cookies, Bearer tokens,
 * and MongoDB credentials from free-form error/URL strings.
 */
export function scrubSensitiveText(raw: string): string {
  return raw
    .replace(/(\/api\/v1\/rooms\/)[^/\s?#"'`),;]+/gi, "$1:slug")
    .replace(/(\/api\/v1\/share\/)[^/\s?#"'`),;]+/gi, "$1:token")
    .replace(/(\/r\/)[^/\s?#"'`),;]+/gi, "$1[REDACTED]")
    .replace(/(\/s\/)[^/\s?#"'`),;]+/gi, "$1[REDACTED]")
    .replace(/([?&](?:share|token|code|state|sid)=)[^&\s#"'`),;]+/gi, "$1[REDACTED]")
    .replace(/(pairprep\.sid=)[^;\s"'`),]+/gi, "$1[REDACTED]")
    .replace(/Bearer\s+[^\s"'`),;]+/gi, "Bearer [REDACTED]")
    .replace(/mongodb(\+srv)?:\/\/[^@\s"'`),;]+@/gi, "mongodb$1://[REDACTED]@");
}

/**
 * Sanitizes HTTP request paths by dropping query/hash strings and replacing
 * room slugs, member IDs, and share tokens with placeholders.
 */
export function sanitizeLogPath(rawUrl: string): string {
  const pathWithoutQuery = (rawUrl || "/").split("?")[0]?.split("#")[0] || "/";
  return pathWithoutQuery
    .replace(
      /\/api\/v1\/rooms\/([^/]+)\/members\/([^/]+)(\/.*)?$/i,
      "/api/v1/rooms/:slug/members/:id$3"
    )
    .replace(/\/api\/v1\/rooms\/([^/]+)(\/.*)?$/i, "/api/v1/rooms/:slug$2")
    .replace(/\/api\/v1\/share\/([^/]+)(\/.*)?$/i, "/api/v1/share/:token$2")
    .replace(/^\/s\/([^/]+)(\/.*)?$/i, "/s/:token$2");
}

/**
 * Custom Pino `err` serializer dropping Mongoose/Zod/HTTP payloads (`doc`,
 * `errors`, `keyValue`, `issues`, `config`, `request`, `response`, `cause`)
 * while preserving a scrubbed, bounded `message` and `stack`.
 */
export function serializeSafeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) {
    return { type: typeof err, message: "[NON_ERROR_VALUE]" };
  }
  const errObj = err as Error & {
    code?: unknown;
    statusCode?: unknown;
    status?: unknown;
  };
  const safe: Record<string, unknown> = {
    type: err.name || "Error",
    message: scrubSensitiveText(String(err.message ?? "")).slice(0, MAX_ERR_MESSAGE_LEN),
  };
  if (typeof errObj.code === "string" || typeof errObj.code === "number") {
    safe["code"] = errObj.code;
  }
  const status = errObj.statusCode ?? errObj.status;
  if (typeof status === "number") {
    safe["statusCode"] = status;
  }
  if (typeof err.stack === "string") {
    safe["stack"] = scrubSensitiveText(err.stack).slice(0, MAX_ERR_STACK_LEN);
  }
  return safe;
}

export const SENSITIVE_LEAF_KEYS = [
  "cookie",
  "authorization",
  "set-cookie",
  "Set-Cookie",
  "x-runner-secret",
  "source",
  "stdin",
  "stdout",
  "stderr",
  "chat",
  "text",
  "content",
  "comment",
  "comments",
  "reflection",
  "shareToken",
  "email",
  "password",
  "input",
  "expected",
  "actual",
  "tests",
  "sid",
  "userId",
  "principalId",
  "authorId",
  "registeredActorId",
  "claimingActorId",
] as const;

function quoteSegment(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : `["${key}"]`;
}

// fast-redact only matches ONE nesting level per `*`.
// Depth-1 "message" is redacted explicitly, while `*.message` is intentionally
// omitted so serialized `err.message` survives after `serializeSafeError()`.
export const REDACT_PATHS: string[] = [
  ...SENSITIVE_LEAF_KEYS.map((k) => quoteSegment(k)),
  "message",
  ...SENSITIVE_LEAF_KEYS.map((k) => `*.${quoteSegment(k)}`),
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["set-cookie"]',
  'req.headers["x-runner-secret"]',
  "headers.cookie",
  "headers.authorization",
  'headers["set-cookie"]',
  'headers["x-runner-secret"]',
  "req.body",
  "req.body.*",
  "body.*",
  "*.body.*",
  "payload.*",
  "data.*",
  "payload.message",
  "data.message",
  "chat.message",
  "err.doc",
  "err.errors",
  "err.keyValue",
  "err.config",
  "err.request",
  "err.response",
];

/**
 * Returns true if the string is a valid UUID format (v1-v5).
 */
export function isValidUUID(id?: string): boolean {
  return typeof id === "string" && UUID_REGEX.test(id);
}

/**
 * Returns the X-Request-Id header from the response.
 */
export function getRequestId(res: Response): string {
  if (!res || typeof res.getHeader !== "function") return "";
  return (res.getHeader("X-Request-Id") as string) || "";
}

/**
 * Creates a configured Pino logger instance with strict redaction and safe error serialization.
 */
export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      level: process.env["LOG_LEVEL"] || "info",
      serializers: {
        err: serializeSafeError,
      },
      redact: {
        paths: REDACT_PATHS,
        censor: "[REDACTED]",
      },
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination
  );
}

// Default global logger instance
export const rootLogger = createLogger();

function extractSafeRoomId(req: Request): string | undefined {
  const roomObj = (req as Request & { room?: { id?: unknown; _id?: unknown } }).room;
  if (typeof roomObj?.id === "string" && roomObj.id.length > 0) {
    return roomObj.id;
  }
  if (roomObj?._id != null) {
    const idStr = String(roomObj._id);
    if (idStr.length > 0) return idStr;
  }
  return undefined;
}

/**
 * Factory creating request logging middleware.
 * Logs requestId, method, sanitized path, statusCode, durationMs, optional userIdHash,
 * and optional opaque roomId (never invite slugs or query strings), and records OBS-5
 * HTTP counters on response finish.
 */
export function createRequestLogger(
  logger: Logger = rootLogger
): (req: RequestWithId, res: Response, next: NextFunction) => void {
  return function requestLoggerMiddleware(
    req: RequestWithId,
    res: Response,
    next: NextFunction
  ): void {
    const start = performance.now();
    const incomingId = req.headers["x-request-id"] as string | undefined;

    const requestId = isValidUUID(incomingId) ? incomingId! : crypto.randomUUID();

    req.id = requestId;
    res.setHeader("X-Request-Id", requestId);

    req.log = logger.child({ requestId });

    res.on("finish", () => {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      const statusCode = res.statusCode;
      recordHttpRequest(statusCode);

      const level = statusCode >= 500 ? "error" : statusCode >= 400 ? "warn" : "info";
      const rawUrl = req.originalUrl || req.url || "/";
      const sanitizedPath = sanitizeLogPath(rawUrl);

      const principal = (req as Request & { principal?: { id?: string } }).principal;
      const userIdHash = hashActorIdForLog(principal?.id);
      const roomId = extractSafeRoomId(req);

      const logData: Record<string, unknown> = {
        requestId,
        method: req.method,
        path: sanitizedPath,
        statusCode,
        durationMs,
        ...(userIdHash ? { userIdHash } : {}),
        ...(roomId ? { roomId } : {}),
      };

      req.log?.[level](logData, "HTTP request completed");
    });

    next();
  };
}

export const requestLogger = createRequestLogger();
