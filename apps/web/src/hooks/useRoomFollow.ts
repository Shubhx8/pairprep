import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type MutableRefObject,
} from "react";
import type { Socket } from "socket.io-client";
import type {
  EventAck,
  PresenceStatusPayload,
  RoomMemberLeftPayload,
} from "@pairprep/shared";
import {
  FOLLOW_NOTICE_DURATION_MS,
  FOLLOW_OFFLINE_GRACE_MS,
  FollowClientEventName,
  FollowServerEventName,
  buildDisplayNameLabels,
  formatFollowLabel,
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
  members?: ReadonlyArray<{ memberId?: string; displayName: string }>;
  onStartFollowOnMobile?: () => void;
}

export interface UseRoomFollowResult {
  followingTarget: FollowTarget | null;
  followingTargetLabel: string | null;
  displayNameLabels: ReadonlyMap<string, string>;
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
 * Uses a 4s offline grace window on `presence:status { isOnline: false }` so target page reloads
 * keep Follow Mode alive (re-emitting `follow:start` on reconnect to restore server FM-3 tracking),
 * while exiting immediately on explicit `room:member_left` (leave/kick/ban).
 */
export function useRoomFollow({
  socketRef,
  connectionStatus,
  roomId,
  members = [],
  onStartFollowOnMobile,
}: UseRoomFollowOptions): UseRoomFollowResult {
  const [followingTarget, setFollowingTarget] = useState<FollowTarget | null>(null);
  const [followers, setFollowers] = useState<Map<string, string>>(() => new Map());
  const [followNotice, setFollowNotice] = useState<string | null>(null);

  const followingTargetRef = useRef<FollowTarget | null>(null);
  followingTargetRef.current = followingTarget;

  const displayNameLabels = useMemo(() => {
    const entries: Array<{ memberId: string; displayName: string }> = [];
    for (const m of members) {
      if (m.memberId) {
        entries.push({ memberId: m.memberId, displayName: m.displayName });
      }
    }
    if (followingTarget) {
      entries.push({
        memberId: followingTarget.memberId,
        displayName: followingTarget.displayName,
      });
    }
    for (const [id, name] of followers.entries()) {
      entries.push({ memberId: id, displayName: name });
    }
    return buildDisplayNameLabels(entries);
  }, [members, followingTarget, followers]);

  const labelsRef = useRef<ReadonlyMap<string, string>>(displayNameLabels);
  labelsRef.current = displayNameLabels;

  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineGraceMemberIdRef = useRef<string | null>(null);
  const prevConnStatusRef = useRef<SocketConnectionStatus>(connectionStatus);
  const onStartFollowOnMobileRef = useRef(onStartFollowOnMobile);
  onStartFollowOnMobileRef.current = onStartFollowOnMobile;

  const clearOfflineGrace = useCallback(() => {
    if (offlineGraceTimerRef.current) {
      clearTimeout(offlineGraceTimerRef.current);
      offlineGraceTimerRef.current = null;
    }
    offlineGraceMemberIdRef.current = null;
  }, []);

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
    clearOfflineGrace();
    setFollowingTarget(null);
    setFollowers(new Map());
    dismissFollowNotice();
  }, [roomId, clearOfflineGrace, dismissFollowNotice]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      clearOfflineGrace();
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, [clearOfflineGrace]);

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
            clearOfflineGrace();
            followingTargetRef.current = null;
            setFollowingTarget(null);
            const label = formatFollowLabel(
              target.memberId,
              target.displayName,
              labelsRef.current
            );
            showNotice(
              isReconnectSync ? `${label} went offline` : `Unable to follow ${label}`
            );
          }
        }
      );
    },
    [socketRef, clearOfflineGrace, showNotice]
  );

  const startFollow = useCallback(
    (memberId: string, displayName: string) => {
      if (!roomId || !memberId) return;
      clearOfflineGrace();
      const target: FollowTarget = { memberId, displayName };
      followingTargetRef.current = target;
      dismissFollowNotice();
      setFollowingTarget(target);
      onStartFollowOnMobileRef.current?.();
      emitFollowStart(target, roomId, false);
    },
    [roomId, clearOfflineGrace, dismissFollowNotice, emitFollowStart]
  );

  const stopFollow = useCallback(
    (reason: FollowStopReason = "manual") => {
      const current = followingTargetRef.current;
      if (!current) return;

      clearOfflineGrace();
      followingTargetRef.current = null;
      setFollowingTarget(null);
      if (roomId && socketRef.current?.connected) {
        socketRef.current.emit(FollowClientEventName.STOP, { roomId });
      }
      const label = formatFollowLabel(
        current.memberId,
        current.displayName,
        labelsRef.current
      );
      showNotice(
        reason === "offline" ? `${label} went offline` : `Stopped following ${label}`
      );
    },
    [roomId, socketRef, clearOfflineGrace, showNotice]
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

  // Subscribe to follow:updated, presence:status (4s reload grace), and room:member_left (immediate exit)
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
      const current = followingTargetRef.current;
      if (!current || payload.memberId !== current.memberId) return;

      if (payload.isOnline === true) {
        // Target came back online (e.g. finished refreshing): cancel grace timer and restore FM-3
        if (offlineGraceMemberIdRef.current === current.memberId) {
          clearOfflineGrace();
          emitFollowStart(current, roomId, true);
        }
        return;
      }

      if (payload.isOnline === false) {
        if (offlineGraceMemberIdRef.current === current.memberId) return;
        offlineGraceMemberIdRef.current = current.memberId;
        offlineGraceTimerRef.current = setTimeout(() => {
          offlineGraceTimerRef.current = null;
          offlineGraceMemberIdRef.current = null;
          if (followingTargetRef.current?.memberId === current.memberId) {
            stopFollow("offline");
          }
        }, FOLLOW_OFFLINE_GRACE_MS);
      }
    };

    const onMemberLeft = (payload: RoomMemberLeftPayload) => {
      if (!payload || payload.roomId !== roomId) return;
      const current = followingTargetRef.current;
      if (current && payload.memberId === current.memberId) {
        // Explicit leave / kick / ban exits immediately with zero grace delay
        stopFollow("offline");
      }
    };

    socket.on(FollowServerEventName.UPDATED, onFollowUpdated);
    socket.on("presence:status", onPresenceStatus);
    socket.on("room:member_left", onMemberLeft);

    // Reconnect reconciliation: re-emit follow:start if we were actively following before drop
    if (!wasConnected && followingTargetRef.current) {
      emitFollowStart(followingTargetRef.current, roomId, true);
    }

    return () => {
      socket.off(FollowServerEventName.UPDATED, onFollowUpdated);
      socket.off("presence:status", onPresenceStatus);
      socket.off("room:member_left", onMemberLeft);
    };
  }, [
    socketRef,
    connectionStatus,
    roomId,
    clearOfflineGrace,
    emitFollowStart,
    stopFollow,
  ]);

  const followerNames = useMemo(
    () =>
      Array.from(followers.entries()).map(([id, name]) =>
        formatFollowLabel(id, name, displayNameLabels)
      ),
    [followers, displayNameLabels]
  );
  const followerMemberIds = useMemo(() => new Set(followers.keys()), [followers]);
  const followingTargetLabel = followingTarget
    ? formatFollowLabel(
        followingTarget.memberId,
        followingTarget.displayName,
        displayNameLabels
      )
    : null;

  return {
    followingTarget,
    followingTargetLabel,
    displayNameLabels,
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
