import { Router, Request, Response, NextFunction, RequestHandler } from "express";
import {
  LatestRunResponseSchema,
  RunEnqueueResponseSchema,
  RunRecordDtoSchema,
  RunRequestBodySchema,
} from "@pairprep/shared";
import { config } from "../config.js";
import { AppError } from "../errors/AppError.js";
import { getSocketServer } from "../events/socketServer.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import { requirePrincipal } from "../middleware/identity.js";
import { rootLogger } from "../middleware/logger.js";
import {
  createRunRateLimiters,
  type RunRateLimiters,
} from "../middleware/runRateLimiter.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import { HttpRunnerClient, type RunnerClient } from "../services/runnerClient.js";
import { RunQueue } from "../services/runQueue.js";
import { runStore, type RunStore } from "../services/runStore.js";

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

function handleRunRouteError(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (err instanceof AppError) {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (_req.headers["x-request-id"] as string) ||
      "";
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId,
      },
    });
    return;
  }
  next(err);
}

const defaultRunnerClient: RunnerClient | null =
  config.RUNNER_ENABLED && config.RUNNER_URL && config.RUNNER_SECRET
    ? new HttpRunnerClient(config.RUNNER_URL, config.RUNNER_SECRET)
    : null;

export const defaultRunRateLimiters = createRunRateLimiters();

export const defaultRunQueue = new RunQueue(
  defaultRunnerClient,
  runStore,
  getSocketServer
);

export function getDefaultRunnerClient(): RunnerClient | null {
  return defaultRunnerClient;
}

export interface CreateRunsRouterDeps {
  readonly runQueue?: RunQueue;
  readonly runStore?: RunStore;
  readonly isRunnerEnabled?: () => boolean;
  readonly rateLimiters?: RunRateLimiters;
}

export function createRunsRouter(deps: CreateRunsRouterDeps = {}): Router {
  const router = Router();
  const queue = deps.runQueue ?? defaultRunQueue;
  const store = deps.runStore ?? runStore;
  const isRunnerEnabled = deps.isRunnerEnabled ?? (() => config.RUNNER_ENABLED);
  const limiters = deps.rateLimiters ?? defaultRunRateLimiters;

  // Middleware: Room lookup by slug (deleted -> 404), then T09 ban/kick, member, role (owner/editor), status (ended/archived -> 409)
  const authorizeRunRoomAccess: RequestHandler = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const principal = req.principal;
      if (!principal) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }

      const slug = getParam(req.params["slug"]);
      if (!slug) {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }

      const room = await roomRepo.findBySlug(slug);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      req.room = room;

      const isBanned = await roomBanRepo.isBanned(room.id, principal.type, principal.id);
      if (isBanned) {
        throw new AppError(
          "You have been removed from this room by the host and cannot access it",
          403,
          "MEMBER_BANNED"
        );
      }

      const isKicked = await roomKickRepo.isKicked(room.id, principal.type, principal.id);
      if (isKicked) {
        throw new AppError(
          "You have been temporarily removed from this room. Please try again later.",
          403,
          "MEMBER_KICKED"
        );
      }

      const member = await roomMemberRepo.findMember(room.id, principal.id);
      if (!member) {
        throw new AppError(
          "Access denied: you are not a member of this room",
          403,
          "FORBIDDEN"
        );
      }
      req.roomMember = member;

      if (member.role !== "owner" && member.role !== "editor") {
        throw new AppError(
          "Insufficient permissions for code execution",
          403,
          "FORBIDDEN"
        );
      }

      if (room.status === "ended" || room.status === "archived") {
        throw new AppError(
          "This room is ended or archived and cannot be modified",
          409,
          "ROOM_CLOSED"
        );
      }

      next();
    } catch (err) {
      handleRunRouteError(err, req, res, next);
    }
  };

  // Validate strict Zod body BEFORE consuming rate-limit or idempotency slots
  const validateRunPayload: RequestHandler = (
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const parsed = RunRequestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      handleRunRouteError(
        new AppError(
          parsed.error.issues[0]?.message ?? "Invalid code execution payload",
          400,
          "VALIDATION_ERROR"
        ),
        req,
        res,
        next
      );
      return;
    }
    req.body = parsed.data;
    next();
  };

  router.post(
    "/rooms/:slug/run",
    requirePrincipal,
    authorizeRunRoomAccess,
    validateRunPayload,
    limiters.userLimiter,
    limiters.ipLimiter,
    limiters.roomLimiter,
    idempotencyMiddleware,
    (req: Request, res: Response, next: NextFunction): void => {
      try {
        if (!isRunnerEnabled()) {
          throw new AppError(
            "Code execution service is currently unavailable",
            503,
            "SANDBOX_UNAVAILABLE"
          );
        }

        const principal = req.principal!;
        const room = req.room!;
        const body = RunRequestBodySchema.parse(req.body);

        const enqueued = queue.enqueue({
          roomId: room.id,
          language: body.language,
          source: body.source,
          stdin: body.stdin,
          runBy: {
            id: principal.id,
            displayName: principal.displayName,
            type: principal.type,
          },
        });

        rootLogger.info(
          {
            runId: enqueued.runId,
            roomId: room.id,
            language: body.language,
            queuePosition: enqueued.queuePosition,
          },
          "Enqueued sandbox run"
        );

        res.status(202).json(RunEnqueueResponseSchema.parse(enqueued));
      } catch (err) {
        handleRunRouteError(err, req, res, next);
      }
    }
  );

  router.get(
    "/runs/:id",
    requirePrincipal,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const principal = req.principal!;
        const runId = getParam(req.params["id"]).trim();
        if (!runId) {
          throw new AppError("Run not found", 404, "RUN_NOT_FOUND");
        }

        const run = store.get(runId);
        if (!run) {
          throw new AppError("Run not found", 404, "RUN_NOT_FOUND");
        }

        const room = await roomRepo.findById(run.roomId);
        if (!room || room.status === "deleted") {
          throw new AppError("Run not found", 404, "RUN_NOT_FOUND");
        }

        const isBanned = await roomBanRepo.isBanned(
          room.id,
          principal.type,
          principal.id
        );
        if (isBanned) {
          throw new AppError(
            "You have been removed from this room by the host and cannot access it",
            403,
            "MEMBER_BANNED"
          );
        }

        const isKicked = await roomKickRepo.isKicked(
          room.id,
          principal.type,
          principal.id
        );
        if (isKicked) {
          throw new AppError(
            "You have been temporarily removed from this room. Please try again later.",
            403,
            "MEMBER_KICKED"
          );
        }

        const member = await roomMemberRepo.findMember(room.id, principal.id);
        if (!member) {
          throw new AppError(
            "Access denied: you are not a member of this room",
            403,
            "FORBIDDEN"
          );
        }

        res.json(RunRecordDtoSchema.parse(run));
      } catch (err) {
        handleRunRouteError(err, req, res, next);
      }
    }
  );

  router.get(
    "/rooms/:slug/runs/latest",
    requirePrincipal,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const principal = req.principal!;
        const slug = getParam(req.params["slug"]).trim();
        if (!slug) {
          throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
        }

        const room = await roomRepo.findBySlug(slug);
        if (!room || room.status === "deleted") {
          throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
        }

        const isBanned = await roomBanRepo.isBanned(
          room.id,
          principal.type,
          principal.id
        );
        if (isBanned) {
          throw new AppError(
            "You have been removed from this room by the host and cannot access it",
            403,
            "MEMBER_BANNED"
          );
        }

        const isKicked = await roomKickRepo.isKicked(
          room.id,
          principal.type,
          principal.id
        );
        if (isKicked) {
          throw new AppError(
            "You have been temporarily removed from this room. Please try again later.",
            403,
            "MEMBER_KICKED"
          );
        }

        const member = await roomMemberRepo.findMember(room.id, principal.id);
        if (!member) {
          throw new AppError(
            "Access denied: you are not a member of this room",
            403,
            "FORBIDDEN"
          );
        }

        const latest = store.getLatestForRoom(room.id);
        res.json(LatestRunResponseSchema.parse({ run: latest }));
      } catch (err) {
        handleRunRouteError(err, req, res, next);
      }
    }
  );

  return router;
}

export const runsRouter = createRunsRouter();
