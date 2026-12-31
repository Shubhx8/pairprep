import crypto from "node:crypto";
import { Router, Request, Response, NextFunction, RequestHandler } from "express";
import { BATCH_WALL_TIME_MS } from "@pairprep/shared/judge";
import {
  SubmitEnqueueResponseSchema,
  SubmitRequestBodySchema,
  SubmissionListCandidateResponseSchema,
  SubmissionListInterviewerResponseSchema,
  SubmissionListQuerySchema,
  toSubmissionCandidateDto,
  toSubmissionInterviewerDto,
  type SubmissionDetailEntry,
} from "@pairprep/shared/submissions";
import { buildFunctionDriver } from "../judge/driverCodegen.js";
import { config } from "../config.js";
import { AppError } from "../errors/AppError.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import { requirePrincipal } from "../middleware/identity.js";
import { rootLogger } from "../middleware/logger.js";
import type { RunRateLimiters } from "../middleware/runRateLimiter.js";
import { docSnapshotRepo } from "../repos/docSnapshotRepo.js";
import { problemRepo } from "../repos/problemRepo.js";
import { problemTestRepo } from "../repos/problemTestRepo.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import { submissionRepo } from "../repos/submissionRepo.js";
import type { ISubmissionPerTest } from "../models/submissions.js";
import { defaultRunQueue, defaultRunRateLimiters } from "./runsRef.js";
import type { RunQueue } from "../services/runQueue.js";
import {
  appendSubmitEvent,
  emitSubmissionResultPerSocket,
  type SubmissionSocketServer,
} from "../services/submitNotifier.js";

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

function handleSubmissionRouteError(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (err instanceof AppError) {
    const requestId =
      (res.getHeader("X-Request-Id") as string) ||
      (req.headers["x-request-id"] as string) ||
      "";
    setNoStore(res);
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

export interface CreateSubmissionsRouterDeps {
  readonly runQueue?: RunQueue;
  readonly isRunnerEnabled?: () => boolean;
  readonly rateLimiters?: RunRateLimiters;
  readonly socketServer?: SubmissionSocketServer;
}

export function createSubmissionsRouter(deps: CreateSubmissionsRouterDeps = {}): Router {
  const router = Router();
  const queue = deps.runQueue ?? defaultRunQueue;
  const isRunnerEnabled = deps.isRunnerEnabled ?? (() => config.RUNNER_ENABLED);
  const limiters = deps.rateLimiters ?? defaultRunRateLimiters;

  async function verifyActiveRoomMember(
    roomId: string,
    principal: NonNullable<Request["principal"]>
  ): Promise<NonNullable<Request["roomMember"]>> {
    const isBanned = await roomBanRepo.isBanned(roomId, principal.type, principal.id);
    if (isBanned) {
      throw new AppError(
        "You have been removed from this room by the host and cannot access it",
        403,
        "MEMBER_BANNED"
      );
    }

    const isKicked = await roomKickRepo.isKicked(roomId, principal.type, principal.id);
    if (isKicked) {
      throw new AppError(
        "You have been temporarily removed from this room. Please try again later.",
        403,
        "MEMBER_KICKED"
      );
    }

    const member = await roomMemberRepo.findMember(roomId, principal.id);
    if (!member) {
      throw new AppError(
        "Access denied: you are not a member of this room",
        403,
        "FORBIDDEN"
      );
    }

    return member;
  }

  async function verifySubmitPermissions(
    room: { id: string; type: "practice" | "interview"; status: string },
    principal: NonNullable<Request["principal"]>
  ): Promise<NonNullable<Request["roomMember"]>> {
    const member = await verifyActiveRoomMember(room.id, principal);

    if (room.status === "ended" || room.status === "archived") {
      throw new AppError(
        "This room is ended or archived and cannot accept submissions",
        409,
        "ROOM_CLOSED"
      );
    }

    if (room.type === "interview") {
      if (member.role !== "interviewer" && member.role !== "candidate") {
        throw new AppError(
          "Insufficient permissions for submitting code",
          403,
          "FORBIDDEN"
        );
      }
      if (member.role === "candidate" && room.status !== "live") {
        throw new AppError(
          "Submissions are only allowed while the interview is live",
          409,
          "ROOM_NOT_LIVE"
        );
      }
      return member;
    }

    // Practice room: owner and editor only
    if (member.role !== "owner" && member.role !== "editor") {
      throw new AppError(
        "Insufficient permissions for submitting code",
        403,
        "FORBIDDEN"
      );
    }
    return member;
  }

  const authorizeSubmitRoomAccess: RequestHandler = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const principal = req.principal;
      if (!principal) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }

      const slug = getParam(req.params["slug"]).trim();
      if (!slug) {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }

      const room = await roomRepo.findBySlug(slug);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }

      req.room = room;
      req.roomMember = await verifySubmitPermissions(room, principal);
      next();
    } catch (err) {
      handleSubmissionRouteError(err, req, res, next);
    }
  };

  const validateSubmitPayload: RequestHandler = (
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const parsed = SubmitRequestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      handleSubmissionRouteError(
        new AppError(
          parsed.error.issues[0]?.message ?? "Invalid submission payload",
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

  /**
   * POST /api/v1/rooms/:slug/submit
   * Pipeline matches rooms.ts:56-62: idempotencyMiddleware runs BEFORE rate limiters
   * so duplicate/concurrent Submit calls return the cached/in-progress 202 without 429 collision.
   */
  router.post(
    "/rooms/:slug/submit",
    requirePrincipal,
    authorizeSubmitRoomAccess,
    validateSubmitPayload,
    idempotencyMiddleware,
    limiters.userLimiter,
    limiters.ipLimiter,
    limiters.roomLimiter,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        if (!isRunnerEnabled()) {
          throw new AppError(
            "Judge service is currently unavailable",
            503,
            "SANDBOX_UNAVAILABLE"
          );
        }

        const principal = req.principal!;
        const initialRoom = req.room!;
        const body = SubmitRequestBodySchema.parse(req.body);
        const submittedBy = {
          id: principal.id,
          displayName: principal.displayName,
          type: principal.type,
        };
        const codeHash = crypto
          .createHash("sha256")
          .update(body.source, "utf8")
          .digest("hex");

        const enqueued = await roomMutationBarrier.withAdmission(
          initialRoom.id,
          async () => {
            const freshRoom = await roomRepo.findById(initialRoom.id);
            if (!freshRoom || freshRoom.status === "deleted") {
              throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
            }
            await verifySubmitPermissions(freshRoom, principal);

            if (!freshRoom.problemId) {
              throw new AppError(
                "No problem is attached to this room",
                400,
                "NO_PROBLEM_ATTACHED"
              );
            }

            const problemMeta = await problemRepo.findMetadataByIdForJudge(
              freshRoom.problemId
            );
            if (!problemMeta) {
              throw new AppError("Attached problem not found", 404, "PROBLEM_NOT_FOUND");
            }

            const problemIdStr = String(problemMeta._id);
            const allTests = await problemTestRepo.findAllTestsForJudge(problemIdStr);
            if (allTests.length === 0) {
              throw new AppError(
                "Attached problem has no configured tests",
                400,
                "NO_TESTS_CONFIGURED"
              );
            }

            const latestSnapshot = await docSnapshotRepo.getLatestSnapshot(freshRoom.id);
            const snapshotRef = latestSnapshot
              ? {
                  snapshotId: String(latestSnapshot._id),
                  docSeq: latestSnapshot.seq,
                }
              : undefined;

            const testByIndex = new Map(allTests.map((t, idx) => [idx, t] as const));
            const runnerTests = allTests.map((t, idx) => ({
              index: idx,
              timeLimitMs: t.timeLimitMs,
              input: t.input,
              expected: t.expected,
            }));

            const persistHiddenDetails = freshRoom.type === "interview";
            const queuePosition = queue.getStats().waiting + 1;

            const idempotencyKey = req.idempotencyKey;
            const idempotencyStartedAt = req.idempotencyStartedAt;

            let savedSubmission =
              idempotencyKey && idempotencyStartedAt
                ? await submissionRepo.findByLease(
                    freshRoom.id,
                    principal.id,
                    idempotencyKey,
                    idempotencyStartedAt
                  )
                : null;

            if (savedSubmission) {
              return {
                submissionId: String(savedSubmission._id),
                status: "queued" as const,
                queuePosition: savedSubmission.queuePosition ?? queuePosition,
              };
            }

            savedSubmission = await submissionRepo.createQueued({
              roomId: freshRoom.id,
              problemId: problemIdStr,
              userId: principal.id,
              submittedBy,
              language: body.language,
              codeHash,
              snapshotRef,
              ...(idempotencyKey && idempotencyStartedAt
                ? { idempotencyKey, idempotencyStartedAt }
                : {}),
              totalTests: runnerTests.length,
              queuePosition,
            });
            const createdNow = true;

            const submissionId = String(savedSubmission._id);

            const isFunctionMode =
              problemMeta.executionMode === "function" &&
              Boolean(problemMeta.entrypoint) &&
              Boolean(problemMeta.paramMeta?.length) &&
              Boolean(problemMeta.returnType);

            const driver = isFunctionMode
              ? buildFunctionDriver({
                  language: body.language,
                  source: body.source,
                  entrypoint: problemMeta.entrypoint!,
                  paramMeta: problemMeta.paramMeta!,
                  returnType: problemMeta.returnType!,
                  mutateParamIndex: problemMeta.mutateParamIndex,
                  nonce: crypto.randomBytes(16).toString("hex"),
                })
              : null;

            try {
              return queue.enqueueSubmit({
                submissionId,
                roomId: freshRoom.id,
                language: body.language,
                source: body.source,
                tests: runnerTests,
                ...(driver
                  ? {
                      batchMode: "single_container" as const,
                      wrappedSource: driver.wrappedSource,
                      driverNonce: driver.nonce,
                      compareMode: problemMeta.compareMode ?? "exact",
                      userLineOffset: driver.userLineOffset,
                      userEndLine: driver.userEndLine,
                      batchWallTimeMs: BATCH_WALL_TIME_MS,
                    }
                  : {}),
                submittedBy,
                callbacks: {
                  onQueuePosition: async (pos) => {
                    await submissionRepo.updateQueuePosition(submissionId, pos);
                  },
                  onStarted: async () => {
                    await submissionRepo.markStarted(submissionId);
                  },
                  onResult: async (judgeResult, finishedAt) => {
                    const perTest: ISubmissionPerTest[] = [];
                    const sampleDetails: SubmissionDetailEntry[] = [];
                    const hiddenDetails: SubmissionDetailEntry[] = [];

                    for (const r of judgeResult.results) {
                      const testDef = testByIndex.get(r.index);
                      if (!testDef) continue;

                      perTest.push({
                        index: r.index,
                        isHidden: testDef.isHidden,
                        verdict: r.verdict,
                        timeMs: r.timeMs,
                        ...(r.memKb !== undefined ? { memKb: r.memKb } : {}),
                      });

                      const detail: SubmissionDetailEntry = {
                        index: r.index,
                        input: testDef.input,
                        expected: testDef.expected,
                        actual: r.actual,
                        stderr: r.stderr,
                      };

                      if (testDef.isHidden === false) {
                        sampleDetails.push(detail);
                      } else if (persistHiddenDetails) {
                        hiddenDetails.push(detail);
                      }
                    }

                    const finishedDoc = await submissionRepo.markFinished(submissionId, {
                      verdictSummary: judgeResult.verdictSummary,
                      passedTests: judgeResult.passedTests,
                      totalTests: judgeResult.totalTests,
                      compileStderr: judgeResult.compileStderr ?? null,
                      totalDurationMs: judgeResult.totalDurationMs,
                      compileDurationMs: judgeResult.compileDurationMs,
                      perTest,
                      sampleDetails,
                      ...(persistHiddenDetails ? { hiddenDetails } : {}),
                      persistHiddenDetails,
                      finishedAt,
                    });

                    if (finishedDoc) {
                      await appendSubmitEvent({
                        roomId: freshRoom.id,
                        userId: principal.id,
                        submissionId,
                        verdictSummary: judgeResult.verdictSummary,
                        passedTests: judgeResult.passedTests,
                        totalTests: judgeResult.totalTests,
                      });
                      try {
                        await emitSubmissionResultPerSocket(
                          freshRoom.id,
                          finishedDoc,
                          deps.socketServer
                        );
                      } catch (emitErr) {
                        rootLogger.warn(
                          {
                            roomId: freshRoom.id,
                            submissionId,
                            errorName: emitErr instanceof Error ? emitErr.name : "Error",
                          },
                          "submissions.socket_emit_failed"
                        );
                      }
                    }
                  },
                  onInternalError: async (safeMessage, finishedAt) => {
                    const finishedDoc = await submissionRepo.markFinished(submissionId, {
                      verdictSummary: "Internal Error",
                      passedTests: 0,
                      totalTests: runnerTests.length,
                      compileStderr: safeMessage,
                      totalDurationMs: 0,
                      perTest: [],
                      sampleDetails: [],
                      persistHiddenDetails: false,
                      finishedAt,
                    });

                    if (finishedDoc) {
                      await appendSubmitEvent({
                        roomId: freshRoom.id,
                        userId: principal.id,
                        submissionId,
                        verdictSummary: "Internal Error",
                        passedTests: 0,
                        totalTests: runnerTests.length,
                      });
                      try {
                        await emitSubmissionResultPerSocket(
                          freshRoom.id,
                          finishedDoc,
                          deps.socketServer
                        );
                      } catch (emitErr) {
                        rootLogger.warn(
                          {
                            roomId: freshRoom.id,
                            submissionId,
                            errorName: emitErr instanceof Error ? emitErr.name : "Error",
                          },
                          "submissions.socket_emit_failed"
                        );
                      }
                    }
                  },
                },
              });
            } catch (err) {
              // Remove ghost queued submission row when enqueue fails (409/503).
              if (createdNow) {
                await submissionRepo.deleteById(submissionId);
              }
              throw err;
            }
          }
        );

        const payload = SubmitEnqueueResponseSchema.parse(enqueued);
        rootLogger.info(
          {
            submissionId: payload.submissionId,
            roomId: initialRoom.id,
            language: body.language,
            queuePosition: payload.queuePosition,
          },
          "Enqueued sandbox submission"
        );
        setNoStore(res);
        res.status(202).json(payload);
      } catch (err) {
        handleSubmissionRouteError(err, req, res, next);
      }
    }
  );

  router.get(
    "/rooms/:slug/submissions",
    requirePrincipal,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const principal = req.principal!;
        const slug = getParam(req.params["slug"]).trim();
        if (!slug) {
          throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
        }

        const queryParse = SubmissionListQuerySchema.safeParse(req.query);
        if (!queryParse.success) {
          throw new AppError(
            queryParse.error.issues[0]?.message ?? "Invalid query parameters",
            400,
            "VALIDATION_ERROR"
          );
        }

        const room = await roomRepo.findBySlug(slug);
        if (!room || room.status === "deleted") {
          throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
        }
        req.room = room;

        const member = await verifyActiveRoomMember(room.id, principal);
        const isInterviewer = room.type === "interview" && member.role === "interviewer";

        const { items, nextCursor } = await submissionRepo.listByRoom(room.id, {
          limit: queryParse.data.limit,
          cursor: queryParse.data.cursor,
          includeHiddenDetails: isInterviewer,
        });

        const payload = isInterviewer
          ? SubmissionListInterviewerResponseSchema.parse({
              items: items.map((doc) => toSubmissionInterviewerDto(doc)),
              nextCursor,
            })
          : SubmissionListCandidateResponseSchema.parse({
              items: items.map((doc) => toSubmissionCandidateDto(doc)),
              nextCursor,
            });

        setNoStore(res);
        res.json(payload);
      } catch (err) {
        handleSubmissionRouteError(err, req, res, next);
      }
    }
  );

  router.get(
    "/submissions/:id",
    requirePrincipal,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const principal = req.principal!;
        const submissionId = getParam(req.params["id"]).trim();
        if (!submissionId) {
          throw new AppError("Submission not found", 404, "SUBMISSION_NOT_FOUND");
        }

        // First fetch WITHOUT hiddenDetails so unauthorized callers never load hidden I/O from MongoDB.
        const baseDoc = await submissionRepo.findById(submissionId, {
          includeHiddenDetails: false,
        });
        if (!baseDoc) {
          throw new AppError("Submission not found", 404, "SUBMISSION_NOT_FOUND");
        }

        const room = await roomRepo.findById(baseDoc.roomId);
        if (!room || room.status === "deleted") {
          throw new AppError("Submission not found", 404, "SUBMISSION_NOT_FOUND");
        }
        req.room = room;

        const member = await verifyActiveRoomMember(room.id, principal);
        const isInterviewer = room.type === "interview" && member.role === "interviewer";

        const finalDoc = isInterviewer
          ? ((await submissionRepo.findById(submissionId, {
              includeHiddenDetails: true,
            })) ?? baseDoc)
          : baseDoc;

        const payload = isInterviewer
          ? toSubmissionInterviewerDto(finalDoc)
          : toSubmissionCandidateDto(finalDoc);

        setNoStore(res);
        res.json(payload);
      } catch (err) {
        handleSubmissionRouteError(err, req, res, next);
      }
    }
  );

  return router;
}

export const submissionsRouter = createSubmissionsRouter();
