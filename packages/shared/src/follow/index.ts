/**
 * Zero-Zod Follow Mode protocol constants and TypeScript interfaces (PRD FM-1..FM-3, §13.3).
 *
 * Kept strictly free of runtime Zod imports so frontend bundles add 0 B of schema code.
 * Server/test Zod validation schemas live in `@pairprep/shared/follow/schemas`.
 */

export const FOLLOW_VIEWPORT_THROTTLE_MS = 100;
export const FOLLOW_NOTICE_DURATION_MS = 3000;
export const FOLLOW_OFFLINE_GRACE_MS = 4000;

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

/**
 * Builds deterministic display-name labels keyed by canonical `memberId`.
 * Appends `#1`, `#2`, ... (sorted by `memberId`) ONLY when 2+ entries share the same name.
 */
export function buildDisplayNameLabels(
  entries: ReadonlyArray<{ memberId: string; displayName: string }>
): Map<string, string> {
  const byName = new Map<string, string[]>();
  const seenIds = new Set<string>();

  for (const entry of entries) {
    if (!entry.memberId || seenIds.has(entry.memberId)) continue;
    seenIds.add(entry.memberId);
    const cleanName = entry.displayName.trim() || "Participant";
    const group = byName.get(cleanName);
    if (group) group.push(entry.memberId);
    else byName.set(cleanName, [entry.memberId]);
  }

  const labels = new Map<string, string>();
  for (const [name, ids] of byName.entries()) {
    if (ids.length === 1) {
      labels.set(ids[0]!, name);
    } else {
      const sorted = [...ids].sort((a, b) => a.localeCompare(b));
      for (let i = 0; i < sorted.length; i++) {
        labels.set(sorted[i]!, `${name} #${i + 1}`);
      }
    }
  }
  return labels;
}

export function formatFollowLabel(
  memberId: string,
  displayName: string,
  labels?: ReadonlyMap<string, string>
): string {
  return labels?.get(memberId) ?? (displayName.trim() || "Participant");
}
