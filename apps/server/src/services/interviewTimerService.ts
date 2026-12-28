import mongoose from "mongoose";
import {
  INTERVIEW_EVENT_NAMES,
  toInterviewStateDto,
  type TimerSyncPayload,
} from "@pairprep/shared/interview";
import { AppError } from "../errors/AppError.js";
import { outboxService } from "../events/outboxService.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { getSocketServer } from "../events/socketServer.js";
import { rootLogger } from "../middleware/logger.js";
import { RoomModel, type IRoom } from "../models/rooms.js";
import { eventRepo } from "../repos/eventRepo.js";
import { messageRepo } from "../repos/messageRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import { clearRoomClientCache } from "../sync/hocuspocus.js";
import { syncRegistry } from "../sync/syncRegistry.js";

export class AlreadyEndedError extends Error {
  constructor(public readonly existingRoom: IRoom) {
    super("Room is already ended");
    this.name = "AlreadyEndedError";
  }
}

export function emitRoomEvent(roomId: string, event: string, payload: unknown): void {
  const io = getSocketServer() as unknown as
    { to: (ch: string) => { emit: (ev: string, data: unknown) => boolean } } | undefined;
  io?.to(`room:${roomId}`).emit(event, payload);
}

export function buildTimerSyncPayload(room: IRoom, now = new Date()): TimerSyncPayload {
  const dto = toInterviewStateDto(room, now);
  return {
    roomId: String(room._id ?? room.id),
    serverNow: now.toISOString(),
    timerState: dto.timerState,
    timeLimitSec: dto.timeLimitSec,
    timerEndsAt: dto.timerEndsAt,
    timerRemainingMs: dto.timerRemainingMs,
  };
}

/**
 * Shared single atomic room-ending transition for BOTH manual POST /:slug/end and
 * server-side timer auto-expiry. Reuses T09 outboxService with opId evidence so
 * crash recovery is never weakened and concurrent manual-end vs expiry never
 * double-emits session:end or overwrites endedAt.
 */
export async function endRoomAtomically(
  roomId: string,
  source: "manual" | "timer_expired"
): Promise<{ room: IRoom; didEndNow: boolean }> {
  const preRead = await RoomModel.findById(roomId).exec();
  if (!preRead || preRead.status === "deleted") {
    throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
  }
  if (preRead.status === "archived") {
    throw new AppError(
      "This room is archived and cannot be modified",
      409,
      "ROOM_CLOSED"
    );
  }
  if (preRead.status === "ended") {
    interviewTimerService.untrackRoom(roomId);
    return { room: preRead, didEndNow: false };
  }

  const io = getSocketServer();
  const opId = outboxService.generateOpId(
    "room_ended",
    roomId,
    "all",
    `${source}:${Date.now()}`
  );

  const messageText =
    preRead.type === "interview"
      ? source === "timer_expired"
        ? "The interview timer expired and the session has ended"
        : "The interview session was ended by the interviewer"
      : "The room session was ended by the owner";

  let endedRoom: IRoom;
  try {
    const outboxResult = await roomMutationBarrier.withAdmission(roomId, async () => {
      return outboxService.executeDurableOperation<IRoom>({
        opId,
        type: "room_ended",
        roomId,
        payload: { status: "ended", reason: source },
        messageText,
        io,
        mutation: async () => {
          const now = new Date();
          const updated = await roomRepo.markRoomEndedConditional(
            roomId,
            source,
            opId,
            now
          );
          if (!updated) {
            const current = await RoomModel.findById(roomId).exec();
            if (!current || current.status === "deleted") {
              throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
            }
            if (current.status === "archived") {
              throw new AppError(
                "This room is archived and cannot be modified",
                409,
                "ROOM_CLOSED"
              );
            }
            if (current.status === "ended") {
              throw new AlreadyEndedError(current);
            }
            throw new AppError("Failed to end room session", 409, "ROOM_CLOSED");
          }
          return updated;
        },
      });
    });
    endedRoom = outboxResult.result;
  } catch (err) {
    if (err instanceof AlreadyEndedError) {
      interviewTimerService.untrackRoom(roomId);
      return { room: err.existingRoom, didEndNow: false };
    }
    throw err;
  }

  // Stop timer tracking & enforce immediate read-only across all live Yjs connections
  interviewTimerService.untrackRoom(roomId);
  syncRegistry.updateRoomLifecycle(roomId, "ended");

  if (endedRoom.type === "interview") {
    const now = new Date();
    const endedAtIso = (endedRoom.endedAt ?? now).toISOString();

    emitRoomEvent(endedRoom.id, INTERVIEW_EVENT_NAMES.SESSION_END, {
      roomId,
      reason: source,
      endedAt: endedAtIso,
      serverNow: now.toISOString(),
    });
    emitRoomEvent(
      endedRoom.id,
      INTERVIEW_EVENT_NAMES.TIMER_SYNC,
      buildTimerSyncPayload(endedRoom, now)
    );

    try {
      await eventRepo.appendEvent({
        roomId,
        userId: source === "timer_expired" ? "system:timer" : endedRoom.ownerId,
        type: "timer",
        payload: {
          action: source === "timer_expired" ? "expired" : "stop",
          endedAt: endedAtIso,
        },
      });
    } catch (eventErr) {
      rootLogger.warn(
        {
          roomId,
          errorName: eventErr instanceof Error ? eventErr.name : "Error",
        },
        "Failed to append interview end event"
      );
    }
  }

  // Prune message retention on ended room if message count exceeds 1,000 (Phase 1 Item 12)
  if (endedRoom.messageSeq && endedRoom.messageSeq > 1000) {
    await messageRepo.deleteMessagesBeforeSeq(roomId, endedRoom.messageSeq - 1000);
  }

  return { room: endedRoom, didEndNow: true };
}

export class InterviewTimerService {
  private readonly activeTimers = new Map<string, number>(); // roomId -> timerEndsAtMs
  private readonly expiringInFlight = new Set<string>();
  private intervalHandle: NodeJS.Timeout | null = null;
  private isStarted = false;

  /**
   * Starts the lightweight in-memory 1s expiry sweeper (zero DB polling when map is empty)
   * and recovers all running live interviews persisted in MongoDB.
   * Must be called strictly AFTER attachSocketServer() and DB index verification.
   */
  public async start(): Promise<void> {
    if (this.isStarted) {
      return;
    }
    roomRepo.setOnRoomDeletedHook((roomId) => {
      this.untrackRoom(roomId);
      clearRoomClientCache(roomId);
    });

    try {
      await this.recoverLiveTimers();
    } catch (err) {
      roomRepo.setOnRoomDeletedHook(null);
      throw err;
    }

    this.isStarted = true;
    this.intervalHandle = setInterval(() => {
      void this.tick();
    }, 1000);
    if (typeof this.intervalHandle.unref === "function") {
      this.intervalHandle.unref();
    }
  }

  /**
   * Stops the sweeper and clears all in-memory state cleanly (graceful shutdown / tests).
   */
  public stop(): void {
    this.isStarted = false;
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    this.activeTimers.clear();
    this.expiringInFlight.clear();
    roomRepo.setOnRoomDeletedHook(null);
  }

  public trackLiveRoom(roomId: string, timerEndsAt: Date | number): void {
    const endsAtMs =
      timerEndsAt instanceof Date ? timerEndsAt.getTime() : Number(timerEndsAt);
    if (Number.isFinite(endsAtMs)) {
      this.activeTimers.set(roomId, endsAtMs);
    }
  }

  public untrackRoom(roomId: string): void {
    this.activeTimers.delete(roomId);
    this.expiringInFlight.delete(roomId);
  }

  public getTrackedCount(): number {
    return this.activeTimers.size;
  }

  public hasTrackedRoom(roomId: string): boolean {
    return this.activeTimers.has(roomId);
  }

  /**
   * Queries MongoDB once on boot for running live interviews.
   * Immediately ends any whose timerEndsAt has already elapsed; tracks future ones.
   */
  public async recoverLiveTimers(now = new Date()): Promise<void> {
    if (mongoose.connection.readyState !== 1) {
      return;
    }

    const liveRooms = await RoomModel.find({
      type: "interview",
      status: "live",
      timerState: "running",
    })
      .select("_id timerEndsAt")
      .lean<{ _id: unknown; timerEndsAt?: Date | null }[]>()
      .exec();

    const nowMs = now.getTime();
    for (const r of liveRooms) {
      const roomId = String(r._id);
      if (!r.timerEndsAt) {
        continue;
      }
      const endsAtMs = new Date(r.timerEndsAt).getTime();
      if (endsAtMs <= nowMs) {
        await this.expireRoomSafely(roomId);
      } else {
        this.activeTimers.set(roomId, endsAtMs);
      }
    }
  }

  /**
   * Checks ONLY the in-memory activeTimers map. Zero Atlas queries when idle.
   */
  public async tick(nowMs = Date.now()): Promise<void> {
    if (this.activeTimers.size === 0) {
      return;
    }

    const dueRoomIds: string[] = [];
    for (const [roomId, endsAtMs] of this.activeTimers.entries()) {
      if (endsAtMs <= nowMs && !this.expiringInFlight.has(roomId)) {
        dueRoomIds.push(roomId);
      }
    }

    for (const roomId of dueRoomIds) {
      await this.expireRoomSafely(roomId);
    }
  }

  private async expireRoomSafely(roomId: string): Promise<void> {
    if (this.expiringInFlight.has(roomId)) {
      return;
    }
    this.expiringInFlight.add(roomId);
    try {
      await endRoomAtomically(roomId, "timer_expired");
    } catch (err) {
      if (
        err instanceof AppError &&
        (err.code === "ROOM_NOT_FOUND" || err.code === "ROOM_CLOSED")
      ) {
        this.untrackRoom(roomId);
        return;
      }
      rootLogger.warn(
        {
          roomId,
          errorName: err instanceof Error ? err.name : "Error",
        },
        "Failed to auto-end expired interview room; will retry on next tick"
      );
    } finally {
      this.expiringInFlight.delete(roomId);
    }
  }
}

export const interviewTimerService = new InterviewTimerService();
