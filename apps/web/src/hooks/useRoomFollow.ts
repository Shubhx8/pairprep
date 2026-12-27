import { useState, useEffect, useRef, useCallback, type MutableRefObject } from "react";
import type { Socket } from "socket.io-client";
import type { EventAck, PresenceStatusPayload } from "@pairprep/shared";
import {
  FOLLOW_NOTICE_DURATION_MS,
  FollowClientEventName,
  FollowServerEventName,
  type FollowStartAckData,
  type FollowTarget,
  type FollowUpdatedPayload,
} from "@pairprep/shared/follow";
import type { SocketConnectionStatus } from "./useRoomSocket.js";

export type FollowStopReason = "manual" | "offline";

export interface UseRoomFollowOptions {
  socketRef: MutableRefObject<Socket | null>;
  connectionStatus: SocketConnectionStatus;
  roomId: string | null;
  onStartFollowOnMobile?: () => void;
}

export interface UseRoomFollowResult {
  followingTarget: FollowTarget | null;
  followers: ReadonlyMap<string, string>;
  followerNames: readonly string[];
  followerMemberIds: ReadonlySet<string>;
  followNotice: string | null;
  startFollow: (memberId: string, displayName: string) => void;
  stopFollow: (reason?: FollowStopReason) => void;
  toggleFollow: (memberId: string, displayName: string) => void;
  dismissFollowNotice: () => void;
}

/**
 * Single Socket.IO owner for Follow Mode (PRD FM-1..FM-3, §13.3).
 *
 * Mounted once in RoomPage so desktop/mobile CollaborativeEditor never register duplicate listeners.
 * Uses canonical principal `memberId` strictly (zero `memberDocId` fallback).
 * Avoids reconnect races by exiting on target offline strictly via direct `presence:status`
 * (`isOnline === false`) or a failed reconnect `follow:start` acknowledgement.
 */
export function useRoomFollow({
  socketRef,
  connectionStatus,
  roomId,
  onStartFollowOnMobile,
}: UseRoomFollowOptions): UseRoomFollowResult {
  const [followingTarget, setFollowingTarget] = useState<FollowTarget | null>(null);
  const [followers, setFollowers] = useState<Map<string, string>>(() => new Map());
  const [followNotice, setFollowNotice] = useState<string | null>(null);

  const followingTargetRef = useRef<FollowTarget | null>(null);
  followingTargetRef.current = followingTarget;

  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevConnStatusRef = useRef<SocketConnectionStatus>(connectionStatus);
  const onStartFollowOnMobileRef = useRef(onStartFollowOnMobile);
  onStartFollowOnMobileRef.current = onStartFollowOnMobile;

  const showNotice = useCallback((message: string) => {
    setFollowNotice(message);
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setFollowNotice(null);
    }, FOLLOW_NOTICE_DURATION_MS);
  }, []);

  const dismissFollowNotice = useCallback(() => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setFollowNotice(null);
  }, []);

  // Reset all follow state when switching rooms
  useEffect(() => {
    setFollowingTarget(null);
    setFollowers(new Map());
    dismissFollowNotice();
  }, [roomId, dismissFollowNotice]);

  // Clear notice timer on unmount
  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const emitFollowStart = useCallback(
    (target: FollowTarget, activeRoomId: string, isReconnectSync: boolean) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) return;

      socket.emit(
        FollowClientEventName.START,
        { roomId: activeRoomId, targetMemberId: target.memberId },
        (ack?: EventAck<FollowStartAckData>) => {
          if (followingTargetRef.current?.memberId !== target.memberId) return;
          if (!ack || !ack.ok) {
            followingTargetRef.current = null;
            setFollowingTarget(null);
            showNotice(
              isReconnectSync
                ? `${target.displayName} went offline`
                : `Unable to follow ${target.displayName}`
            );
          }
        }
      );
    },
    [socketRef, showNotice]
  );

  const startFollow = useCallback(
    (memberId: string, displayName: string) => {
      if (!roomId || !memberId) return;
      const target: FollowTarget = { memberId, displayName };
      followingTargetRef.current = target;
      dismissFollowNotice();
      setFollowingTarget(target);
      onStartFollowOnMobileRef.current?.();
      emitFollowStart(target, roomId, false);
    },
    [roomId, dismissFollowNotice, emitFollowStart]
  );

  const stopFollow = useCallback(
    (reason: FollowStopReason = "manual") => {
      const current = followingTargetRef.current;
      if (!current) return;

      followingTargetRef.current = null;
      setFollowingTarget(null);
      if (roomId && socketRef.current?.connected) {
        socketRef.current.emit(FollowClientEventName.STOP, { roomId });
      }
      showNotice(
        reason === "offline"
          ? `${current.displayName} went offline`
          : `Stopped following ${current.displayName}`
      );
    },
    [roomId, socketRef, showNotice]
  );

  const toggleFollow = useCallback(
    (memberId: string, displayName: string) => {
      if (followingTargetRef.current?.memberId === memberId) {
        stopFollow("manual");
      } else {
        startFollow(memberId, displayName);
      }
    },
    [startFollow, stopFollow]
  );

  // Subscribe to follow:updated & direct presence:status offline transitions
  useEffect(() => {
    const socket = socketRef.current;
    if (connectionStatus !== "connected") {
      setFollowers(new Map());
      prevConnStatusRef.current = connectionStatus;
      return;
    }

    const wasConnected = prevConnStatusRef.current === "connected";
    prevConnStatusRef.current = connectionStatus;

    if (!socket || !roomId) return;

    const onFollowUpdated = (payload: FollowUpdatedPayload) => {
      if (!payload || payload.roomId !== roomId) return;
      if (!payload.followerMemberId) return;
      setFollowers((prev) => {
        const next = new Map(prev);
        if (payload.active) {
          next.set(payload.followerMemberId, payload.followerName);
        } else {
          next.delete(payload.followerMemberId);
        }
        return next;
      });
    };

    const onPresenceStatus = (payload: PresenceStatusPayload) => {
      if (!payload || payload.roomId !== roomId) return;
      if (payload.isOnline !== false) return;
      const current = followingTargetRef.current;
      if (current && payload.memberId === current.memberId) {
        stopFollow("offline");
      }
    };

    socket.on(FollowServerEventName.UPDATED, onFollowUpdated);
    socket.on("presence:status", onPresenceStatus);

    // Reconnect reconciliation: re-emit follow:start if we were actively following before drop
    if (!wasConnected && followingTargetRef.current) {
      emitFollowStart(followingTargetRef.current, roomId, true);
    }

    return () => {
      socket.off(FollowServerEventName.UPDATED, onFollowUpdated);
      socket.off("presence:status", onPresenceStatus);
    };
  }, [socketRef, connectionStatus, roomId, emitFollowStart, stopFollow]);

  const followerNames = Array.from(followers.values());
  const followerMemberIds = new Set(followers.keys());

  return {
    followingTarget,
    followers,
    followerNames,
    followerMemberIds,
    followNotice,
    startFollow,
    stopFollow,
    toggleFollow,
    dismissFollowNotice,
  };
}
