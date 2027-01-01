import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import type {
  AdminUsersListResponse,
  UpdateUserStatusResponse,
} from "@pairprep/shared/admin";
import { AdminMetricsQuerySchema } from "@pairprep/shared/admin/schemas";
import { UserModel } from "../models/users.js";
import { userRepo } from "../repos/userRepo.js";
import { requireOwnerAdmin } from "../middleware/requireOwnerAdmin.js";
import { hashActorIdForLog, rootLogger } from "../middleware/logger.js";
import { disconnectSocketsForUser } from "../events/socketServer.js";
import { syncRegistry } from "../sync/syncRegistry.js";
import { getAdminMetrics } from "../services/metricsService.js";

const ADMIN_RATE_WINDOW_MS = 60_000;
const ADMIN_RATE_MAX = 30;
const ADMIN_MAX_TRACKED_USERS = 1_000;
const OBJECT_ID_REGEX = /^[a-f0-9]{24}$/i;

const adminUserBuckets = new Map<string, { count: number; resetAtMs: number }>();

function adminRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const actorId = req.principal?.id || req.ip || "unknown";
  const nowMs = Date.now();
  if (adminUserBuckets.size >= ADMIN_MAX_TRACKED_USERS) {
    for (const [k, b] of adminUserBuckets.entries()) {
      if (b.resetAtMs <= nowMs) adminUserBuckets.delete(k);
    }
    if (adminUserBuckets.size >= ADMIN_MAX_TRACKED_USERS) {
      const oldest = adminUserBuckets.keys().next().value;
      if (oldest !== undefined) adminUserBuckets.delete(oldest);
    }
  }
  const bucket = adminUserBuckets.get(actorId);
  if (!bucket || bucket.resetAtMs <= nowMs) {
    adminUserBuckets.set(actorId, { count: 1, resetAtMs: nowMs + ADMIN_RATE_WINDOW_MS });
    return next();
  }
  if (bucket.count >= ADMIN_RATE_MAX) {
    res.setHeader("Retry-After", "60");
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many admin requests. Please try again later.",
        requestId: (res.getHeader("X-Request-Id") as string) || "",
      },
    });
    return;
  }
  bucket.count += 1;
  next();
}

export function resetAdminRateLimitForTests(): void {
  adminUserBuckets.clear();
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const AdminUserListQuerySchema = z
  .object({
    q: z.string().trim().max(64).optional(),
    disabled: z.enum(["true", "false"]).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().regex(OBJECT_ID_REGEX, "Invalid cursor").optional(),
  })
  .strict();

const AdminUserStatusBodySchema = z
  .object({
    disabled: z.boolean(),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const adminRouter = Router();

adminRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
adminRouter.use(requireOwnerAdmin);
adminRouter.use(adminRateLimiter);

/**
 * GET /api/v1/admin/metrics?window=7d|30d[&refresh=true|false] (MET-1)
 * Owner-admin only. MongoDB aggregates are cached 30s (max 2 entries); OBS-5
 * liveSnapshot is attached fresh on every call. Zero PII returned.
 */
adminRouter.get("/metrics", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = AdminMetricsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid metrics query parameters",
          requestId: (res.getHeader("X-Request-Id") as string) || "",
        },
      });
      return;
    }

    const payload = await getAdminMetrics({
      window: parsed.data.window,
      refresh: parsed.data.refresh === "true",
    });
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/users (SEC-7)
 * Paginated owner-admin user lookup (_id: -1 cursor). Never returns raw emails,
 * providerIds, settings, or savedProblemIds.
 */
adminRouter.get("/users", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = AdminUserListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid query parameters",
          requestId: (res.getHeader("X-Request-Id") as string) || "",
        },
      });
      return;
    }

    const { q, disabled, limit, cursor } = parsed.data;
    const filter: Record<string, unknown> = {};
    if (disabled !== undefined) {
      filter["disabled"] = disabled === "true";
    }
    if (cursor) {
      filter["_id"] = { $lt: new mongoose.Types.ObjectId(cursor) };
    }
    if (q) {
      const rx = new RegExp(escapeRegExp(q), "i");
      filter["$or"] = [{ displayName: rx }, { email: rx }];
    }

    const docs = await UserModel.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .select("provider displayName role disabled createdAt lastLoginAt")
      .lean()
      .exec();

    const hasMore = docs.length > limit;
    const page = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore ? String(page[page.length - 1]!._id) : null;

    const payload: AdminUsersListResponse = {
      items: page.map((u) => ({
        id: String(u._id),
        provider: u.provider,
        displayName: u.displayName,
        role: u.role,
        disabled: Boolean(u.disabled),
        createdAt: u.createdAt instanceof Date ? u.createdAt.toISOString() : u.createdAt,
        ...(u.lastLoginAt instanceof Date
          ? { lastLoginAt: u.lastLoginAt.toISOString() }
          : {}),
      })),
      nextCursor,
    };
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/v1/admin/users/:userId/status (SEC-7)
 * Enables or disables an account. When `disabled: true`, idempotently executes
 * immediate 3-layer revocation (Mongo sessions, Socket.IO, Hocuspocus Yjs).
 */
adminRouter.patch(
  "/users/:userId/status",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetUserId = String(req.params["userId"] ?? "").trim();
      if (!OBJECT_ID_REGEX.test(targetUserId)) {
        res.status(404).json({
          error: {
            code: "USER_NOT_FOUND",
            message: "User not found",
            requestId: (res.getHeader("X-Request-Id") as string) || "",
          },
        });
        return;
      }

      const parsed = AdminUserStatusBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid status payload",
            requestId: (res.getHeader("X-Request-Id") as string) || "",
          },
        });
        return;
      }

      if (targetUserId === req.principal!.id && parsed.data.disabled) {
        res.status(400).json({
          error: {
            code: "CANNOT_DISABLE_SELF",
            message: "You cannot disable your own owner-admin account",
            requestId: (res.getHeader("X-Request-Id") as string) || "",
          },
        });
        return;
      }

      const updated = await UserModel.findByIdAndUpdate(
        targetUserId,
        { $set: { disabled: parsed.data.disabled } },
        { returnDocument: "after" }
      )
        .select("displayName role disabled")
        .lean()
        .exec();

      if (!updated) {
        res.status(404).json({
          error: {
            code: "USER_NOT_FOUND",
            message: "User not found",
            requestId: (res.getHeader("X-Request-Id") as string) || "",
          },
        });
        return;
      }

      let sessionsPurged = 0;
      let socketsDisconnected = 0;
      let syncConnectionsClosed = 0;

      if (parsed.data.disabled) {
        sessionsPurged = await userRepo.purgeSessionsForUser(targetUserId);
        socketsDisconnected = disconnectSocketsForUser(targetUserId);
        syncConnectionsClosed = syncRegistry.closeConnectionsForPrincipal(
          targetUserId,
          4003,
          "account_disabled"
        );
      }

      rootLogger.info(
        {
          event: "admin_user_status_changed",
          adminAction: parsed.data.disabled ? "disable_user" : "enable_user",
          actorUserIdHash: hashActorIdForLog(req.principal!.id),
          targetUserIdHash: hashActorIdForLog(targetUserId),
          hasReason: Boolean(parsed.data.reason),
          sessionsPurged,
          socketsDisconnected,
          syncConnectionsClosed,
        },
        "Owner-admin updated account status"
      );

      const payload: UpdateUserStatusResponse = {
        user: {
          id: String(updated._id),
          displayName: updated.displayName,
          role: updated.role,
          disabled: Boolean(updated.disabled),
        },
        revoked: {
          sessionsPurged,
          socketsDisconnected,
          syncConnectionsClosed,
        },
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  }
);
