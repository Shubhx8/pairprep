import { Router, Request, Response, NextFunction } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import {
  INTERVIEW_EVENT_NAMES,
  INTERVIEW_TIME_LIMIT_DEFAULT_SEC,
  INTERVIEW_TOTAL_MAX_SEC,
  InterviewReadyRequestSchema,
  InterviewSettingsPatchSchema,
  InterviewTimerActionSchema,
  toInterviewStateDto,
} from "@pairprep/shared/interview";
import { toRoomDto } from "@pairprep/shared";
import { AppError } from "../errors/AppError.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { requireMember, requireRole } from "../middleware/authorization.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import { requirePrincipal } from "../middleware/identity.js";
import { rootLogger } from "../middleware/logger.js";
import { eventRepo } from "../repos/eventRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import {
  buildTimerSyncPayload,
  emitRoomEvent,
  endRoomAtomically,
  interviewTimerService,
} from "../services/interviewTimerService.js";
import { syncRegistry } from "../sync/syncRegistry.js";

const interviewActionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req: Request) => {
    const slug = Array.isArray(req.params["slug"])
      ? req.params["slug"][0] || ""
      : req.params["slug"] || "";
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
        message: "Too many interview control requests, please try again shortly",
        requestId,
      },
    });
  },
});

function assertInterviewRoom(room: { type: string }): void {
  if (room.type !== "interview") {
    throw new AppError(
      "This action is only available in interview rooms",
      400,
      "NOT_INTERVIEW_ROOM"
    );
  }
}

export const interviewsRouter = Router();

/**
 * POST /api/v1/rooms/:slug/interview/ready
 * Candidate toggles Ready status while room is in pre-start "open" lobby.
 * Pipeline: requirePrincipal -> requireMember -> requireRole(["candidate"]) -> idempotencyMiddleware -> rateLimiter
 */
interviewsRouter.post(
  "/:slug/interview/ready",
  requirePrincipal,
  requireMember,
  requireRole(["candidate"]),
  idempotencyMiddleware,
  interviewActionLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const initialRoom = req.room!;
      assertInterviewRoom(initialRoom);

      const parsed = InterviewReadyRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => i.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const updatedRoom = await roomMutationBarrier.withAdmission(
        initialRoom.id,
        async () => {
          const updated = await roomRepo.setCandidateReady(
            initialRoom.id,
            parsed.data.ready
          );
          if (!updated) {
            throw new AppError(
              "Ready status can only be changed before the interview starts",
              409,
              "INVALID_INTERVIEW_STATE"
            );
          }
          return updated;
        }
      );

      const now = new Date();
      const serverNow = now.toISOString();
      const interview = toInterviewStateDto(updatedRoom, now);
      emitRoomEvent(updatedRoom.id, INTERVIEW_EVENT_NAMES.STATE, {
        roomId: updatedRoom.id,
        serverNow,
        interview,
      });

      res.json({
        room: toRoomDto(updatedRoom),
        interview,
        serverNow,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/rooms/:slug/interview/start
 * Interviewer starts the interview once an active candidate is present and ready.
 */
interviewsRouter.post(
  "/:slug/interview/start",
  requirePrincipal,
  requireMember,
  requireRole(["interviewer"]),
  idempotencyMiddleware,
  interviewActionLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const initialRoom = req.room!;
      assertInterviewRoom(initialRoom);

      const now = new Date();
      const updatedRoom = await roomMutationBarrier.withAdmission(
        initialRoom.id,
        async () => {
          const current = await roomRepo.findById(initialRoom.id);
          if (!current || current.status === "deleted") {
            throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
          }
          if (current.status !== "open") {
            throw new AppError(
              "Interview can only be started from the lobby",
              409,
              "INVALID_INTERVIEW_STATE"
            );
          }

          const hasCandidate = await roomMemberRepo.hasActiveCandidate(current.id);
          if (!hasCandidate || current.settings?.candidateReady !== true) {
            throw new AppError(
              "Candidate must join and mark Ready before starting the interview",
              409,
              "CANDIDATE_NOT_READY"
            );
          }

          const durationSec = current.timeLimitSec ?? INTERVIEW_TIME_LIMIT_DEFAULT_SEC;
          const started = await roomRepo.startInterview(current.id, now, durationSec);
          if (!started) {
            const afterFail = await roomRepo.findById(current.id);
            if (!afterFail || afterFail.status === "deleted") {
              throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
            }
            if (afterFail.status !== "open") {
              throw new AppError(
                "Interview can only be started from the lobby",
                409,
                "INVALID_INTERVIEW_STATE"
              );
            }
            throw new AppError(
              "Candidate must be Ready before starting the interview",
              409,
              "CANDIDATE_NOT_READY"
            );
          }
          return started;
        }
      );

      syncRegistry.updateRoomLifecycle(
        updatedRoom.id,
        "live",
        "interview",
        updatedRoom.startedAt ?? now,
        updatedRoom.settings?.candidateCanEdit !== false
      );

      if (updatedRoom.timerEndsAt) {
        interviewTimerService.trackLiveRoom(updatedRoom.id, updatedRoom.timerEndsAt);
      }

      const serverNow = now.toISOString();
      const interview = toInterviewStateDto(updatedRoom, now);
      const timerSync = buildTimerSyncPayload(updatedRoom, now);

      emitRoomEvent(updatedRoom.id, INTERVIEW_EVENT_NAMES.SESSION_START, {
        roomId: updatedRoom.id,
        startedAt: (updatedRoom.startedAt ?? now).toISOString(),
        serverNow,
        interview,
      });
      emitRoomEvent(updatedRoom.id, INTERVIEW_EVENT_NAMES.TIMER_SYNC, timerSync);
      emitRoomEvent(updatedRoom.id, "room:status_changed", {
        roomId: updatedRoom.id,
        status: "live",
      });

      try {
        await eventRepo.appendEvent({
          roomId: updatedRoom.id,
          userId: req.principal!.id,
          type: "timer",
          payload: {
            action: "start",
            timeLimitSec: interview.timeLimitSec,
            endsAt: interview.timerEndsAt,
          },
        });
      } catch (eventErr) {
        rootLogger.warn(
          {
            roomId: updatedRoom.id,
            errorName: eventErr instanceof Error ? eventErr.name : "Error",
          },
          "Failed to append interview start event"
        );
      }

      res.json({
        room: toRoomDto(updatedRoom),
        interview,
        serverNow,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/rooms/:slug/interview/timer
 * Interviewer pauses, resumes, or extends the live server-authoritative countdown.
 */
interviewsRouter.post(
  "/:slug/interview/timer",
  requirePrincipal,
  requireMember,
  requireRole(["interviewer"]),
  idempotencyMiddleware,
  interviewActionLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const initialRoom = req.room!;
      assertInterviewRoom(initialRoom);

      const parsed = InterviewTimerActionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => i.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const now = new Date();
      let shouldAutoExpire = false;

      const updatedRoom = await roomMutationBarrier.withAdmission(
        initialRoom.id,
        async () => {
          const current = await roomRepo.findById(initialRoom.id);
          if (!current || current.status === "deleted") {
            throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
          }
          if (current.status !== "live") {
            throw new AppError(
              "Timer controls are only available while the interview is live",
              409,
              "INVALID_INTERVIEW_STATE"
            );
          }

          if (parsed.data.action === "pause") {
            if (current.timerState !== "running" || !current.timerEndsAt) {
              throw new AppError(
                "Timer is not currently running",
                409,
                "TIMER_NOT_RUNNING"
              );
            }
            const remainingMs = current.timerEndsAt.getTime() - now.getTime();
            if (remainingMs <= 0) {
              shouldAutoExpire = true;
              return null;
            }
            const paused = await roomRepo.pauseInterviewTimer(
              current.id,
              current.timerEndsAt,
              remainingMs,
              now
            );
            if (!paused) {
              throw new AppError(
                "Timer state changed concurrently; please retry",
                409,
                "CONCURRENT_TIMER_UPDATE"
              );
            }
            return paused;
          }

          if (parsed.data.action === "resume") {
            if (current.timerState !== "paused") {
              throw new AppError(
                "Timer is not currently paused",
                409,
                "TIMER_NOT_PAUSED"
              );
            }
            const remainingMs = current.timerRemainingMs ?? 0;
            if (remainingMs <= 0) {
              shouldAutoExpire = true;
              return null;
            }
            const resumed = await roomRepo.resumeInterviewTimer(
              current.id,
              remainingMs,
              now
            );
            if (!resumed) {
              throw new AppError(
                "Timer state changed concurrently; please retry",
                409,
                "CONCURRENT_TIMER_UPDATE"
              );
            }
            return resumed;
          }

          // action === "extend"
          const extendSec = parsed.data.extendSec;
          const currentLimit = current.timeLimitSec ?? INTERVIEW_TIME_LIMIT_DEFAULT_SEC;
          if (currentLimit > INTERVIEW_TOTAL_MAX_SEC - extendSec) {
            throw new AppError(
              `Session duration cannot exceed ${INTERVIEW_TOTAL_MAX_SEC / 3600} hours`,
              400,
              "TIMER_MAX_LIMIT_EXCEEDED"
            );
          }

          if (current.timerState === "running") {
            if (!current.timerEndsAt || current.timerEndsAt.getTime() <= now.getTime()) {
              shouldAutoExpire = true;
              return null;
            }
            const extended = await roomRepo.extendRunningInterviewTimer(
              current.id,
              current.timerEndsAt,
              extendSec,
              INTERVIEW_TOTAL_MAX_SEC,
              now
            );
            if (!extended) {
              throw new AppError(
                "Timer could not be extended (limit reached or concurrent update)",
                409,
                "CONCURRENT_TIMER_UPDATE"
              );
            }
            return extended;
          }

          if (current.timerState === "paused") {
            const remainingMs = current.timerRemainingMs ?? 0;
            const extended = await roomRepo.extendPausedInterviewTimer(
              current.id,
              remainingMs,
              extendSec,
              INTERVIEW_TOTAL_MAX_SEC,
              now
            );
            if (!extended) {
              throw new AppError(
                "Timer could not be extended (limit reached or concurrent update)",
                409,
                "CONCURRENT_TIMER_UPDATE"
              );
            }
            return extended;
          }

          throw new AppError(
            "Timer cannot be extended in its current state",
            409,
            "INVALID_INTERVIEW_STATE"
          );
        }
      );

      if (shouldAutoExpire || !updatedRoom) {
        await endRoomAtomically(initialRoom.id, "timer_expired");
        throw new AppError(
          "The interview timer has already expired",
          409,
          "TIMER_EXPIRED"
        );
      }

      if (updatedRoom.timerState === "paused") {
        interviewTimerService.untrackRoom(updatedRoom.id);
      } else if (updatedRoom.timerState === "running" && updatedRoom.timerEndsAt) {
        interviewTimerService.trackLiveRoom(updatedRoom.id, updatedRoom.timerEndsAt);
      }

      const serverNow = now.toISOString();
      const interview = toInterviewStateDto(updatedRoom, now);
      const timerSync = buildTimerSyncPayload(updatedRoom, now);

      const specificEvent =
        parsed.data.action === "pause"
          ? INTERVIEW_EVENT_NAMES.TIMER_PAUSE
          : parsed.data.action === "resume"
            ? INTERVIEW_EVENT_NAMES.TIMER_START
            : INTERVIEW_EVENT_NAMES.TIMER_EXTEND;
      emitRoomEvent(updatedRoom.id, specificEvent, timerSync);
      emitRoomEvent(updatedRoom.id, INTERVIEW_EVENT_NAMES.TIMER_SYNC, timerSync);

      try {
        await eventRepo.appendEvent({
          roomId: updatedRoom.id,
          userId: req.principal!.id,
          type: "timer",
          payload: {
            action: parsed.data.action,
            ...(parsed.data.action === "extend"
              ? { extendSec: parsed.data.extendSec }
              : {}),
            endsAt: interview.timerEndsAt,
            remainingMs: interview.timerRemainingMs,
          },
        });
      } catch (eventErr) {
        rootLogger.warn(
          {
            roomId: updatedRoom.id,
            action: parsed.data.action,
            errorName: eventErr instanceof Error ? eventErr.name : "Error",
          },
          "Failed to append interview timer event"
        );
      }

      res.json({
        room: toRoomDto(updatedRoom),
        interview,
        serverNow,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PATCH /api/v1/rooms/:slug/interview/settings
 * Interviewer toggles candidateCanEdit (INT-7) and/or autocompleteEnabled (UIX-9).
 */
interviewsRouter.patch(
  "/:slug/interview/settings",
  requirePrincipal,
  requireMember,
  requireRole(["interviewer"]),
  idempotencyMiddleware,
  interviewActionLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const initialRoom = req.room!;
      assertInterviewRoom(initialRoom);

      const parsed = InterviewSettingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => i.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const updatedRoom = await roomMutationBarrier.withAdmission(
        initialRoom.id,
        async () => {
          const updated = await roomRepo.updateInterviewSettings(
            initialRoom.id,
            parsed.data
          );
          if (!updated) {
            throw new AppError(
              "Interview settings cannot be modified after the session has ended",
              409,
              "ROOM_CLOSED"
            );
          }
          return updated;
        }
      );

      // Immediately enforce candidate readOnly across already-connected Hocuspocus sockets (< 1s)
      if (parsed.data.candidateCanEdit !== undefined) {
        syncRegistry.updateRoomLifecycle(
          updatedRoom.id,
          updatedRoom.status === "live" ? "live" : "open",
          updatedRoom.type,
          updatedRoom.startedAt ?? null,
          updatedRoom.settings?.candidateCanEdit !== false
        );
      }

      const now = new Date();
      const serverNow = now.toISOString();
      const interview = toInterviewStateDto(updatedRoom, now);

      emitRoomEvent(updatedRoom.id, INTERVIEW_EVENT_NAMES.SETTINGS_CHANGED, {
        roomId: updatedRoom.id,
        candidateCanEdit: interview.candidateCanEdit,
        autocompleteEnabled: interview.autocompleteEnabled,
      });

      res.json({
        room: toRoomDto(updatedRoom),
        interview,
        serverNow,
      });
    } catch (err) {
      next(err);
    }
  }
);
