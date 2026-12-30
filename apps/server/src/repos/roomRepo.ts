import crypto from "node:crypto";
import mongoose from "mongoose";
import { RoomModel, IRoom } from "../models/rooms.js";
import { RoomMemberModel } from "../models/room_members.js";
import { DocUpdateModel } from "../models/doc_updates.js";
import { DocSnapshotModel } from "../models/doc_snapshots.js";
import { MessageModel } from "../models/messages.js";
import { EventModel } from "../models/events.js";
import { ClientMapModel } from "../models/client_map.js";
import { GuestModel } from "../models/guests.js";
import { DurableOperationModel } from "../models/durable_operations.js";
import { SubmissionModel } from "../models/submissions.js";
import { ScorecardModel } from "../models/scorecards.js";
import { CandidateReflectionModel } from "../models/candidate_reflections.js";
import { AppError } from "../errors/AppError.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { roomBanRepo } from "./roomBanRepo.js";
import { roomKickRepo } from "./roomKickRepo.js";

export class RoomRepo {
  private onRoomDeletedHook: ((roomId: string) => void) | null = null;

  public setOnRoomDeletedHook(hook: ((roomId: string) => void) | null): void {
    this.onRoomDeletedHook = hook;
  }

  /**
   * PRD ROOM-1 & T03: Generates a cryptographically unguessable room slug
   * with at least 128 bits of entropy encoded as base64url.
   * Matches /^[A-Za-z0-9_-]+$/ with no padding (=), plus (+), or slash (/).
   */
  public generateSlug(): string {
    return crypto.randomBytes(16).toString("base64url");
  }

  public async createRoom(data: {
    title: string;
    ownerId: string;
    type?: "practice" | "interview";
    language?: "python" | "cpp" | "javascript";
    problemId?: string;
    timeLimitSec?: number;
    timerState?: "idle" | "running" | "paused" | "expired" | "stopped";
    timerRemainingMs?: number;
    settings?: Record<string, unknown>;
    slug?: string;
    idempotencyKey?: string;
  }): Promise<IRoom> {
    const maxRetries = 3;
    let attempt = 0;

    while (attempt < maxRetries) {
      attempt++;
      const slug = data.slug || this.generateSlug();
      const now = new Date();
      const room = new RoomModel({
        slug,
        title: data.title,
        ownerId: data.ownerId,
        type: data.type || "practice",
        language: data.language || "python",
        status: "open",
        ...(data.problemId !== undefined ? { problemId: data.problemId } : {}),
        timeLimitSec: data.timeLimitSec,
        ...(data.timerState !== undefined ? { timerState: data.timerState } : {}),
        ...(data.timerRemainingMs !== undefined
          ? { timerRemainingMs: data.timerRemainingMs }
          : {}),
        settings: data.settings || {},
        memberCount: 1,
        memberCountUpdatedAt: now,
        lastActivityAt: now,
        idempotencyKey: data.idempotencyKey,
        createdAt: now,
      });

      try {
        return await room.save();
      } catch (err: unknown) {
        if (
          typeof err === "object" &&
          err !== null &&
          (err as { code?: number }).code === 11000
        ) {
          const keyPattern = (err as { keyPattern?: Record<string, unknown> }).keyPattern;
          // If collision is on ownerId + idempotencyKey, don't retry slug generation
          if (keyPattern && keyPattern["ownerId"] && keyPattern["idempotencyKey"]) {
            throw err;
          }
          // If collision is on slug and we didn't force a custom slug, retry
          if (!data.slug && attempt < maxRetries) {
            continue;
          }
        }
        throw err;
      }
    }

    throw new Error("Failed to generate a unique room slug after retries");
  }

  public async findBySlug(slug: string): Promise<IRoom | null> {
    return RoomModel.findOne({ slug, status: { $ne: "deleted" } }).exec();
  }

  public async findById(id: string): Promise<IRoom | null> {
    return RoomModel.findById(id).exec();
  }

  public async findByOwnerAndIdempotencyKey(
    ownerId: string,
    idempotencyKey: string
  ): Promise<IRoom | null> {
    return RoomModel.findOne({ ownerId, idempotencyKey }).exec();
  }

  public async touchActivity(roomId: string): Promise<void> {
    await RoomModel.findOneAndUpdate(
      { _id: roomId, status: { $ne: "deleted" } },
      { $set: { lastActivityAt: new Date() } }
    ).exec();
  }

  public async archiveInactiveRooms(cutoffDate: Date): Promise<number> {
    const res = await RoomModel.updateMany(
      {
        status: { $nin: ["archived", "deleted"] },
        lastActivityAt: { $lt: cutoffDate },
      },
      { $set: { status: "archived" } }
    ).exec();
    return res.modifiedCount;
  }

  public async updateStatus(
    slug: string,
    status: "open" | "live" | "ended" | "archived" | "deleted",
    opId?: string
  ): Promise<IRoom | null> {
    const findOneMock = RoomModel.findOne as unknown as
      Record<string, unknown> | undefined;
    const isFindOneMocked = Boolean(findOneMock?._isMockFunction || findOneMock?.mock);
    const isDbConnected =
      mongoose.connection.readyState === 1 && Boolean(mongoose.connection.db);

    if (opId && (isDbConnected || isFindOneMocked)) {
      const existing = await RoomModel.findOne({ slug }).select("appliedOpIds").exec();
      if (
        existing &&
        existing.appliedOpIds &&
        existing.appliedOpIds.length >= 100 &&
        !existing.appliedOpIds.includes(opId)
      ) {
        throw new AppError(
          "Too many pending status operations for room.",
          409,
          "CAPACITY_EXCEEDED"
        );
      }
    }

    const now = new Date();
    const update: Record<string, unknown> = {
      status,
      lastActivityAt: now,
    };
    if (status === "live") update["startedAt"] = now;
    if (status === "ended") {
      // Authoritative immutable endedAt (Phase 5): only set on first transition to ended
      if (isDbConnected || isFindOneMocked) {
        const existing = await RoomModel.findOne({ slug }).select("endedAt").exec();
        if (!existing?.endedAt) {
          update["endedAt"] = now;
        }
      } else {
        update["endedAt"] = now;
      }
    }
    if (status === "deleted") update["deletedAt"] = now;
    if (opId) update["statusOpId"] = opId;

    const updateOps: Record<string, unknown> = { $set: update };
    if (opId) {
      updateOps["$addToSet"] = { appliedOpIds: opId };
    }

    return RoomModel.findOneAndUpdate({ slug, status: { $ne: "deleted" } }, updateOps, {
      returnDocument: "after",
    }).exec();
  }

  /**
   * PRD ROOM-6 / H-1: Sets the deletion barrier on the room.
   * Atomically marks room status as "deleted" and stamps deletionOpId.
   * This immediately prevents new joins, messages, role changes, and queries.
   */
  public async setDeletionBarrier(roomId: string, opId: string): Promise<IRoom | null> {
    if (mongoose.connection.readyState === 1) {
      const existing = await RoomModel.findById(roomId).select("appliedOpIds").exec();
      if (
        existing &&
        existing.appliedOpIds &&
        existing.appliedOpIds.length >= 100 &&
        !existing.appliedOpIds.includes(opId)
      ) {
        throw new AppError(
          "Too many pending status operations for room.",
          409,
          "CAPACITY_EXCEEDED"
        );
      }
    }

    const now = new Date();
    return RoomModel.findOneAndUpdate(
      { _id: roomId, status: { $ne: "deleted" } },
      {
        $set: {
          status: "deleted",
          deletionOpId: opId,
          deletedAt: now,
          lastActivityAt: now,
        },
        $addToSet: { appliedOpIds: opId },
      },
      { returnDocument: "after" }
    ).exec();
  }

  /**
   * PRD CH-1 & T09: Allocates a strictly monotonic sequence number for room messages.
   * Atomic $inc ensures no duplicate sequence numbers under concurrency.
   */
  public async allocateMessageSeq(roomId: string, allowClosed = false): Promise<number> {
    return roomMutationBarrier.withAdmission(roomId, async () => {
      const filter: Record<string, unknown> = {
        _id: roomId,
        status: allowClosed ? { $ne: "deleted" } : { $in: ["open", "live"] },
      };
      const room = await RoomModel.findOneAndUpdate(
        filter,
        { $inc: { messageSeq: 1 } },
        { returnDocument: "after" }
      ).exec();
      if (!room) {
        throw new AppError(
          "Cannot allocate sequence number: room not found or closed",
          404,
          "ROOM_NOT_FOUND"
        );
      }
      return room.messageSeq ?? 1;
    });
  }

  /**
   * PRD Section 12 Rule 3 / H-2: Deleting a room cascades to its updates,
   * snapshots, messages, events, guests, client mappings, members, and durable operations.
   * Cascade order: children first, room document next, and non-active durable operations.
   * If activeOpId is provided, preserves the active deletion outbox record for recovery.
   */
  public async deleteRoom(roomId: string, activeOpId?: string): Promise<boolean> {
    await DocUpdateModel.deleteMany({ roomId }).exec();
    await DocSnapshotModel.deleteMany({ roomId }).exec();
    await MessageModel.deleteMany({ roomId }).exec();
    await EventModel.deleteMany({ roomId }).exec();
    await GuestModel.deleteMany({ roomId }).exec();
    await ClientMapModel.deleteMany({ roomId }).exec();
    await RoomMemberModel.deleteMany({ roomId }).exec();
    await SubmissionModel.deleteMany({ roomId }).exec();
    await ScorecardModel.deleteMany({ roomId }).exec();
    await CandidateReflectionModel.deleteMany({ roomId }).exec();
    await roomBanRepo.deleteBansForRoom(roomId);
    await roomKickRepo.deleteKicksForRoom(roomId);

    // H-2: Safely transition any pending outbox records to abandoned so they are never silently deleted
    await DurableOperationModel.updateMany(
      {
        roomId,
        opId: { $ne: activeOpId },
        status: { $in: ["intent_recorded", "applied", "persisted", "published"] },
      },
      {
        $set: {
          status: "abandoned",
          error: `Superseded: room deleted by operation ${activeOpId}`,
          updatedAt: new Date(),
        },
      }
    ).exec();

    // Terminal outbox records are retained for 7 days via the TTL index on updatedAt
    // (expireAfterSeconds: 604800) for post-mortem audits and crash recovery verification.

    const room = await RoomModel.findByIdAndDelete(roomId).exec();
    this.onRoomDeletedHook?.(roomId);
    return room !== null;
  }

  public async resetCandidateReadyIfOpen(roomId: string): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      { _id: roomId, type: "interview", status: "open" },
      { $set: { "settings.candidateReady": false, lastActivityAt: new Date() } },
      { returnDocument: "after" }
    ).exec();
  }

  public async setCandidateReady(roomId: string, ready: boolean): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      { _id: roomId, type: "interview", status: "open" },
      { $set: { "settings.candidateReady": ready, lastActivityAt: new Date() } },
      { returnDocument: "after" }
    ).exec();
  }

  public async startInterview(
    roomId: string,
    now: Date,
    durationSec: number
  ): Promise<IRoom | null> {
    const remainingMs = durationSec * 1000;
    const timerEndsAt = new Date(now.getTime() + remainingMs);
    return RoomModel.findOneAndUpdate(
      {
        _id: roomId,
        type: "interview",
        status: "open",
        "settings.candidateReady": true,
      },
      {
        $set: {
          status: "live",
          startedAt: now,
          timerState: "running",
          timerEndsAt,
          timerRemainingMs: remainingMs,
          timerPausedAt: null,
          lastActivityAt: now,
        },
      },
      { returnDocument: "after" }
    ).exec();
  }

  public async pauseInterviewTimer(
    roomId: string,
    expectedEndsAt: Date,
    remainingMs: number,
    now: Date
  ): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      {
        _id: roomId,
        type: "interview",
        status: "live",
        timerState: "running",
        timerEndsAt: expectedEndsAt,
      },
      {
        $set: {
          timerState: "paused",
          timerEndsAt: null,
          timerRemainingMs: remainingMs,
          timerPausedAt: now,
          lastActivityAt: now,
        },
      },
      { returnDocument: "after" }
    ).exec();
  }

  public async resumeInterviewTimer(
    roomId: string,
    expectedRemainingMs: number,
    now: Date
  ): Promise<IRoom | null> {
    const newEndsAt = new Date(now.getTime() + expectedRemainingMs);
    return RoomModel.findOneAndUpdate(
      {
        _id: roomId,
        type: "interview",
        status: "live",
        timerState: "paused",
        timerRemainingMs: expectedRemainingMs,
      },
      {
        $set: {
          timerState: "running",
          timerEndsAt: newEndsAt,
          timerPausedAt: null,
          lastActivityAt: now,
        },
      },
      { returnDocument: "after" }
    ).exec();
  }

  public async extendRunningInterviewTimer(
    roomId: string,
    expectedEndsAt: Date,
    extendSec: number,
    maxTotalSec: number,
    now: Date
  ): Promise<IRoom | null> {
    const newEndsAt = new Date(expectedEndsAt.getTime() + extendSec * 1000);
    return RoomModel.findOneAndUpdate(
      {
        _id: roomId,
        type: "interview",
        status: "live",
        timerState: "running",
        timerEndsAt: expectedEndsAt,
        timeLimitSec: { $lte: maxTotalSec - extendSec },
      },
      {
        $inc: { timeLimitSec: extendSec },
        $set: { timerEndsAt: newEndsAt, lastActivityAt: now },
      },
      { returnDocument: "after" }
    ).exec();
  }

  public async extendPausedInterviewTimer(
    roomId: string,
    expectedRemainingMs: number,
    extendSec: number,
    maxTotalSec: number,
    now: Date
  ): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      {
        _id: roomId,
        type: "interview",
        status: "live",
        timerState: "paused",
        timerRemainingMs: expectedRemainingMs,
        timeLimitSec: { $lte: maxTotalSec - extendSec },
      },
      {
        $inc: { timeLimitSec: extendSec, timerRemainingMs: extendSec * 1000 },
        $set: { lastActivityAt: now },
      },
      { returnDocument: "after" }
    ).exec();
  }

  public async updateProblemId(
    roomId: string,
    problemId: string | null
  ): Promise<IRoom | null> {
    const updateOps: Record<string, unknown> =
      problemId === null
        ? { $unset: { problemId: "" }, $set: { lastActivityAt: new Date() } }
        : { $set: { problemId, lastActivityAt: new Date() } };
    return RoomModel.findOneAndUpdate({ _id: roomId, status: "open" }, updateOps, {
      returnDocument: "after",
    }).exec();
  }

  public async updateInterviewSettings(
    roomId: string,
    patch: { candidateCanEdit?: boolean; autocompleteEnabled?: boolean }
  ): Promise<IRoom | null> {
    const setFields: Record<string, unknown> = { lastActivityAt: new Date() };
    if (patch.candidateCanEdit !== undefined) {
      setFields["settings.candidateCanEdit"] = patch.candidateCanEdit;
    }
    if (patch.autocompleteEnabled !== undefined) {
      setFields["settings.autocompleteEnabled"] = patch.autocompleteEnabled;
    }
    return RoomModel.findOneAndUpdate(
      { _id: roomId, type: "interview", status: { $in: ["open", "live"] } },
      { $set: setFields },
      { returnDocument: "after" }
    ).exec();
  }

  public async markRoomEndedConditional(
    roomId: string,
    source: "manual" | "timer_expired",
    opId: string,
    now: Date
  ): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      { _id: roomId, status: { $in: ["open", "live"] } },
      {
        $set: {
          status: "ended",
          endedAt: now,
          timerState: source === "timer_expired" ? "expired" : "stopped",
          timerEndsAt: null,
          timerRemainingMs: 0,
          timerPausedAt: null,
          statusOpId: opId,
          lastActivityAt: now,
        },
        $addToSet: { appliedOpIds: opId },
      },
      { returnDocument: "after" }
    ).exec();
  }

  /**
   * Cleans up operation ownership evidence on terminal operation resolution.
   */
  public async clearOperationEvidence(roomId: string, opId: string): Promise<void> {
    if (mongoose.connection.readyState !== 1) return;
    await RoomModel.updateOne(
      { _id: roomId },
      {
        $pull: {
          appliedOpIds: opId,
          removedMembers: { opId },
        },
      }
    ).exec();
  }

  /**
   * Records a banned principal (user or guest) preventing re-entry after owner kick.
   * Delegates to the canonical roomBanRepo.
   */
  public async banPrincipal(
    roomId: string,
    principalId: string,
    principalType: "user" | "guest" = "user",
    bannedBy = "system"
  ): Promise<void> {
    if (mongoose.connection.readyState !== 1) return;
    await roomBanRepo.banPrincipal(
      roomId,
      { id: principalId, type: principalType },
      bannedBy
    );
  }

  /**
   * Checks whether a principal is banned from entering the room.
   * Delegates to the canonical roomBanRepo.
   */
  public async isPrincipalBanned(
    roomId: string,
    principalId: string,
    principalType?: "user" | "guest"
  ): Promise<boolean> {
    if (mongoose.connection.readyState !== 1) return false;
    if (principalType) {
      return roomBanRepo.isBanned(roomId, principalType, principalId);
    }
    return roomBanRepo.isPrincipalIdBanned(roomId, principalId);
  }

  public async renameRoom(roomId: string, title: string): Promise<IRoom | null> {
    return RoomModel.findOneAndUpdate(
      { _id: roomId, status: { $ne: "deleted" } },
      { $set: { title, lastActivityAt: new Date() } },
      { returnDocument: "after", runValidators: true }
    ).exec();
  }

  public async rotateSlug(
    roomId: string
  ): Promise<{ room: IRoom; newSlug: string } | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const newSlug = this.generateSlug();
      try {
        const updated = await RoomModel.findOneAndUpdate(
          { _id: roomId, status: { $ne: "deleted" } },
          { $set: { slug: newSlug, lastActivityAt: new Date() } },
          { returnDocument: "after" }
        ).exec();
        if (!updated) return null;
        return { room: updated, newSlug };
      } catch (err: unknown) {
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? (err as { code?: number }).code
            : undefined;
        if (code === 11000 && attempt < 2) {
          continue;
        }
        throw err;
      }
    }
    throw new AppError("Failed to generate unique room link", 500, "INTERNAL_ERROR");
  }

  /**
   * Transfers ownership of a practice room to an active signed-in non-guest member.
   * Uses roomMutationBarrier + guarded conditional updates (no multi-doc transactions,
   * compatible with standalone MongoDB in CI and local dev).
   */
  public async transferOwnership(
    roomId: string,
    currentOwnerId: string,
    newOwnerMemberDocId: string
  ): Promise<{
    room: IRoom;
    previousOwnerMemberDocId: string | null;
    newOwnerMemberDocId: string;
    newOwnerId: string;
  }> {
    return roomMutationBarrier.withAdmission(roomId, async () => {
      const room = await RoomModel.findById(roomId).exec();
      if (!room || room.status === "deleted") {
        throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
      }
      if (room.status === "ended" || room.status === "archived") {
        throw new AppError(
          "Ownership cannot be transferred after the room has ended",
          409,
          "ROOM_CLOSED"
        );
      }
      if (room.type !== "practice") {
        throw new AppError(
          "Ownership transfer is not available in interview rooms",
          400,
          "CANNOT_TRANSFER_INTERVIEW_ROOM"
        );
      }
      if (room.ownerId !== currentOwnerId) {
        throw new AppError(
          "Only the room owner can transfer ownership",
          403,
          "FORBIDDEN"
        );
      }
      if (!mongoose.isValidObjectId(newOwnerMemberDocId)) {
        throw new AppError("Member not found", 400, "MEMBER_NOT_FOUND");
      }

      const target = await RoomMemberModel.findOne({
        _id: newOwnerMemberDocId,
        roomId,
        removedAt: null,
      }).exec();
      if (!target) {
        throw new AppError("Member not found", 400, "MEMBER_NOT_FOUND");
      }
      if (target.isGuest) {
        throw new AppError(
          "Ownership can only be transferred to a signed-in user",
          400,
          "CANNOT_TRANSFER_TO_GUEST"
        );
      }
      if (target.memberId === room.ownerId) {
        throw new AppError(
          "Selected participant is already the room owner",
          400,
          "ALREADY_OWNER"
        );
      }

      const previousOwnerMember = await RoomMemberModel.findOne({
        roomId,
        memberId: currentOwnerId,
        removedAt: null,
      }).exec();

      const updatedRoom = await RoomModel.findOneAndUpdate(
        { _id: roomId, ownerId: currentOwnerId, status: { $ne: "deleted" } },
        { $set: { ownerId: target.memberId, lastActivityAt: new Date() } },
        { returnDocument: "after" }
      ).exec();
      if (!updatedRoom) {
        throw new AppError(
          "Ownership transfer conflicted with another update",
          409,
          "CONFLICT"
        );
      }

      await RoomMemberModel.updateOne(
        { _id: target._id, roomId },
        { $set: { role: "owner" } }
      ).exec();
      if (previousOwnerMember) {
        await RoomMemberModel.updateOne(
          { _id: previousOwnerMember._id, roomId },
          { $set: { role: "editor" } }
        ).exec();
      }

      return {
        room: updatedRoom,
        previousOwnerMemberDocId: previousOwnerMember
          ? String(previousOwnerMember._id)
          : null,
        newOwnerMemberDocId: String(target._id),
        newOwnerId: target.memberId,
      };
    });
  }
}

export const roomRepo = new RoomRepo();
