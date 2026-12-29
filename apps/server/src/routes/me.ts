import { Router, Request, Response, NextFunction } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { SESSION_COOKIE_NAME } from "../middleware/session.js";
import { getSocketServer } from "../events/socketServer.js";
import { userRepo } from "../repos/userRepo.js";
import { problemRepo } from "../repos/problemRepo.js";
import { SubmissionModel } from "../models/submissions.js";
import { RoomMemberModel } from "../models/room_members.js";
import {
  toUserPrivateDto,
  UpdateProfileDtoSchema,
  USER_SETTINGS_MAX_BYTES,
  UserSettingsSchema,
} from "@pairprep/shared";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const STREAK_LOOKBACK_DAYS = 400;

const ActivityQuerySchema = z
  .object({
    month: z.string().regex(MONTH_RE, "month must match YYYY-MM").optional(),
    tz: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function formatDateKeyInTz(date: Date, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

const DeleteAccountBodySchema = z
  .object({
    confirm: z.literal("DELETE"),
  })
  .strict();

const deleteAccountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: (req: Request) =>
    req.user?.id || req.principal?.id || ipKeyGenerator(req.ip || "127.0.0.1"),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";
    res.setHeader("Retry-After", "60");
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many account deletion attempts, please try again later",
        requestId,
      },
    });
  },
});

export const meRouter = Router();

// Apply Cache-Control: no-store to me endpoints
meRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  next();
});

/**
 * DELETE /api/v1/me (T26)
 * Mounted BEFORE requireAuth so guests explicitly receive 403 FORBIDDEN (not 401).
 */
meRouter.delete(
  "/",
  deleteAccountLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";

    if (!req.principal) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required",
          requestId,
        },
      });
      return;
    }

    if (req.principal.type === "guest" || !req.user) {
      res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Only signed-in accounts can be deleted",
          requestId,
        },
      });
      return;
    }

    if (req.user.disabled) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Session is invalid or expired",
          requestId,
        },
      });
      return;
    }

    const parsed = DeleteAccountBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: 'Confirmation must equal "DELETE"',
          requestId,
        },
      });
      return;
    }

    try {
      const userId = req.user.id;
      const io = getSocketServer();
      await userRepo.deleteAccountCascade(userId, io);

      await new Promise<void>((resolve) => {
        if (!req.session) {
          resolve();
          return;
        }
        req.session.destroy(() => resolve());
      });

      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: config.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }
);

// PRD 6.1: Remaining profile routes require authentication
meRouter.use(requireAuth);

/**
 * GET /api/v1/me
 * Returns current user's private profile (including email, strictly for self)
 */
meRouter.get("/", (req: Request, res: Response) => {
  const user = req.user!;
  res.json(toUserPrivateDto(user));
});

/**
 * PATCH /api/v1/me
 * Updates user display name (1 to 40 characters after trimming, control characters stripped, reject empty)
 */
meRouter.patch("/", async (req: Request, res: Response, next: NextFunction) => {
  const parseResult = UpdateProfileDtoSchema.safeParse(req.body);

  const requestId =
    (res.getHeader("X-Request-Id") as string) ||
    (req.headers["x-request-id"] as string) ||
    "";

  if (!parseResult.success) {
    const message = parseResult.error.issues.map((i) => i.message).join("; ");
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message,
        requestId,
      },
    });
    return;
  }

  try {
    const updated = await userRepo.updateDisplayName(
      req.user!.id,
      parseResult.data.displayName
    );

    if (!updated) {
      res.status(404).json({
        error: {
          code: "USER_NOT_FOUND",
          message: "User account could not be found",
          requestId,
        },
      });
      return;
    }

    res.json(toUserPrivateDto(updated));
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/me/settings
 * Returns current user's personal layout & editor settings (deep-merged with defaults).
 */
meRouter.get("/settings", async (req: Request, res: Response, next: NextFunction) => {
  const requestId =
    (res.getHeader("X-Request-Id") as string) ||
    (req.headers["x-request-id"] as string) ||
    "";

  try {
    const result = await userRepo.getSettings(req.user!.id);
    if (!result.found) {
      res.status(404).json({
        error: {
          code: "USER_NOT_FOUND",
          message: "User account could not be found",
          requestId,
        },
      });
      return;
    }

    res.json(result.settings);
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/v1/me/settings
 * Replaces current user's personal layout & editor settings (Zod validated, 16 KB cap).
 */
meRouter.put("/settings", async (req: Request, res: Response, next: NextFunction) => {
  const requestId =
    (res.getHeader("X-Request-Id") as string) ||
    (req.headers["x-request-id"] as string) ||
    "";

  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Settings payload must be a JSON object",
        requestId,
      },
    });
    return;
  }

  const byteLength = Buffer.byteLength(JSON.stringify(req.body), "utf8");
  if (byteLength > USER_SETTINGS_MAX_BYTES) {
    res.status(413).json({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: `Settings payload must not exceed ${USER_SETTINGS_MAX_BYTES} bytes`,
        requestId,
      },
    });
    return;
  }

  const parseResult = UserSettingsSchema.safeParse(req.body);
  if (!parseResult.success) {
    const message = parseResult.error.issues.map((i) => i.message).join("; ");
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message,
        requestId,
      },
    });
    return;
  }

  try {
    const updated = await userRepo.updateSettings(req.user!.id, parseResult.data);
    if (!updated) {
      res.status(404).json({
        error: {
          code: "USER_NOT_FOUND",
          message: "User account could not be found",
          requestId,
        },
      });
      return;
    }

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/me/activity?month=YYYY-MM&tz=<IANA>
 * Computes real streak counters, solved problem IDs, and timezone-aware monthly
 * calendar activity strictly from submissions + room_members (never touches hiddenDetails).
 */
meRouter.get("/activity", async (req: Request, res: Response, next: NextFunction) => {
  const requestId =
    (res.getHeader("X-Request-Id") as string) ||
    (req.headers["x-request-id"] as string) ||
    "";

  const parseResult = ActivityQuerySchema.safeParse(req.query);
  if (!parseResult.success) {
    const message = parseResult.error.issues
      .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message,
        requestId,
      },
    });
    return;
  }

  const tz = parseResult.data.tz ?? "UTC";
  if (parseResult.data.tz !== undefined && !isValidTimeZone(tz)) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "tz must be a valid IANA time zone identifier",
        requestId,
      },
    });
    return;
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const now = new Date();
  const todayKey = formatDateKeyInTz(now, formatter);
  const currentMonth = todayKey.slice(0, 7);
  const month = parseResult.data.month ?? currentMonth;
  const [reqYear, reqMonth] = month.split("-").map(Number);
  const monthDaysCount = daysInMonth(reqYear!, reqMonth!);

  // Cover BOTH the 400-day streak lookback AND the requested month bounds (+2d UTC buffer for TZ offsets).
  const streakLookbackStart = new Date(
    now.getTime() - (STREAK_LOOKBACK_DAYS + 2) * 86_400_000
  );
  const requestedMonthStart = new Date(
    Date.UTC(reqYear!, reqMonth! - 1, 1) - 2 * 86_400_000
  );
  const requestedMonthEnd = new Date(
    Date.UTC(reqYear!, reqMonth! - 1, monthDaysCount) + 2 * 86_400_000
  );
  const queryStart =
    requestedMonthStart < streakLookbackStart ? requestedMonthStart : streakLookbackStart;
  const queryEnd =
    requestedMonthEnd > now ? requestedMonthEnd : new Date(now.getTime() + 86_400_000);

  const userId = req.user!.id;

  try {
    const [submissions, memberships, solvedIds] = await Promise.all([
      SubmissionModel.find({
        userId,
        ts: { $gte: queryStart, $lte: queryEnd },
      })
        .select("problemId verdictSummary ts")
        .lean<Array<{ problemId: string; verdictSummary?: string | null; ts: Date }>>()
        .exec(),
      RoomMemberModel.find({
        memberId: userId,
        joinedAt: { $gte: queryStart, $lte: queryEnd },
      })
        .select("joinedAt")
        .lean<Array<{ joinedAt: Date }>>()
        .exec(),
      SubmissionModel.distinct("problemId", {
        userId,
        verdictSummary: "Accepted",
      }).exec(),
    ]);

    const dayBuckets = new Map<
      string,
      { solvedCount: number; attemptCount: number; sessionCount: number }
    >();
    const ensureBucket = (key: string) => {
      let bucket = dayBuckets.get(key);
      if (!bucket) {
        bucket = { solvedCount: 0, attemptCount: 0, sessionCount: 0 };
        dayBuckets.set(key, bucket);
      }
      return bucket;
    };

    for (const sub of submissions) {
      const key = formatDateKeyInTz(new Date(sub.ts), formatter);
      const bucket = ensureBucket(key);
      if (sub.verdictSummary === "Accepted") {
        bucket.solvedCount += 1;
      } else {
        bucket.attemptCount += 1;
      }
    }

    for (const mem of memberships) {
      const key = formatDateKeyInTz(new Date(mem.joinedAt), formatter);
      ensureBucket(key).sessionCount += 1;
    }

    const toStatus = (bucket?: {
      solvedCount: number;
      attemptCount: number;
      sessionCount: number;
    }): "solved" | "practiced" | "none" => {
      if (!bucket) return "none";
      if (bucket.solvedCount > 0) return "solved";
      if (bucket.attemptCount > 0 || bucket.sessionCount > 0) return "practiced";
      return "none";
    };

    // Streak calculation restricted to lookback window ending today (grace window on yesterday)
    const lookbackMinKey = addDaysToDateKey(todayKey, -(STREAK_LOOKBACK_DAYS - 1));
    const activeDayKeys = Array.from(dayBuckets.entries())
      .filter(
        ([key, b]) =>
          key >= lookbackMinKey &&
          key <= todayKey &&
          (b.solvedCount > 0 || b.attemptCount > 0 || b.sessionCount > 0)
      )
      .map(([key]) => key)
      .sort();
    const activeSet = new Set(activeDayKeys);

    const activeToday = activeSet.has(todayKey);
    const yesterdayKey = addDaysToDateKey(todayKey, -1);
    let currentStreak = 0;
    let cursorKey = activeToday
      ? todayKey
      : activeSet.has(yesterdayKey)
        ? yesterdayKey
        : "";
    while (cursorKey && activeSet.has(cursorKey)) {
      currentStreak += 1;
      cursorKey = addDaysToDateKey(cursorKey, -1);
    }

    let longestStreak = 0;
    let running = 0;
    let prevKey: string | null = null;
    for (const key of activeDayKeys) {
      if (prevKey && addDaysToDateKey(prevKey, 1) === key) {
        running += 1;
      } else {
        running = 1;
      }
      if (running > longestStreak) longestStreak = running;
      prevKey = key;
    }
    if (currentStreak > longestStreak) longestStreak = currentStreak;

    const recentWeek: Array<{ date: string; status: "solved" | "practiced" | "none" }> =
      [];
    for (let offset = -6; offset <= 0; offset++) {
      const date = addDaysToDateKey(todayKey, offset);
      recentWeek.push({ date, status: toStatus(dayBuckets.get(date)) });
    }

    const days: Array<{
      date: string;
      solvedCount: number;
      attemptCount: number;
      sessionCount: number;
      status: "solved" | "practiced" | "none";
    }> = [];
    for (let dayNum = 1; dayNum <= monthDaysCount; dayNum++) {
      const date = `${month}-${String(dayNum).padStart(2, "0")}`;
      const bucket = dayBuckets.get(date);
      days.push({
        date,
        solvedCount: bucket?.solvedCount ?? 0,
        attemptCount: bucket?.attemptCount ?? 0,
        sessionCount: bucket?.sessionCount ?? 0,
        status: toStatus(bucket),
      });
    }

    const solvedProblemIds = solvedIds.map((id) => String(id));
    res.json({
      currentStreak,
      longestStreak,
      activeToday,
      totalSolved: solvedProblemIds.length,
      solvedProblemIds,
      month,
      tz,
      today: todayKey,
      recentWeek,
      days,
    });
  } catch (err) {
    next(err);
  }
});

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;
const MAX_SAVED_PROBLEMS = 250;

/**
 * GET /api/v1/me/saved-problems
 * Returns caller's bookmarked problem IDs (no-store).
 */
meRouter.get(
  "/saved-problems",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const problemIds = await userRepo.getSavedProblemIds(req.user!.id);
      res.json({ problemIds });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/me/saved-problems/:problemId
 * Verifies readability (404 on missing/foreign private PB-4) and atomically bookmarks up to 250.
 */
meRouter.post(
  "/saved-problems/:problemId",
  async (req: Request, res: Response, next: NextFunction) => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";
    const problemId = Array.isArray(req.params["problemId"])
      ? req.params["problemId"][0] || ""
      : req.params["problemId"] || "";

    if (!OBJECT_ID_RE.test(problemId)) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "problemId must be a valid 24-hex ObjectId",
          requestId,
        },
      });
      return;
    }

    try {
      const readable = await problemRepo.findReadableByIdOrSlug(problemId, req.user!.id);
      if (!readable) {
        res.status(404).json({
          error: {
            code: "PROBLEM_NOT_FOUND",
            message: "Problem not found",
            requestId,
          },
        });
        return;
      }

      const result = await userRepo.addSavedProblemId(
        req.user!.id,
        String(readable._id),
        MAX_SAVED_PROBLEMS
      );
      if (!result.ok) {
        if (result.reason === "limit") {
          res.status(409).json({
            error: {
              code: "SAVED_LIMIT_EXCEEDED",
              message: `You can bookmark up to ${MAX_SAVED_PROBLEMS} problems`,
              requestId,
            },
          });
          return;
        }
        res.status(404).json({
          error: {
            code: "USER_NOT_FOUND",
            message: "User account could not be found",
            requestId,
          },
        });
        return;
      }

      res.json({ problemIds: result.problemIds });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/me/saved-problems/:problemId
 * Atomically removes a bookmarked problem ID.
 */
meRouter.delete(
  "/saved-problems/:problemId",
  async (req: Request, res: Response, next: NextFunction) => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";
    const problemId = Array.isArray(req.params["problemId"])
      ? req.params["problemId"][0] || ""
      : req.params["problemId"] || "";

    if (!OBJECT_ID_RE.test(problemId)) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "problemId must be a valid 24-hex ObjectId",
          requestId,
        },
      });
      return;
    }

    try {
      const problemIds = await userRepo.removeSavedProblemId(req.user!.id, problemId);
      if (problemIds === null) {
        res.status(404).json({
          error: {
            code: "USER_NOT_FOUND",
            message: "User account could not be found",
            requestId,
          },
        });
        return;
      }
      res.json({ problemIds });
    } catch (err) {
      next(err);
    }
  }
);
