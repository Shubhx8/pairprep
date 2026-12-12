import { MemoryStore, rateLimit, ipKeyGenerator } from "express-rate-limit";
import type { Request, Response, RequestHandler } from "express";
import { getClientIp } from "../config/proxyTrust.js";

function buildRunRateLimitHandler(message: string) {
  return (req: Request, res: Response): void => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";

    if (!res.getHeader("Retry-After")) {
      const reqWithRateLimit = req as Request & { rateLimit?: { resetTime?: Date } };
      const resetTime = reqWithRateLimit.rateLimit?.resetTime;
      const retryAfter = resetTime
        ? Math.ceil((resetTime.getTime() - Date.now()) / 1000)
        : 60;
      res.setHeader("Retry-After", String(Math.max(1, retryAfter)));
    }

    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message,
        requestId,
      },
    });
  };
}

export interface RunRateLimiters {
  readonly userLimiter: RequestHandler;
  readonly ipLimiter: RequestHandler;
  readonly roomLimiter: RequestHandler;
  readonly resetAll: () => Promise<void>;
}

/**
 * PRD SEC-1 3-layer rate limits for code execution:
 * - 10 requests/min per authenticated user/guest principal
 * - 10 requests/min per normalized client IP (ipKeyGenerator(getClientIp(req)))
 * - 15 requests/min per room
 */
export function createRunRateLimiters(
  options: {
    userLimit?: number;
    ipLimit?: number;
    roomLimit?: number;
    windowMs?: number;
  } = {}
): RunRateLimiters {
  const windowMs = options.windowMs ?? 60_000;
  const userStore = new MemoryStore();
  const ipStore = new MemoryStore();
  const roomStore = new MemoryStore();

  const userLimiter = rateLimit({
    windowMs,
    limit: options.userLimit ?? 10,
    store: userStore,
    keyGenerator: (req: Request) =>
      req.principal?.id || ipKeyGenerator(getClientIp(req) || "127.0.0.1"),
    standardHeaders: true,
    legacyHeaders: false,
    handler: buildRunRateLimitHandler(
      "Too many code runs for this user; please try again shortly"
    ),
  });

  const ipLimiter = rateLimit({
    windowMs,
    limit: options.ipLimit ?? 10,
    store: ipStore,
    keyGenerator: (req: Request) => ipKeyGenerator(getClientIp(req) || "127.0.0.1"),
    standardHeaders: true,
    legacyHeaders: false,
    handler: buildRunRateLimitHandler(
      "Too many code runs from this IP address; please try again shortly"
    ),
  });

  const roomLimiter = rateLimit({
    windowMs,
    limit: options.roomLimit ?? 15,
    store: roomStore,
    keyGenerator: (req: Request) => req.room?.id || "unknown-room",
    standardHeaders: true,
    legacyHeaders: false,
    handler: buildRunRateLimitHandler(
      "Too many code runs in this room; please try again shortly"
    ),
  });

  const resetAll = async (): Promise<void> => {
    await Promise.all([userStore.resetAll(), ipStore.resetAll(), roomStore.resetAll()]);
  };

  return { userLimiter, ipLimiter, roomLimiter, resetAll };
}
