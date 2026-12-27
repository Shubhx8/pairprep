/**
 * Zero-Zod Follow Mode protocol constants and TypeScript interfaces (PRD FM-1..FM-3, §13.3).
 *
 * Kept strictly free of runtime Zod imports so frontend bundles add 0 B of schema code.
 * Server/test Zod validation schemas live in `@pairprep/shared/follow/schemas`.
 */

export const FOLLOW_VIEWPORT_THROTTLE_MS = 100;
export const FOLLOW_NOTICE_DURATION_MS = 3000;

export const FollowClientEventName = {
  START: "follow:start",
  STOP: "follow:stop",
} as const;

export type FollowClientEventName =
  (typeof FollowClientEventName)[keyof typeof FollowClientEventName];

export const FollowServerEventName = {
  UPDATED: "follow:updated",
} as const;

export type FollowServerEventName =
  (typeof FollowServerEventName)[keyof typeof FollowServerEventName];

export interface FollowStartPayload {
  roomId: string;
  targetMemberId: string;
}

export interface FollowStopPayload {
  roomId: string;
  targetMemberId?: string;
}

export interface FollowStartAckData {
  roomId: string;
  targetMemberId: string;
  active: true;
}

export interface FollowStopAckData {
  roomId: string;
  stopped: boolean;
}

export interface FollowUpdatedPayload {
  roomId: string;
  followerMemberId: string;
  followerName: string;
  active: boolean;
}

export interface FollowTarget {
  memberId: string;
  displayName: string;
}
