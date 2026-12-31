import { Router, type Request, type Response, type NextFunction } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import {
  ReflectionPutBodySchema,
  ScorecardPutBodySchema,
  ShareTokenParamSchema,
} from "@pairprep/shared/scorecard/schemas";
import type { SummaryViewerRole } from "@pairprep/shared/scorecard";
import { config } from "../config.js";
import { AppError } from "../errors/AppError.js";
import { requireMember, requireRole } from "../middleware/authorization.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import { requirePrincipal } from "../middleware/identity.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import { scorecardRepo, toScorecardDto } from "../repos/scorecardRepo.js";
import {
  candidateReflectionRepo,
  toReflectionDto,
} from "../repos/candidateReflectionRepo.js";
import {
  buildSummaryPayload,
  generateShareToken,
  hashShareToken,
} from "../services/summaryShareService.js";

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

const DEV_SHARE_ORIGINS = new Set([
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:3000",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:4173",
]);

function parseAllowlistedDevOrigin(rawHeader: unknown): string | null {
  if (typeof rawHeader !== "string" || !rawHeader.trim()) return null;
  try {
    const parsed = new URL(rawHeader.trim());
    return DEV_SHARE_ORIGINS.has(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function resolveShareBaseOrigin(req: Request): string {
  const configured = config.SITE_ORIGIN.replace(/\/+$/, "");
  if (config.NODE_ENV === "production") {
    return configured;
  }
  return (
    parseAllowlistedDevOrigin(req.headers.origin) ??
    parseAllowlistedDevOrigin(req.headers.referer) ??
    configured
  );
}

function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", "no-store");
}

function requireInterviewRoom(req: Request, _res: Response, next: NextFunction): void {
  const room = req.room;
  if (!room || room.status === "deleted") {
    next(new AppError("Room not found", 404, "ROOM_NOT_FOUND"));
    return;
  }
  if (room.type !== "interview") {
    next(
      new AppError(
        "This feature is only available in interview rooms",
        400,
        "INTERVIEW_ONLY"
      )
    );
    return;
  }
  next();
}

function makeRoomScopedLimiter(limit: number) {
  return rateLimit({
    windowMs: 60 * 1000,
    limit,
    keyGenerator: (req: Request) => {
      const slug = getParam(req.params["slug"]);
      const actor = req.principal?.id || ipKeyGenerator(req.ip || "127.0.0.1");
      return `${actor}:${slug}`;
    },
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      const requestId =
        (res.getHeader("X-Request-Id") as string) ||
        (req.headers["x-request-id"] as string) ||
        "";
      res.setHeader("Retry-After", "10");
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests, please try again shortly",
          requestId,
        },
      });
    },
  });
}

const scorecardWriteLimiter = makeRoomScopedLimiter(60);
const reflectionWriteLimiter = makeRoomScopedLimiter(60);
const shareManageLimiter = makeRoomScopedLimiter(20);
const publicShareLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req: Request) => ipKeyGenerator(req.ip || "127.0.0.1"),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";
    res.setHeader("Retry-After", "10");
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests, please try again shortly",
        requestId,
      },
    });
  },
});

export const scorecardsRouter = Router();

/**
 * PUT /api/v1/rooms/:slug/scorecard (SC-1, CONC-3)
 * Interviewer-only. Rate limiter runs BEFORE idempotencyMiddleware.
 */
scorecardsRouter.put(
  "/rooms/:slug/scorecard",
  requirePrincipal,
  requireMember,
  requireInterviewRoom,
  requireRole(["interviewer"]),
  scorecardWriteLimiter,
  idempotencyMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const room = req.room!;

      const parsed = ScorecardPutBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const members = await roomMemberRepo.listMembers(room.id);
      const candidate = members.find((m) => m.role === "candidate");

      const result = await scorecardRepo.upsertScorecard({
        roomId: room.id,
        interviewerId: req.principal!.id,
        ...(candidate ? { candidateId: candidate.memberId } : {}),
        ...(parsed.data.scores ? { scores: parsed.data.scores } : {}),
        ...(parsed.data.comments !== undefined ? { comments: parsed.data.comments } : {}),
        ...(parsed.data.expectedVersion !== undefined
          ? { expectedVersion: parsed.data.expectedVersion }
          : {}),
      });

      if (result.status === "conflict") {
        const requestId =
          (res.getHeader("X-Request-Id") as string) ||
          (req.headers["x-request-id"] as string) ||
          "";
        res.status(409).json({
          error: {
            code: "SCORECARD_VERSION_CONFLICT",
            message: "Scorecard was updated in another session",
            requestId,
          },
          currentVersion: result.currentVersion,
        });
        return;
      }

      const dto = toScorecardDto(result.doc);
      res.json({ scorecard: dto, updatedAt: dto.updatedAt });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/v1/rooms/:slug/reflection (SC-5)
 * Candidate-only private self-reflection notes.
 */
scorecardsRouter.put(
  "/rooms/:slug/reflection",
  requirePrincipal,
  requireMember,
  requireInterviewRoom,
  requireRole(["candidate"]),
  reflectionWriteLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const room = req.room!;

      const parsed = ReflectionPutBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const saved = await candidateReflectionRepo.upsert(
        room.id,
        req.principal!.id,
        parsed.data.notes
      );
      res.json(toReflectionDto(saved));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/rooms/:slug/share (SC-3)
 * Interviewer-only. Stores SHA-256 hash only; returns raw token once.
 */
scorecardsRouter.post(
  "/rooms/:slug/share",
  requirePrincipal,
  requireMember,
  requireInterviewRoom,
  requireRole(["interviewer"]),
  shareManageLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const room = req.room!;

      const now = new Date();
      const { token, tokenHash } = generateShareToken();
      await scorecardRepo.setShareTokenHash(room.id, req.principal!.id, tokenHash, now);

      const baseOrigin = resolveShareBaseOrigin(req);
      res.status(201).json({
        shareUrl: `${baseOrigin}/s/${token}`,
        shareToken: token,
        createdAt: now.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/rooms/:slug/share (SC-3)
 * Interviewer-only. Instant revocation -> 404 on next request.
 */
scorecardsRouter.delete(
  "/rooms/:slug/share",
  requirePrincipal,
  requireMember,
  requireInterviewRoom,
  requireRole(["interviewer"]),
  shareManageLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const room = req.room!;

      await scorecardRepo.revokeShareToken(room.id);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/rooms/:slug/summary (SC-2, INT-5, SC-5, ATTR-5)
 * Works for both interview (role-aware redaction) and practice rooms.
 */
scorecardsRouter.get(
  "/rooms/:slug/summary",
  requirePrincipal,
  requireMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const room = req.room!;
      if (room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }

      const member = req.roomMember!;
      let viewerRole: SummaryViewerRole = "participant";
      if (room.type === "interview") {
        viewerRole =
          member.role === "interviewer"
            ? "interviewer"
            : member.role === "candidate"
              ? "candidate"
              : "participant";
      }

      const payload = await buildSummaryPayload(room, viewerRole, req.principal!.id);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/share/:token (SC-3, RP-5, INT-5, SC-5)
 * Public read-only summary endpoint. Invalid, revoked, or deleted -> 404.
 */
scorecardsRouter.get(
  "/share/:token",
  publicShareLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      setNoStore(res);
      const token = getParam(req.params["token"]);
      const parsed = ShareTokenParamSchema.safeParse(token);
      if (!parsed.success) {
        throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
      }

      const tokenHash = hashShareToken(parsed.data);
      const scorecard = await scorecardRepo.findActiveByShareTokenHash(tokenHash);
      if (!scorecard) {
        throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
      }

      const room = await roomRepo.findById(scorecard.roomId);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      req.room = room;

      const payload = await buildSummaryPayload(room, "share", null);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  }
);
