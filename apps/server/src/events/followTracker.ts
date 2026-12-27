export interface FollowEntry {
  followerMemberId: string;
  followerName: string;
  targetMemberId: string;
}

export interface FollowEdgeNotification {
  roomId: string;
  targetMemberId: string;
  followerMemberId: string;
  followerName: string;
}

export interface StartFollowResult {
  emittedStart: boolean;
  prevStop?: FollowEdgeNotification;
}

export interface StopFollowResult {
  stopped: boolean;
  edge?: FollowEdgeNotification;
}

/**
 * Ephemeral in-memory Follow Mode registry (PRD FM-1..FM-3, zero MongoDB storage).
 *
 * Keyed strictly by canonical principal `memberId` (userId or guestId), never displayName.
 * Debounces multi-tab follower transitions:
 * - Emits active: true only on 0 -> 1 socket count for (roomId, targetMemberId, followerMemberId).
 * - Emits active: false only on 1 -> 0 socket count.
 * - Deletes empty roomId Maps immediately when entry count reaches 0.
 */
export class RoomFollowTracker {
  // roomId -> followerSocketId -> FollowEntry
  private readonly roomFollows = new Map<string, Map<string, FollowEntry>>();

  private countFollowerSocketsForTarget(
    roomMap: Map<string, FollowEntry>,
    targetMemberId: string,
    followerMemberId: string
  ): number {
    let count = 0;
    for (const entry of roomMap.values()) {
      if (
        entry.targetMemberId === targetMemberId &&
        entry.followerMemberId === followerMemberId
      ) {
        count++;
      }
    }
    return count;
  }

  private pruneIfEmpty(roomId: string, roomMap: Map<string, FollowEntry>): void {
    if (roomMap.size === 0) {
      this.roomFollows.delete(roomId);
    }
  }

  public startFollow(params: {
    roomId: string;
    followerSocketId: string;
    followerMemberId: string;
    followerName: string;
    targetMemberId: string;
  }): StartFollowResult {
    const { roomId, followerSocketId, followerMemberId, followerName, targetMemberId } =
      params;

    let roomMap = this.roomFollows.get(roomId);
    if (!roomMap) {
      roomMap = new Map();
      this.roomFollows.set(roomId, roomMap);
    }

    const existing = roomMap.get(followerSocketId);
    let prevStop: FollowEdgeNotification | undefined;

    if (existing) {
      // Idempotent re-emit (e.g. follower reconnect re-sync to same target)
      if (existing.targetMemberId === targetMemberId) {
        existing.followerName = followerName;
        return { emittedStart: false };
      }

      // Switching targets: cleanly decrement old target
      roomMap.delete(followerSocketId);
      const remainingOld = this.countFollowerSocketsForTarget(
        roomMap,
        existing.targetMemberId,
        existing.followerMemberId
      );
      if (remainingOld === 0) {
        prevStop = {
          roomId,
          targetMemberId: existing.targetMemberId,
          followerMemberId: existing.followerMemberId,
          followerName: existing.followerName,
        };
      }
    }

    const priorCount = this.countFollowerSocketsForTarget(
      roomMap,
      targetMemberId,
      followerMemberId
    );
    roomMap.set(followerSocketId, {
      followerMemberId,
      followerName,
      targetMemberId,
    });

    return {
      emittedStart: priorCount === 0,
      ...(prevStop ? { prevStop } : {}),
    };
  }

  /**
   * Removes ONLY the caller socket's own follow entry for `roomId`.
   * Never accepts a client-supplied targetMemberId to clear another socket's state.
   */
  public stopFollow(params: {
    roomId: string;
    followerSocketId: string;
  }): StopFollowResult {
    const { roomId, followerSocketId } = params;
    const roomMap = this.roomFollows.get(roomId);
    if (!roomMap) {
      return { stopped: false };
    }

    const existing = roomMap.get(followerSocketId);
    if (!existing) {
      return { stopped: false };
    }

    roomMap.delete(followerSocketId);
    const remaining = this.countFollowerSocketsForTarget(
      roomMap,
      existing.targetMemberId,
      existing.followerMemberId
    );
    this.pruneIfEmpty(roomId, roomMap);

    if (remaining === 0) {
      return {
        stopped: true,
        edge: {
          roomId,
          targetMemberId: existing.targetMemberId,
          followerMemberId: existing.followerMemberId,
          followerName: existing.followerName,
        },
      };
    }

    return { stopped: true };
  }

  /**
   * Returns deduplicated active followers currently following `targetMemberId` in `roomId`,
   * used to re-hydrate FM-3 badges on target `room:join` (e.g. Tab 2 or page refresh).
   */
  public getActiveFollowersForTarget(
    roomId: string,
    targetMemberId: string
  ): Array<{ followerMemberId: string; followerName: string }> {
    const roomMap = this.roomFollows.get(roomId);
    if (!roomMap) return [];

    const byFollower = new Map<string, string>();
    for (const entry of roomMap.values()) {
      if (entry.targetMemberId === targetMemberId) {
        byFollower.set(entry.followerMemberId, entry.followerName);
      }
    }

    return Array.from(byFollower.entries()).map(([followerMemberId, followerName]) => ({
      followerMemberId,
      followerName,
    }));
  }

  /**
   * Idempotently clears all follow entries owned by `socketId` across all rooms.
   * Returns edges whose follower socket count dropped from 1 -> 0.
   */
  public handleSocketDisconnect(socketId: string): FollowEdgeNotification[] {
    const stoppedEdges: FollowEdgeNotification[] = [];

    for (const [roomId, roomMap] of Array.from(this.roomFollows.entries())) {
      const existing = roomMap.get(socketId);
      if (!existing) continue;

      roomMap.delete(socketId);
      const remaining = this.countFollowerSocketsForTarget(
        roomMap,
        existing.targetMemberId,
        existing.followerMemberId
      );
      if (remaining === 0) {
        stoppedEdges.push({
          roomId,
          targetMemberId: existing.targetMemberId,
          followerMemberId: existing.followerMemberId,
          followerName: existing.followerName,
        });
      }
      this.pruneIfEmpty(roomId, roomMap);
    }

    return stoppedEdges;
  }

  /**
   * Removes all follower entries targeting `targetMemberId` when the target leaves `roomId`
   * (last socket disconnected, left, kicked, or banned).
   */
  public handleTargetLeftRoom(roomId: string, targetMemberId: string): void {
    const roomMap = this.roomFollows.get(roomId);
    if (!roomMap) return;

    for (const [socketId, entry] of Array.from(roomMap.entries())) {
      if (entry.targetMemberId === targetMemberId) {
        roomMap.delete(socketId);
      }
    }
    this.pruneIfEmpty(roomId, roomMap);
  }

  public getRoomCount(): number {
    return this.roomFollows.size;
  }

  public getEntryCount(roomId: string): number {
    return this.roomFollows.get(roomId)?.size ?? 0;
  }

  public reset(): void {
    this.roomFollows.clear();
  }
}

export const followTracker = new RoomFollowTracker();
