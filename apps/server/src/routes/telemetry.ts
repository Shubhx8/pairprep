import { Router, Request, Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import {
  hashActorIdForLog,
  isValidUUID,
  RequestWithId,
  scrubSensitiveText,
} from "../middleware/logger.js";
import { captureClientRelayEvent } from "../observability/sentry.js";

const IP_WINDOW_MS = 60_000;
const IP_MAX_PER_WINDOW = 10;
const MAX_TRACKED_IPS = 2_000;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_FORWARDED_PER_HOUR = 30;
const MAX_FORWARDED_PER_DAY = 100;

const DEDUPE_TTL_MS = 10 * 60_000;
const MAX_DEDUPE_KEYS = 200;

export const ClientErrorPayloadSchema = z
  .object({
    kind: z.enum(["error", "unhandledrejection", "react_boundary"]),
    name: z.string().trim().min(1).max(80),
    message: z.string().trim().min(1).max(500),
    stack: z.string().max(4000).optional(),
    route: z.string().max(200).optional(),
    componentStack: z.string().max(1500).optional(),
  })
  .strict();

interface IpBucket {
  count: number;
  resetAtMs: number;
}

const ipBuckets = new Map<string, IpBucket>();
const fingerprintMap = new Map<string, number>();
let forwardedTimestamps: number[] = [];

function checkPerIpLimit(ip: string, nowMs: number): boolean {
  if (ipBuckets.size >= MAX_TRACKED_IPS) {
    for (const [key, bucket] of ipBuckets.entries()) {
      if (bucket.resetAtMs <= nowMs) {
        ipBuckets.delete(key);
      }
    }
    if (ipBuckets.size >= MAX_TRACKED_IPS) {
      const oldest = ipBuckets.keys().next().value;
      if (oldest !== undefined) ipBuckets.delete(oldest);
    }
  }

  const existing = ipBuckets.get(ip);
  if (!existing || existing.resetAtMs <= nowMs) {
    ipBuckets.set(ip, { count: 1, resetAtMs: nowMs + IP_WINDOW_MS });
    return true;
  }

  if (existing.count >= IP_MAX_PER_WINDOW) {
    return false;
  }
  existing.count += 1;
  return true;
}

function checkGlobalBudgetAndDedupe(fingerprint: string, nowMs: number): boolean {
  // Dedupe repeat storms of the same bug for 10 minutes
  for (const [key, expiry] of fingerprintMap.entries()) {
    if (expiry <= nowMs) fingerprintMap.delete(key);
  }
  const existingExpiry = fingerprintMap.get(fingerprint);
  if (existingExpiry !== undefined && existingExpiry > nowMs) {
    return false;
  }

  // Rolling 24h / 1h budget cap (bounded <= 100 timestamps)
  forwardedTimestamps = forwardedTimestamps.filter((ts) => nowMs - ts < DAY_MS);
  const lastHourCount = forwardedTimestamps.reduce(
    (acc, ts) => (nowMs - ts < HOUR_MS ? acc + 1 : acc),
    0
  );
  if (
    lastHourCount >= MAX_FORWARDED_PER_HOUR ||
    forwardedTimestamps.length >= MAX_FORWARDED_PER_DAY
  ) {
    return false;
  }

  if (fingerprintMap.size >= MAX_DEDUPE_KEYS) {
    const oldest = fingerprintMap.keys().next().value;
    if (oldest !== undefined) fingerprintMap.delete(oldest);
  }
  fingerprintMap.set(fingerprint, nowMs + DEDUPE_TTL_MS);
  forwardedTimestamps.push(nowMs);
  return true;
}

function getRequestId(req: Request, res: Response): string {
  const reqWithId = req as RequestWithId;
  if (isValidUUID(reqWithId.id)) return reqWithId.id!;
  const headerId = res.getHeader("X-Request-Id") as string | undefined;
  if (isValidUUID(headerId)) return headerId!;
  return "";
}

export function resetTelemetryStateForTests(): void {
  ipBuckets.clear();
  fingerprintMap.clear();
  forwardedTimestamps = [];
}

export const telemetryRouter = Router();

/**
 * Option B same-origin browser error relay (PRD OBS-2).
 * Works on both authenticated and unauthenticated routes (/, /login, /s/:token).
 * Enforces CSRF header, prod Origin + Sec-Fetch-Site checks, 8 KB body limit (mounted
 * in index.ts), bounded per-IP limit (10/min), global budget (30/hr, 100/day),
 * and 10-minute fingerprint dedupe.
 */
telemetryRouter.post("/client-error", (req: Request, res: Response): void => {
  res.setHeader("Cache-Control", "no-store");

  // Strict same-origin check in production (in addition to global X-Requested-With)
  if (config.NODE_ENV === "production") {
    const expectedOrigin = config.SITE_ORIGIN.replace(/\/+$/, "");
    const originHeader = req.header("origin")?.replace(/\/+$/, "");
    const secFetchSite = req.header("sec-fetch-site")?.toLowerCase();
    if (
      !originHeader ||
      originHeader !== expectedOrigin ||
      (secFetchSite && secFetchSite !== "same-origin")
    ) {
      res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Cross-origin telemetry rejected",
          requestId: getRequestId(req, res),
        },
      });
      return;
    }
  }

  const nowMs = Date.now();
  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
  if (!checkPerIpLimit(clientIp, nowMs)) {
    res.setHeader("Retry-After", "60");
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many error reports. Please try again later.",
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  const parsed = ClientErrorPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid telemetry payload",
        requestId: getRequestId(req, res),
      },
    });
    return;
  }

  const { kind, name, message, stack, route, componentStack } = parsed.data;
  const scrubbedRoute = route
    ? scrubSensitiveText(route.split("?")[0]?.split("#")[0] || "/").slice(0, 200)
    : "/";
  const scrubbedMessage = scrubSensitiveText(message).slice(0, 500);
  const fingerprint = `${kind}|${name}|${scrubbedMessage.slice(0, 120)}|${scrubbedRoute}`;

  if (checkGlobalBudgetAndDedupe(fingerprint, nowMs)) {
    const userIdHash = hashActorIdForLog(req.principal?.id);
    captureClientRelayEvent({
      kind,
      name,
      message: scrubbedMessage,
      ...(stack !== undefined ? { stack } : {}),
      route: scrubbedRoute,
      ...(componentStack !== undefined ? { componentStack } : {}),
      ...(userIdHash ? { userIdHash } : {}),
    });
  }

  // Always 204 (even when DSN is unset, deduped, or quota-capped) to avoid probe oracles
  res.status(204).end();
});
