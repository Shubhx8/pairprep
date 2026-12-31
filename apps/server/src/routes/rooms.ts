import { Router, Request, Response, NextFunction } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import * as Y from "yjs";
import {
  CreateRoomRequestSchema,
  JoinRoomRequestSchema,
  UpdateMemberRoleRequestSchema,
  RoomListQuerySchema,
  toRoomDto,
  toPublicRoomDto,
  toRoomMemberDto,
  toMessageDto,
  ChatHistoryQuerySchema,
  ServerEventName,
} from "@pairprep/shared";
import {
  UpdateRoomProblemRequestSchema,
  toProblemDetailDto,
} from "@pairprep/shared/problems";
import {
  INTERVIEW_EVENT_NAMES,
  INTERVIEW_TIME_LIMIT_DEFAULT_SEC,
  toInterviewStateDto,
} from "@pairprep/shared/interview";
import { SYSTEM_ACTOR_ID } from "@pairprep/shared/authorship";
import { roomRepo } from "../repos/roomRepo.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { clientMapRepo } from "../repos/clientMapRepo.js";
import {
  aliasRoomAuthorshipForShare,
  buildRoomAuthorshipData,
} from "../services/authorshipService.js";
import { eventRepo } from "../repos/eventRepo.js";
import { guestRepo } from "../repos/guestRepo.js";
import { messageRepo } from "../repos/messageRepo.js";
import { problemRepo } from "../repos/problemRepo.js";
import { docSnapshotRepo } from "../repos/docSnapshotRepo.js";
import { docUpdateRepo } from "../repos/docUpdateRepo.js";
import { registerRoomClientCacheEntry } from "../sync/hocuspocus.js";
import {
  SUPPORTED_CODE_LANGUAGES,
  buildCodeFieldName,
  seedAllProblemStarterBuffers,
} from "../sync/codeFields.js";
import {
  extractCanonicalDocText,
  flushRoom,
  getActiveLoadedDocuments,
  isRoomPersistencePending,
  queueUpdate,
} from "../sync/persistence.js";
import { getSocketServer } from "../events/socketServer.js";
import { presenceTracker } from "../events/presenceTracker.js";
import { outboxService } from "../events/outboxService.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { emitRoomEvent, endRoomAtomically } from "../services/interviewTimerService.js";
import {
  requireUser,
  requirePrincipal,
  setGuestCookie,
  clearGuestCookie,
  UserPrincipal,
} from "../middleware/identity.js";
import {
  requireMember,
  requireRole,
  requireOpenRoom,
  assertCanModifyMember,
} from "../middleware/authorization.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import {
  roomCreationLimiter,
  roomJoinLookupLimiter,
} from "../middleware/roomRateLimiter.js";
import { AppError } from "../errors/AppError.js";
import { IRoom } from "../models/rooms.js";
import { IRoomMember } from "../models/room_members.js";
import { rootLogger } from "../middleware/logger.js";
import { syncRegistry } from "../sync/syncRegistry.js";

export const roomsRouter = Router();

const PatchRoomBodySchema = z
  .object({
    title: z
      .string()
      .transform((s) =>
        s
          // eslint-disable-next-line no-control-regex
          .replace(/[\u0000-\u001F\u007F]/g, "")
          .trim()
      )
      .pipe(z.string().min(1, "Title is required").max(100, "Title must be <= 100 chars"))
      .optional(),
    newOwnerMemberDocId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Invalid member ID")
      .optional(),
  })
  .strict()
  .refine(
    (v) => v.title !== undefined || v.newOwnerMemberDocId !== undefined,
    "At least one of title or newOwnerMemberDocId must be provided"
  );

function makeRoomSettingsLimiter(limit: number) {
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
          message: "Too many room settings requests, please try again shortly",
          requestId,
        },
      });
    },
  });
}

const roomPatchLimiter = makeRoomSettingsLimiter(30);
const rotateLinkLimiter = makeRoomSettingsLimiter(10);

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

/**
 * PRD 13.1 / ROOM-1 & CONC-3: Create a new room with unguessable slug
 * Pipeline: requireUser -> idempotencyMiddleware -> roomCreationLimiter
 */
roomsRouter.post(
  "/",
  requireUser,
  idempotencyMiddleware,
  roomCreationLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parseResult = CreateRoomRequestSchema.safeParse(req.body);

      if (!parseResult.success) {
        throw new AppError(
          parseResult.error.issues.map((e) => e.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const user = req.principal as UserPrincipal;
      const rawIdempotencyKey =
        req.idempotencyKey || (req.headers["idempotency-key"] as string | undefined);
      const trimmedIdempotencyKey = rawIdempotencyKey?.trim() || undefined;

      const roomType = parseResult.data.type;
      const language = parseResult.data.language;
      const isInterview = roomType === "interview";
      const timeLimitSec = isInterview
        ? (parseResult.data.timeLimitSec ?? INTERVIEW_TIME_LIMIT_DEFAULT_SEC)
        : parseResult.data.timeLimitSec;

      let attachedProblem: Awaited<
        ReturnType<typeof problemRepo.findReadableByIdOrSlug>
      > = null;
      if (parseResult.data.problemId) {
        attachedProblem = await problemRepo.findReadableByIdOrSlug(
          parseResult.data.problemId,
          user.id
        );
        if (!attachedProblem) {
          throw new AppError("Problem not found", 404, "PROBLEM_NOT_FOUND");
        }
      }
      const canonicalProblemId = attachedProblem
        ? String(attachedProblem._id)
        : undefined;
      const creatorRole: "owner" | "interviewer" = isInterview ? "interviewer" : "owner";

      let room: IRoom;
      try {
        room = await roomRepo.createRoom({
          title: parseResult.data.title,
          type: roomType,
          language,
          problemId: canonicalProblemId,
          timeLimitSec,
          ...(isInterview
            ? {
                timerState: "idle" as const,
                timerRemainingMs:
                  (timeLimitSec ?? INTERVIEW_TIME_LIMIT_DEFAULT_SEC) * 1000,
                settings: {
                  autocompleteEnabled: true,
                  candidateCanEdit: true,
                  candidateReady: false,
                },
              }
            : {}),
          ownerId: user.id,
          idempotencyKey: trimmedIdempotencyKey,
        });
      } catch (err: unknown) {
        // Crash recovery: check if room was already created under (ownerId, idempotencyKey)
        if (
          trimmedIdempotencyKey &&
          typeof err === "object" &&
          err !== null &&
          (err as { code?: number }).code === 11000
        ) {
          const existing = await roomRepo.findByOwnerAndIdempotencyKey(
            user.id,
            trimmedIdempotencyKey
          );
          if (existing) {
            req.room = existing;
            const existingCreatorRole: "owner" | "interviewer" =
              existing.type === "interview" ? "interviewer" : "owner";
            let owner = await roomMemberRepo.findMember(existing.id, user.id);
            if (!owner) {
              owner = await roomMemberRepo.addMember({
                roomId: existing.id,
                memberId: user.id,
                displayName: user.displayName,
                role: existingCreatorRole,
                isGuest: false,
              });
            }
            const now = new Date();
            const serverNow = now.toISOString();
            res.status(201).json({
              room: toRoomDto(existing),
              currentMember: toRoomMemberDto(owner),
              serverNow,
              ...(existing.type === "interview"
                ? { interview: toInterviewStateDto(existing, now) }
                : {}),
            });
            return;
          }
        }
        throw err;
      }

      let ownerMember: IRoomMember;
      try {
        ownerMember = await roomMemberRepo.addMember({
          roomId: room.id,
          memberId: user.id,
          displayName: user.displayName,
          role: creatorRole,
          isGuest: false,
        });

        // Atomic starterCode seeding for ALL 3 languages into doc_snapshots (seq: 0)
        // using the server Y.Doc clientID registered as SYSTEM_ACTOR_ID so switching
        // languages preserves genuine Starter attribution with zero client re-inserts.
        const hasAnyStarter = Boolean(
          attachedProblem &&
          SUPPORTED_CODE_LANGUAGES.some(
            (lang) =>
              typeof attachedProblem.starterCode?.[lang] === "string" &&
              attachedProblem.starterCode[lang]!.length > 0
          )
        );
        if (attachedProblem && hasAnyStarter) {
          const ydoc = new Y.Doc();
          try {
            ydoc.transact(() => {
              seedAllProblemStarterBuffers(
                ydoc,
                String(attachedProblem._id),
                attachedProblem.starterCode,
                language
              );
            }, "server:problem_change");
            const encoded = Y.encodeStateAsUpdate(ydoc);
            await clientMapRepo.registerClient(room.id, ydoc.clientID, SYSTEM_ACTOR_ID);
            registerRoomClientCacheEntry(room.id, ydoc.clientID, SYSTEM_ACTOR_ID);
            await docSnapshotRepo.createSnapshot({
              roomId: room.id,
              seq: 0,
              state: Buffer.from(encoded),
              text: attachedProblem.starterCode?.[language] ?? "",
            });
          } finally {
            ydoc.destroy();
          }
        }
      } catch (memberErr) {
        // Compensation: if member insert or starter snapshot fails, delete the created room document
        await roomRepo.deleteRoom(room.id);
        throw memberErr;
      }

      const now = new Date();
      req.room = room;
      const serverNow = now.toISOString();
      res.status(201).json({
        room: toRoomDto(room),
        currentMember: toRoomMemberDto(ownerMember),
        serverNow,
        ...(isInterview ? { interview: toInterviewStateDto(room, now) } : {}),
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / PER-2: Retrieve my rooms (owned and joined), cursor-paginated
 */
roomsRouter.get(
  "/",
  requireUser,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parseQuery = RoomListQuerySchema.safeParse(req.query);

      if (!parseQuery.success) {
        const hasLimitError = parseQuery.error.issues.some((i) =>
          i.path.includes("limit")
        );
        if (hasLimitError) {
          throw new AppError("Invalid limit parameter", 400, "VALIDATION_ERROR");
        }
        throw new AppError("Invalid pagination cursor", 400, "INVALID_CURSOR");
      }
      const user = req.principal as UserPrincipal;
      const { rooms, nextCursor } = await roomMemberRepo.listMyRooms(
        user.id,
        parseQuery.data.limit,
        parseQuery.data.cursor
      );

      const attachedProblemIds = Array.from(
        new Set(
          rooms
            .map((r) => (r.problemId != null ? String(r.problemId) : null))
            .filter((id): id is string => Boolean(id))
        )
      );
      const problemMeta =
        attachedProblemIds.length > 0
          ? await problemRepo.findSummariesByIds(attachedProblemIds)
          : undefined;

      res.json({
        rooms: rooms.map(toRoomDto),
        nextCursor,
        ...(problemMeta && Object.keys(problemMeta).length > 0 ? { problemMeta } : {}),
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-2: Retrieve room details by unguessable slug
 * Public: returns PublicRoomDto (never other participants' details)
 * Member: returns full RoomResponse with member list
 */
roomsRouter.get(
  "/:slug",
  roomJoinLookupLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const slug = getParam(req.params.slug);

    try {
      const room = await roomRepo.findBySlug(slug);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      req.room = room;

      const currentPrincipal = req.principal;
      if (currentPrincipal) {
        const isBanned = await roomBanRepo.isBanned(
          room.id,
          currentPrincipal.type,
          currentPrincipal.id
        );
        if (isBanned) {
          throw new AppError(
            "You have been removed from this room and cannot rejoin",
            403,
            "MEMBER_BANNED"
          );
        }

        const isKicked = await roomKickRepo.isKicked(
          room.id,
          currentPrincipal.type,
          currentPrincipal.id
        );
        if (isKicked) {
          throw new AppError(
            "You have been temporarily removed from this room. Please try again later.",
            403,
            "MEMBER_KICKED"
          );
        }
      }

      const member = currentPrincipal
        ? await roomMemberRepo.findMember(room.id, currentPrincipal.id)
        : null;

      if (!member) {
        res.json({
          room: toPublicRoomDto(room),
          serverTime: new Date().toISOString(),
        });
        return;
      }

      const allMembers = await roomMemberRepo.listMembers(room.id);

      const activeConns = syncRegistry.getActiveConnectionsForRoom(room.id);
      const activeMemberIds = new Set<string>();
      for (const conn of activeConns) {
        if (conn.memberId) {
          activeMemberIds.add(conn.memberId);
        }
      }

      const onlinePresenceMembers = presenceTracker.getOnlineMembers(room.id);
      for (const p of onlinePresenceMembers) {
        if (p.memberId) activeMemberIds.add(p.memberId);
        if (p.memberDocId) activeMemberIds.add(p.memberDocId);
      }

      const distinctPrincipalIds = new Set<string>();
      for (const conn of activeConns) {
        if (conn.memberId) distinctPrincipalIds.add(conn.memberId);
      }
      for (const p of onlinePresenceMembers) {
        if (p.memberId) distinctPrincipalIds.add(p.memberId);
      }
      const onlineMemberCount = distinctPrincipalIds.size;

      const now = new Date();
      const serverNow = now.toISOString();
      res.json({
        room: toRoomDto(room),
        serverTime: serverNow,
        serverNow,
        ...(room.type === "interview"
          ? { interview: toInterviewStateDto(room, now) }
          : {}),
        currentMember: toRoomMemberDto(member, {
          isOnline:
            activeMemberIds.has(member.memberId) ||
            activeMemberIds.has(String(member._id ?? member.id ?? "")),
        }),
        members: allMembers.map((m) => {
          const docId = String(m._id ?? m.id ?? "");
          return toRoomMemberDto(m, {
            isOnline:
              activeMemberIds.has(m.memberId) ||
              (docId ? activeMemberIds.has(docId) : false),
          });
        }),
        onlineMemberCount,
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-2, ROOM-3, ROOM-4 & AUTH-3: Join room as guest or authenticated user
 */
roomsRouter.post(
  "/:slug/join",
  roomJoinLookupLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const slug = getParam(req.params.slug);

    try {
      const room = await roomRepo.findBySlug(slug);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      req.room = room;

      // Check room status first: closed means ended or archived
      if (room.status === "ended" || room.status === "archived") {
        throw new AppError(
          "This room is ended or archived and cannot be modified",
          409,
          "ROOM_CLOSED"
        );
      }

      // Check if principal is banned or kicked from this room (re-entry prevention)
      if (req.principal) {
        const isBanned = await roomBanRepo.isBanned(
          room.id,
          req.principal.type,
          req.principal.id
        );
        if (isBanned) {
          throw new AppError(
            "You have been removed from this room by the host and cannot rejoin",
            403,
            "MEMBER_BANNED"
          );
        }

        const isKicked = await roomKickRepo.isKicked(
          room.id,
          req.principal.type,
          req.principal.id
        );
        if (isKicked) {
          throw new AppError(
            "You have been temporarily removed from this room. Please try again later.",
            403,
            "MEMBER_KICKED"
          );
        }
      }

      // 1. Signed-in user join (takes precedence over any guest cookie)
      if (req.principal?.type === "user") {
        const user = req.principal;
        const existingMember = await roomMemberRepo.findMember(room.id, user.id);
        if (existingMember) {
          res.json({
            room: toRoomDto(room),
            currentMember: toRoomMemberDto(existingMember),
          });
          return;
        }

        const io = getSocketServer();
        const opId = outboxService.generateOpId(
          "join",
          room.id,
          user.id,
          String(Date.now())
        );
        const joinRole: "candidate" | "editor" =
          room.type === "interview" ? "candidate" : "editor";

        const outboxResult = await outboxService.executeDurableOperation<IRoomMember>({
          opId,
          type: "join",
          roomId: room.id,
          payload: {
            memberId: user.id,
            displayName: user.displayName,
            role: joinRole,
          },
          messageText: `${user.displayName} joined the room`,
          io,
          mutation: async () => {
            return roomMemberRepo.addMember({
              roomId: room.id,
              memberId: user.id,
              displayName: user.displayName,
              role: joinRole,
              isGuest: false,
              opId,
            });
          },
        });
        const member = outboxResult.result;

        await roomRepo.touchActivity(room.id);
        const updatedRoom = await roomRepo.findById(room.id);

        res.json({
          room: toRoomDto(updatedRoom || room),
          currentMember: toRoomMemberDto(member),
        });
        return;
      }

      // 2. Guest join
      const parseResult = JoinRoomRequestSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new AppError(
          parseResult.error.issues.map((e) => e.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const displayName = parseResult.data.displayName;

      // Same-room guest rejoin
      const guestJoinRole: "candidate" | "editor" =
        room.type === "interview" ? "candidate" : "editor";
      if (req.principal?.type === "guest" && req.principal.roomId === room.id) {
        const member = await roomMemberRepo.addMember({
          roomId: room.id,
          memberId: req.principal.id,
          displayName,
          role: guestJoinRole,
          isGuest: true,
          guestExpiresAt: req.principal.guest.expiresAt,
        });

        await roomRepo.touchActivity(room.id);
        const updatedRoom = await roomRepo.findById(room.id);

        res.json({
          room: toRoomDto(updatedRoom || room),
          currentMember: toRoomMemberDto(member),
        });
        return;
      }

      // Cross-room guest join or anonymous new guest
      const oldRoomId =
        req.principal?.type === "guest" && req.principal.roomId !== room.id
          ? req.principal.roomId
          : undefined;
      const oldGuestId = oldRoomId ? req.principal?.id : undefined;

      // Create new Room B guest document first
      const guestDoc = await guestRepo.createGuest(displayName, room.id);
      let member: IRoomMember;
      try {
        const io = getSocketServer();
        const opId = outboxService.generateOpId(
          "join",
          room.id,
          guestDoc.id,
          String(Date.now())
        );

        const outboxResult = await outboxService.executeDurableOperation<IRoomMember>({
          opId,
          type: "join",
          roomId: room.id,
          payload: {
            memberId: guestDoc.id,
            displayName: guestDoc.displayName,
            role: guestJoinRole,
          },
          messageText: `${guestDoc.displayName} joined the room`,
          io,
          mutation: async () => {
            return roomMemberRepo.addMember({
              roomId: room.id,
              memberId: guestDoc.id,
              displayName: guestDoc.displayName,
              role: guestJoinRole,
              isGuest: true,
              guestExpiresAt: guestDoc.expiresAt,
              opId,
            });
          },
        });
        member = outboxResult.result;
      } catch (addErr) {
        // On join failure (e.g. ROOM_FULL), delete the guest created in that request
        await guestRepo.deleteGuest(guestDoc.id);
        throw addErr;
      }

      // Set new cookie for Room B
      setGuestCookie(res, guestDoc.id);

      // Await cleanup of old Room A membership before responding (Item 13 & Phase 17)
      if (oldRoomId && oldGuestId) {
        try {
          const io = getSocketServer();
          const departureOpId = outboxService.generateOpId(
            "remove",
            oldRoomId,
            oldGuestId,
            String(Date.now())
          );
          const resetOldState: { room: IRoom | null } = { room: null };
          await outboxService.executeDurableOperation({
            opId: departureOpId,
            type: "remove",
            roomId: oldRoomId,
            payload: {
              memberId: oldGuestId,
              memberDocId: oldGuestId,
            },
            io,
            mutation: async () => {
              return roomMutationBarrier.withAdmission(oldRoomId, async () => {
                const oldMember = await roomMemberRepo.findMember(oldRoomId, oldGuestId);
                const removed = await roomMemberRepo.removeByMemberId(
                  oldRoomId,
                  oldGuestId,
                  departureOpId
                );
                if (removed && oldMember?.role === "candidate") {
                  resetOldState.room =
                    await roomRepo.resetCandidateReadyIfOpen(oldRoomId);
                }
                return removed;
              });
            },
          });
          if (resetOldState.room) {
            const now = new Date();
            emitRoomEvent(oldRoomId, INTERVIEW_EVENT_NAMES.STATE, {
              roomId: oldRoomId,
              serverNow: now.toISOString(),
              interview: toInterviewStateDto(resetOldState.room, now),
            });
          }
          await guestRepo.deleteGuest(oldGuestId);
        } catch (err) {
          const errorName = err instanceof Error ? err.name : "UnknownError";
          rootLogger.warn({ errorName }, "Old room guest cleanup failed");
        }
      }

      await roomRepo.touchActivity(room.id);
      const updatedRoom = await roomRepo.findById(room.id);

      res.json({
        room: toRoomDto(updatedRoom || room),
        currentMember: toRoomMemberDto(member),
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / P0-A: Voluntary room departure
 */
roomsRouter.post(
  "/:slug/leave",
  requirePrincipal,
  idempotencyMiddleware,
  requireMember,
  requireOpenRoom,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const room = req.room!;
      const member = req.roomMember!;

      if (member.role === "owner" || member.memberId === room.ownerId) {
        throw new AppError(
          "The room owner cannot leave the room. End or delete the session instead.",
          400,
          "CANNOT_LEAVE_AS_OWNER"
        );
      }

      // Immediately terminate active WebSocket connections for departing member (< 1s revocation)
      syncRegistry.closeConnectionsForMember(room.id, member.memberId, 1000, "left");

      // Durable outbox operation for voluntary departure (reason: "left")
      const io = getSocketServer();
      const opId = outboxService.generateOpId(
        "remove",
        room.id,
        member.id,
        String(Date.now())
      );

      const resetLeaveState: { room: IRoom | null } = { room: null };
      await outboxService.executeDurableOperation({
        opId,
        type: "remove",
        roomId: room.id,
        payload: {
          memberDocId: member.id,
          memberId: member.memberId,
          reason: "left",
        },
        messageText: `${member.displayName} left the room`,
        io,
        mutation: async () => {
          return roomMutationBarrier.withAdmission(room.id, async () => {
            const removed = await roomMemberRepo.removeMember(room.id, member.id, opId);
            if (removed && room.type === "interview" && member.role === "candidate") {
              resetLeaveState.room = await roomRepo.resetCandidateReadyIfOpen(room.id);
            }
            return removed;
          });
        },
      });

      if (resetLeaveState.room) {
        const now = new Date();
        emitRoomEvent(room.id, INTERVIEW_EVENT_NAMES.STATE, {
          roomId: room.id,
          serverNow: now.toISOString(),
          interview: toInterviewStateDto(resetLeaveState.room, now),
        });
      }

      // Disconnect member Socket.IO sockets after broadcast has gone out (< 1s revocation)
      presenceTracker.disconnectMemberSockets(room.id, member.id);

      // Clear guest cookie and delete guest identity if guest
      if (req.principal?.type === "guest") {
        clearGuestCookie(res);
        try {
          await guestRepo.deleteGuest(member.memberId);
        } catch (err) {
          rootLogger.warn({ err }, "Failed to delete departing guest document");
        }
      }

      await roomRepo.touchActivity(room.id);

      res.json({ status: "ok" });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-3: Change participant role (owner only)
 */
roomsRouter.patch(
  "/:slug/members/:id",
  requirePrincipal,
  idempotencyMiddleware,
  requireMember,
  requireRole(["owner", "interviewer"]),
  requireOpenRoom,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const targetId = getParam(req.params.id);
      const parseResult = UpdateMemberRoleRequestSchema.safeParse(req.body);

      if (!parseResult.success) {
        throw new AppError(
          parseResult.error.issues.map((e) => e.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const room = req.room!;
      if (room.type === "interview") {
        throw new AppError(
          "Roles cannot be changed in interview rooms",
          400,
          "CANNOT_CHANGE_INTERVIEW_ROLE"
        );
      }
      // Accept only the membership id
      const targetMember = await roomMemberRepo.findMemberByDocId(room.id, targetId);

      if (!targetMember) {
        throw new AppError("Participant not found in this room", 404, "MEMBER_NOT_FOUND");
      }

      assertCanModifyMember(room, targetMember, "demote");

      const previousRole = targetMember.role;
      const newRole = parseResult.data.role;

      // Coordinate outbox durable operation and Socket.IO broadcast
      const io = getSocketServer();
      const opId = outboxService.generateOpId(
        "role_change",
        room.id,
        targetMember.id,
        String(Date.now())
      );

      let updatedMember: IRoomMember | null = null;
      await outboxService.executeDurableOperation({
        opId,
        type: "role_change",
        roomId: room.id,
        payload: {
          memberDocId: targetMember.id,
          memberId: targetMember.memberId,
          role: newRole,
          previousRole,
        },
        messageText: `${targetMember.displayName}'s role was changed from ${previousRole} to ${newRole}`,
        io,
        mutation: async () => {
          updatedMember = await roomMemberRepo.updateRole(
            room.id,
            targetMember.id,
            newRole,
            opId
          );
          return updatedMember;
        },
      });

      // Update in-memory presence tracking
      presenceTracker.updateMemberRole(targetMember.id, newRole);

      // Coordinate live sync permissions with syncRegistry (< 1s revocation)
      if (newRole === "viewer") {
        syncRegistry.setMemberReadOnly(room.id, targetMember.memberId, true, "viewer");
      } else if (room.status !== "ended" && room.status !== "archived") {
        syncRegistry.setMemberReadOnly(room.id, targetMember.memberId, false, newRole);
      }

      await roomRepo.touchActivity(room.id);
      const updatedRoom = await roomRepo.findById(room.id);

      res.json({
        room: toRoomDto(updatedRoom || room),
        member: updatedMember ? toRoomMemberDto(updatedMember) : undefined,
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / SEC-7 / ROOM-3: Remove participant from room (owner only)
 */
roomsRouter.delete(
  "/:slug/members/:id",
  requirePrincipal,
  requireMember,
  requireRole(["owner", "interviewer"]),
  requireOpenRoom,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const targetId = getParam(req.params.id);

    try {
      const room = req.room!;
      // Accept only the membership id
      const targetMember = await roomMemberRepo.findMemberByDocId(room.id, targetId);

      if (!targetMember) {
        throw new AppError("Participant not found in this room", 404, "MEMBER_NOT_FOUND");
      }

      assertCanModifyMember(room, targetMember, "remove");

      // Prevent owner self-ban explicitly
      if (targetMember.memberId === req.principal!.id) {
        throw new AppError(
          "Room owner cannot remove or ban themselves",
          400,
          "CANNOT_REMOVE_OWNER"
        );
      }

      // Differentiate temporary kick vs permanent ban
      const action =
        (req.query.action as string) || (req.body?.action as string) || "ban";
      const targetPrincipalType = targetMember.isGuest ? "guest" : "user";

      if (action === "kick") {
        // Record temporary kick restriction with expiration timestamp
        await roomKickRepo.recordKick(
          room.id,
          { id: targetMember.memberId, type: targetPrincipalType },
          req.principal!.id
        );
      } else {
        // Record permanent ban in canonical room_bans collection (P0-D)
        await roomBanRepo.banPrincipal(
          room.id,
          { id: targetMember.memberId, type: targetPrincipalType },
          req.principal!.id,
          "kicked_by_owner"
        );
      }

      // Immediately terminate active WebSocket connections for removed member (< 1s revocation)
      syncRegistry.closeConnectionsForMember(
        room.id,
        targetMember.memberId,
        4003,
        action === "kick" ? "kicked" : "removed"
      );

      // Durable outbox operation for member removal (CH-3 Option A departure notice)
      const io = getSocketServer();
      const opId = outboxService.generateOpId(
        "remove",
        room.id,
        targetMember.id,
        String(Date.now())
      );

      const resetRemoveState: { room: IRoom | null } = { room: null };
      await outboxService.executeDurableOperation({
        opId,
        type: "remove",
        roomId: room.id,
        payload: {
          memberDocId: targetMember.id,
          memberId: targetMember.memberId,
          reason: action === "kick" ? "kicked" : "removed",
        },
        messageText: `${targetMember.displayName} was ${action === "kick" ? "kicked" : "permanently banned"} from the room by the owner`,
        io,
        mutation: async () => {
          return roomMutationBarrier.withAdmission(room.id, async () => {
            const removed = await roomMemberRepo.removeMember(
              room.id,
              targetMember.id,
              opId
            );
            if (
              removed &&
              room.type === "interview" &&
              targetMember.role === "candidate"
            ) {
              resetRemoveState.room = await roomRepo.resetCandidateReadyIfOpen(room.id);
            }
            return removed;
          });
        },
      });

      if (resetRemoveState.room) {
        const now = new Date();
        emitRoomEvent(room.id, INTERVIEW_EVENT_NAMES.STATE, {
          roomId: room.id,
          serverNow: now.toISOString(),
          interview: toInterviewStateDto(resetRemoveState.room, now),
        });
      }

      // Disconnect member Socket.IO sockets after broadcast has gone out (< 1s revocation)
      presenceTracker.disconnectMemberSockets(room.id, targetMember.id);

      await roomRepo.touchActivity(room.id);

      res.json({ status: "ok", action });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-6: End session (owner only, idempotent)
 */
roomsRouter.post(
  "/:slug/end",
  requirePrincipal,
  idempotencyMiddleware,
  requireMember,
  requireRole(["owner", "interviewer"]),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const room = req.room!;
      const { room: endedRoom } = await endRoomAtomically(room.id, "manual");
      const now = new Date();
      const serverNow = now.toISOString();
      res.json({
        room: toRoomDto(endedRoom),
        ...(endedRoom.type === "interview"
          ? { interview: toInterviewStateDto(endedRoom, now), serverNow }
          : {}),
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-6 (P2): Rename room and/or transfer ownership (practice rooms only).
 * Pipeline: requireUser -> requireMember -> requireOpenRoom -> roomPatchLimiter -> idempotencyMiddleware
 */
roomsRouter.patch(
  "/:slug",
  requireUser,
  requireMember,
  requireOpenRoom,
  roomPatchLimiter,
  idempotencyMiddleware,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const initialRoom = req.room!;
      if (initialRoom.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      if (initialRoom.ownerId !== req.principal!.id) {
        throw new AppError(
          "Only the room owner can update room settings",
          403,
          "FORBIDDEN"
        );
      }

      const parsed = PatchRoomBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => i.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      let currentRoom = initialRoom;

      if (parsed.data.title !== undefined) {
        const renamed = await roomRepo.renameRoom(initialRoom.id, parsed.data.title);
        if (!renamed) {
          throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
        }
        currentRoom = renamed;
        emitRoomEvent(currentRoom.id, ServerEventName.ROOM_UPDATED, {
          roomId: currentRoom.id,
          title: currentRoom.title,
        });
      }

      if (parsed.data.newOwnerMemberDocId !== undefined) {
        const transfer = await roomRepo.transferOwnership(
          currentRoom.id,
          req.principal!.id,
          parsed.data.newOwnerMemberDocId
        );
        currentRoom = transfer.room;

        emitRoomEvent(currentRoom.id, ServerEventName.ROOM_ROLE_CHANGED, {
          roomId: currentRoom.id,
          memberDocId: transfer.newOwnerMemberDocId,
          memberId: transfer.newOwnerId,
          newRole: "owner",
        });
        if (transfer.previousOwnerMemberDocId) {
          emitRoomEvent(currentRoom.id, ServerEventName.ROOM_ROLE_CHANGED, {
            roomId: currentRoom.id,
            memberDocId: transfer.previousOwnerMemberDocId,
            memberId: req.principal!.id,
            newRole: "editor",
          });
        }
        emitRoomEvent(currentRoom.id, ServerEventName.ROOM_OWNERSHIP_TRANSFERRED, {
          roomId: currentRoom.id,
          previousOwnerId: req.principal!.id,
          newOwnerId: transfer.newOwnerId,
          newOwnerMemberDocId: transfer.newOwnerMemberDocId,
        });
      }

      res.json({ room: toRoomDto(currentRoom) });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-6 (P2): Rotate unguessable invite slug immediately.
 * Connected sockets receive `room:link_rotated` and stay synced on the same `roomId`.
 */
roomsRouter.post(
  "/:slug/rotate-link",
  requireUser,
  requireMember,
  rotateLinkLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const room = req.room!;
      if (room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      if (room.ownerId !== req.principal!.id) {
        throw new AppError(
          "Only the room owner can rotate the invite link",
          403,
          "FORBIDDEN"
        );
      }

      const oldSlug = room.slug;
      const rotated = await roomRepo.rotateSlug(room.id);
      if (!rotated) {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }

      emitRoomEvent(rotated.room.id, ServerEventName.ROOM_LINK_ROTATED, {
        roomId: rotated.room.id,
        oldSlug,
        newSlug: rotated.newSlug,
      });

      res.json({
        slug: rotated.newSlug,
        room: toRoomDto(rotated.room),
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / ROOM-6: Delete room (owner / interview creator only, cascade children first)
 */
roomsRouter.delete(
  "/:slug",
  requireUser,
  idempotencyMiddleware,
  requireMember,
  requireRole(["owner", "interviewer"]),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const room = req.room!;
      if (room.ownerId !== req.principal!.id) {
        throw new AppError(
          "Only the room creator can delete this room",
          403,
          "FORBIDDEN"
        );
      }

      // Durable room deletion (H-1, H-2, M-1)
      const io = getSocketServer();
      await outboxService.executeRoomDeletion({
        roomId: room.id,
        slug: room.slug,
        io,
      });

      await clientMapRepo.deleteByRoom(room.id);
      res.status(204).end();
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / INT-4: Retrieve the attached problem for a room (members only, incl. guest candidates
 * and interviewer-attached private PB-4 problems). Never reads `problem_tests`.
 */
roomsRouter.get(
  "/:slug/problem",
  requirePrincipal,
  requireMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    try {
      const room = req.room!;
      if (!room.problemId) {
        throw new AppError("No problem attached to this room", 404, "PROBLEM_NOT_FOUND");
      }

      const problem = await problemRepo.findDetailByIdForRoom(room.problemId);
      if (!problem) {
        throw new AppError("Problem not found", 404, "PROBLEM_NOT_FOUND");
      }

      res.json(toProblemDetailDto(problem));
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / INT-4 / PB-2: Attach, swap, or clear the room's problem while `open`.
 * Seeds starterCode into either the cold `seq: 0` snapshot OR the hot in-RAM Y.Doc
 * (with explicit persistence flush) iff the document has not been edited yet.
 */
roomsRouter.patch(
  "/:slug/problem",
  requirePrincipal,
  requireMember,
  requireRole(["owner", "interviewer"]),
  requireOpenRoom,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parseResult = UpdateRoomProblemRequestSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new AppError(
          parseResult.error.issues.map((e) => e.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const room = req.room!;
      const callerId = req.principal!.id;
      let nextProblem: Awaited<ReturnType<typeof problemRepo.findReadableByIdOrSlug>> =
        null;
      if (parseResult.data.problemId !== null) {
        nextProblem = await problemRepo.findReadableByIdOrSlug(
          parseResult.data.problemId,
          callerId
        );
        if (!nextProblem) {
          throw new AppError("Problem not found", 404, "PROBLEM_NOT_FOUND");
        }
      }
      const canonicalProblemId = nextProblem ? String(nextProblem._id) : null;

      let updatedRoom: IRoom | null = null;
      let codeSeeded = false;
      let seededSystemClientId: number | null = null;

      await roomMutationBarrier.withAdmission(room.id, async () => {
        const currentRoom = await roomRepo.findById(room.id);
        if (!currentRoom || currentRoom.status !== "open") {
          throw new AppError(
            "Problem can only be changed before the room starts",
            409,
            "ROOM_CLOSED"
          );
        }

        const prevProblem = currentRoom.problemId
          ? await problemRepo.findDetailByIdForRoom(currentRoom.problemId)
          : null;
        const prevStarter = prevProblem?.starterCode?.[currentRoom.language] ?? "";
        const nextStarter = nextProblem?.starterCode?.[currentRoom.language] ?? "";

        const areAllProblemBuffersUntouched = (targetDoc: Y.Doc): boolean => {
          const currentActive = extractCanonicalDocText(
            targetDoc,
            currentRoom.problemId,
            currentRoom.language
          );
          if (currentActive !== "" && currentActive !== prevStarter) {
            return false;
          }
          if (targetDoc.share.has("code")) {
            const legacyText = targetDoc.getText("code").toString();
            if (legacyText !== "" && legacyText !== prevStarter) {
              return false;
            }
          }
          for (const lang of SUPPORTED_CODE_LANGUAGES) {
            const scoped = buildCodeFieldName(currentRoom.problemId, lang);
            if (!targetDoc.share.has(scoped)) continue;
            const text = targetDoc.getText(scoped).toString();
            const expectedStarter = prevProblem?.starterCode?.[lang] ?? "";
            if (text !== "" && text !== expectedStarter) {
              return false;
            }
          }
          return true;
        };

        updatedRoom = await roomRepo.updateProblemId(currentRoom.id, canonicalProblemId);
        if (!updatedRoom) {
          throw new AppError(
            "Problem can only be changed before the room starts",
            409,
            "ROOM_CLOSED"
          );
        }

        if (!isRoomPersistencePending(currentRoom.id)) {
          const liveDoc = getActiveLoadedDocuments().get(currentRoom.id);
          if (liveDoc) {
            if (areAllProblemBuffersUntouched(liveDoc)) {
              const captured: Uint8Array[] = [];
              const onUpdate = (u: Uint8Array) => captured.push(u);
              liveDoc.on("update", onUpdate);
              try {
                liveDoc.transact(() => {
                  seedAllProblemStarterBuffers(
                    liveDoc,
                    canonicalProblemId,
                    nextProblem?.starterCode ?? null,
                    currentRoom.language
                  );
                  if (liveDoc.share.has("code")) {
                    const legacyText = liveDoc.getText("code");
                    if (legacyText.length > 0) {
                      legacyText.delete(0, legacyText.length);
                    }
                  }
                  // Clear stale legacy per-language drafts for the newly attached problem
                  const draftsMap = liveDoc.getMap<string>("languageDrafts");
                  const prefix = `${canonicalProblemId ?? "freeform"}:`;
                  for (const key of Array.from(draftsMap.keys())) {
                    if (key.startsWith(prefix)) draftsMap.delete(key);
                  }
                }, "server:problem_change");
              } finally {
                liveDoc.off("update", onUpdate);
              }
              if (captured.length > 0) {
                await clientMapRepo.registerClient(
                  currentRoom.id,
                  liveDoc.clientID,
                  SYSTEM_ACTOR_ID
                );
                registerRoomClientCacheEntry(
                  currentRoom.id,
                  liveDoc.clientID,
                  SYSTEM_ACTOR_ID
                );
                seededSystemClientId = liveDoc.clientID;
                const merged =
                  captured.length === 1 ? captured[0]! : Y.mergeUpdates(captured);
                queueUpdate(currentRoom.id, "system:problem_change", merged, liveDoc);
                await flushRoom(currentRoom.id, true);
              }
              codeSeeded = true;
            }
          } else {
            const updates = await docUpdateRepo.getUpdatesSince(currentRoom.id, 0);
            const onlyServerUpdates =
              updates.length === 0 ||
              updates.every((u) => u.authorId === "system:problem_change");
            if (onlyServerUpdates) {
              const latestSnap = await docSnapshotRepo.getLatestSnapshot(currentRoom.id);
              const ydoc = new Y.Doc();
              try {
                if (latestSnap?.state && latestSnap.state.length > 0) {
                  Y.applyUpdate(ydoc, latestSnap.state);
                }
                const lastSnapSeq = latestSnap?.seq ?? 0;
                for (const u of updates) {
                  if (u.seq > lastSnapSeq && u.update && u.update.length > 0) {
                    Y.applyUpdate(ydoc, u.update);
                  }
                }
                if (areAllProblemBuffersUntouched(ydoc)) {
                  const hasAnyNextStarter = Boolean(
                    nextProblem &&
                    SUPPORTED_CODE_LANGUAGES.some(
                      (lang) =>
                        typeof nextProblem.starterCode?.[lang] === "string" &&
                        nextProblem.starterCode[lang]!.length > 0
                    )
                  );
                  if (updates.length === 0) {
                    await docSnapshotRepo.deleteByRoom(currentRoom.id);
                    if (nextProblem && hasAnyNextStarter) {
                      const nextDoc = new Y.Doc();
                      try {
                        nextDoc.transact(() => {
                          seedAllProblemStarterBuffers(
                            nextDoc,
                            canonicalProblemId,
                            nextProblem.starterCode,
                            currentRoom.language
                          );
                        }, "server:problem_change");
                        const encoded = Y.encodeStateAsUpdate(nextDoc);
                        await clientMapRepo.registerClient(
                          currentRoom.id,
                          nextDoc.clientID,
                          SYSTEM_ACTOR_ID
                        );
                        registerRoomClientCacheEntry(
                          currentRoom.id,
                          nextDoc.clientID,
                          SYSTEM_ACTOR_ID
                        );
                        seededSystemClientId = nextDoc.clientID;
                        await docSnapshotRepo.createSnapshot({
                          roomId: currentRoom.id,
                          seq: 0,
                          state: Buffer.from(encoded),
                          text: nextStarter,
                        });
                      } finally {
                        nextDoc.destroy();
                      }
                    }
                  } else {
                    const captured: Uint8Array[] = [];
                    const onUpdate = (u: Uint8Array) => captured.push(u);
                    ydoc.on("update", onUpdate);
                    try {
                      ydoc.transact(() => {
                        seedAllProblemStarterBuffers(
                          ydoc,
                          canonicalProblemId,
                          nextProblem?.starterCode ?? null,
                          currentRoom.language
                        );
                        if (ydoc.share.has("code")) {
                          const legacyText = ydoc.getText("code");
                          if (legacyText.length > 0) {
                            legacyText.delete(0, legacyText.length);
                          }
                        }
                        const draftsMap = ydoc.getMap<string>("languageDrafts");
                        const prefix = `${canonicalProblemId ?? "freeform"}:`;
                        for (const key of Array.from(draftsMap.keys())) {
                          if (key.startsWith(prefix)) draftsMap.delete(key);
                        }
                      }, "server:problem_change");
                    } finally {
                      ydoc.off("update", onUpdate);
                    }
                    const nextSeq = updates[updates.length - 1]!.seq + 1;
                    const delta =
                      captured.length === 1 ? captured[0]! : Y.mergeUpdates(captured);
                    await clientMapRepo.registerClient(
                      currentRoom.id,
                      ydoc.clientID,
                      SYSTEM_ACTOR_ID
                    );
                    registerRoomClientCacheEntry(
                      currentRoom.id,
                      ydoc.clientID,
                      SYSTEM_ACTOR_ID
                    );
                    seededSystemClientId = ydoc.clientID;
                    await docUpdateRepo.appendUpdate({
                      roomId: currentRoom.id,
                      seq: nextSeq,
                      authorId: "system:problem_change",
                      update: Buffer.from(delta),
                    });
                    const fullState = Y.encodeStateAsUpdate(ydoc);
                    await docSnapshotRepo.createSnapshot({
                      roomId: currentRoom.id,
                      seq: nextSeq,
                      state: Buffer.from(fullState),
                      text: nextStarter,
                    });
                  }
                  codeSeeded = true;
                }
              } finally {
                ydoc.destroy();
              }
            }
          }
        }
      });

      emitRoomEvent(room.id, ServerEventName.ROOM_PROBLEM_CHANGED, {
        roomId: room.id,
        problemId: canonicalProblemId,
        ...(seededSystemClientId !== null
          ? { systemClientId: seededSystemClientId }
          : {}),
      });

      try {
        await eventRepo.appendEvent({
          roomId: room.id,
          userId: callerId,
          type: "problem",
          payload: {
            title: nextProblem ? nextProblem.title : "Cleared problem",
          },
        });
      } catch (eventErr) {
        rootLogger.warn(
          {
            roomId: room.id,
            errorName: eventErr instanceof Error ? eventErr.name : "Error",
          },
          "Failed to append problem change replay event"
        );
      }

      res.json({
        room: toRoomDto(updatedRoom!),
        codeSeeded,
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * PRD 13.1 / CH-1 & CH-2: Get room chat messages (cursor paginated)
 * Pipeline: requirePrincipal -> requireMember (viewers allowed!)
 * Supports ?limit=50 (max 100), ?beforeSeq, ?afterSeq
 */
roomsRouter.get(
  "/:slug/messages",
  requirePrincipal,
  requireMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const room = req.room!;
      const parseQuery = ChatHistoryQuerySchema.safeParse(req.query);

      if (!parseQuery.success) {
        throw new AppError(
          parseQuery.error.issues.map((e) => e.message).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const { limit, beforeSeq, afterSeq } = parseQuery.data;

      const historyResult = await messageRepo.getMessages(room.id, {
        limit,
        beforeSeq,
        afterSeq,
      });

      res.json({
        messages: historyResult.messages.map(toMessageDto),
        hasMore: historyResult.hasMore,
        nextCursor: historyResult.nextCursor,
        oldestSeq: historyResult.oldestSeq,
        newestSeq: historyResult.newestSeq,
      });
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

/**
 * Optional T25 share-token verifier hook for `GET /api/v1/rooms/:slug/authorship?share=...`.
 * Returns the verified roomId if the share token grants read access, or null otherwise.
 */
let authorshipShareTokenVerifier:
  ((token: string, roomId: string) => Promise<boolean>) | null = null;

export function setAuthorshipShareTokenVerifier(
  verifier: ((token: string, roomId: string) => Promise<boolean>) | null
): void {
  authorshipShareTokenVerifier = verifier;
}

/**
 * GET /api/v1/rooms/:slug/authorship (PRD ATTR-1, ATTR-4, ATTR-8)
 * Returns server-trusted `client_map` mappings and participant metadata.
 * `clientMap` includes `{ [cid]: "__system__" }` for starter code while `authors[]`
 * omits `"__system__"`. Never trusts browser awareness claims or leaks emails.
 */
roomsRouter.get(
  "/:slug/authorship",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const slug = getParam(req.params.slug);
      const room = await roomRepo.findBySlug(slug);
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      req.room = room;

      const shareToken =
        typeof req.query["share"] === "string" ? req.query["share"].trim() : "";
      let authorizedByShare = false;
      if (shareToken) {
        if (!authorshipShareTokenVerifier) {
          throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
        }
        authorizedByShare = await authorshipShareTokenVerifier(shareToken, room.id);
        if (!authorizedByShare) {
          throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
        }
      }

      if (!authorizedByShare) {
        const principal = req.principal;
        if (!principal) {
          throw new AppError("Authentication required", 401, "UNAUTHORIZED");
        }
        const isBanned = await roomBanRepo.isBanned(
          room.id,
          principal.type,
          principal.id
        );
        if (isBanned) {
          throw new AppError(
            "You have been removed from this room and cannot access it",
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
            "You have been temporarily removed from this room.",
            403,
            "MEMBER_KICKED"
          );
        }
        const member = await roomMemberRepo.findMember(room.id, principal.id);
        if (!member) {
          throw new AppError("You are not a member of this room", 403, "NOT_A_MEMBER");
        }
      }

      const payload = await buildRoomAuthorshipData(room.id);
      const responsePayload = authorizedByShare
        ? (() => {
            const aliased = aliasRoomAuthorshipForShare(payload);
            return {
              roomId: payload.roomId,
              authors: aliased.authors,
              clientMap: aliased.clientMap,
            };
          })()
        : payload;
      res.setHeader("Cache-Control", "no-store");
      res.json(responsePayload);
    } catch (err) {
      handleRouteError(err, req, res, next);
    }
  }
);

function handleRouteError(
  err: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  next(err);
}
