/**
 * Zero-Zod authorship attribution protocol constants, DTO types, and pure
 * contribution-breakdown helpers (PRD ATTR-1..ATTR-8).
 *
 * Kept strictly free of runtime Zod imports so frontend bundles add 0 B of schema code.
 * Server/test Zod validation schemas live in `@pairprep/shared/authorship/schemas`.
 */

import { buildDisplayNameLabels } from "../follow/index.js";

export const SYSTEM_ACTOR_ID = "__system__" as const;
export const UNKNOWN_ACTOR_ID = "__unknown__" as const;

export const NEUTRAL_AUTHOR_COLOR_HEX = "#8190a6" as const;

export const ATTR_PASTE_FORMAT_HELP =
  "Pasted text counts for the person who pasted. Auto-formatting counts for the person who triggered it." as const;

export const AuthorshipServerEventName = {
  AUTHOR_JOINED: "authorship:author_joined",
} as const;

export type AuthorshipServerEventName =
  (typeof AuthorshipServerEventName)[keyof typeof AuthorshipServerEventName];

export interface AuthorInfo {
  actorId: string;
  displayName: string;
  isGuest: boolean;
  color: string;
  initial: string;
  labelSuffix?: string;
}

export interface RoomAuthorshipResponse {
  roomId: string;
  authors: AuthorInfo[];
  clientMap: Record<string, string>;
}

export interface AuthorJoinedPayload {
  roomId: string;
  clientId: number;
  actorId: string;
  displayName: string;
  isGuest: boolean;
  color: string;
  initial: string;
}

export interface AuthorshipSegment {
  actorId: string;
  startOffset: number;
  length: number;
  text: string;
}

export interface LineAuthorEntry {
  lineNumber: number; // 1-indexed
  text: string;
  dominantActorId: string; // actorId, SYSTEM_ACTOR_ID, or UNKNOWN_ACTOR_ID
  actorIds: string[]; // distinct non-system actors present on this line (in appearance order)
  isMixed: boolean;
  isBlank: boolean;
  isStarterOnly: boolean;
}

export interface AuthorContribution {
  actorId: string;
  displayName: string;
  isGuest: boolean;
  color: string;
  initial: string;
  labelSuffix?: string;
  chars: number;
  lines: number;
  charPct: number; // 0..100, 1 decimal place
  linePct: number; // 0..100, 1 decimal place
}

export interface ContributionBreakdown {
  totalChars: number;
  totalLines: number;
  entries: AuthorContribution[];
  lineAuthors: LineAuthorEntry[];
}

export function formatAuthorDisplayLabel(author: {
  displayName: string;
  labelSuffix?: string;
}): string {
  const base = author.displayName.trim() || "Participant";
  return author.labelSuffix ? `${base} ${author.labelSuffix}` : base;
}

/**
 * Assigns optional `#1`, `#2`, ... suffixes keyed by `actorId` ONLY when 2+ distinct
 * authors share the same display name (reusing `buildDisplayNameLabels` from follow).
 */
export function buildAuthorLabelSuffixes(
  authors: ReadonlyArray<{ actorId: string; displayName: string }>
): Map<string, string> {
  const fullLabels = buildDisplayNameLabels(
    authors.map((a) => ({ memberId: a.actorId, displayName: a.displayName }))
  );
  const suffixes = new Map<string, string>();
  for (const author of authors) {
    const cleanName = author.displayName.trim() || "Participant";
    const full = fullLabels.get(author.actorId);
    if (full && full.startsWith(`${cleanName} #`)) {
      suffixes.set(author.actorId, full.slice(cleanName.length + 1));
    }
  }
  return suffixes;
}

/**
 * Largest-remainder rounding to 1 decimal place so non-empty shares sum to exactly `100.0`.
 * Returns all `0`s when `total === 0` (never `NaN`).
 */
export function computeLargestRemainderPcts(counts: readonly number[]): number[] {
  if (counts.length === 0) return [];
  const total = counts.reduce((sum, n) => sum + Math.max(0, n), 0);
  if (total <= 0) return counts.map(() => 0);

  // Work in tenths of a percent (total = 1000 tenths = 100.0%)
  const SCALE = 1000;
  const exact = counts.map((n, index) => {
    const val = (Math.max(0, n) * SCALE) / total;
    const floor = Math.floor(val);
    return { index, floor, rem: val - floor };
  });

  const floorSum = exact.reduce((sum, e) => sum + e.floor, 0);
  let remaining = SCALE - floorSum;

  const sortedByRem = [...exact].sort((a, b) =>
    b.rem !== a.rem ? b.rem - a.rem : a.index - b.index
  );
  for (let i = 0; i < sortedByRem.length && remaining > 0; i++) {
    sortedByRem[i]!.floor += 1;
    remaining -= 1;
  }

  const result = new Array<number>(counts.length).fill(0);
  for (const e of exact) {
    result[e.index] = e.floor / 10;
  }
  return result;
}

const UNKNOWN_AUTHOR_INFO: AuthorInfo = {
  actorId: UNKNOWN_ACTOR_ID,
  displayName: "Unknown",
  isGuest: false,
  color: NEUTRAL_AUTHOR_COLOR_HEX,
  initial: "?",
};

const SYSTEM_AUTHOR_INFO: AuthorInfo = {
  actorId: SYSTEM_ACTOR_ID,
  displayName: "Starter",
  isGuest: false,
  color: NEUTRAL_AUTHOR_COLOR_HEX,
  initial: "S",
};

export function resolveAuthorInfo(
  actorId: string,
  authorMap: ReadonlyMap<string, AuthorInfo>
): AuthorInfo {
  if (actorId === SYSTEM_ACTOR_ID) return SYSTEM_AUTHOR_INFO;
  return authorMap.get(actorId) ?? UNKNOWN_AUTHOR_INFO;
}

/**
 * Computes per-line authorship metadata across coalesced non-deleted Yjs segments.
 * - Lines with only `SYSTEM_ACTOR_ID` content are marked `isStarterOnly: true`.
 * - Lines edited by 2+ non-system actors are marked `isMixed: true`.
 * - Dominant author is the non-system actor with the most non-whitespace chars on the line
 *   (tie-break: lexicographically smallest `actorId`).
 */
export function computeLineAuthors(
  segments: readonly AuthorshipSegment[]
): LineAuthorEntry[] {
  if (segments.length === 0) return [];

  const lines: LineAuthorEntry[] = [];
  let lineNumber = 1;
  let lineText = "";
  const nonWsCharsByActor = new Map<string, number>();
  const allCharsByActor = new Map<string, number>();
  const humanActorOrder: string[] = [];
  const humanActorSeen = new Set<string>();
  let hasSystemContent = false;

  const flushLine = () => {
    const isBlank = lineText.trim().length === 0;
    const isStarterOnly = !isBlank && humanActorOrder.length === 0 && hasSystemContent;
    const isMixed = humanActorOrder.length > 1;

    let dominantActorId: string = isStarterOnly ? SYSTEM_ACTOR_ID : UNKNOWN_ACTOR_ID;
    if (humanActorOrder.length > 0) {
      const scoreMap = nonWsCharsByActor.size > 0 ? nonWsCharsByActor : allCharsByActor;
      let bestScore = -1;
      for (const actorId of humanActorOrder) {
        const score = scoreMap.get(actorId) ?? 0;
        if (
          score > bestScore ||
          (score === bestScore && actorId.localeCompare(dominantActorId) < 0)
        ) {
          bestScore = score;
          dominantActorId = actorId;
        }
      }
    }

    lines.push({
      lineNumber,
      text: lineText,
      dominantActorId,
      actorIds: [...humanActorOrder],
      isMixed,
      isBlank,
      isStarterOnly,
    });

    lineNumber += 1;
    lineText = "";
    nonWsCharsByActor.clear();
    allCharsByActor.clear();
    humanActorOrder.length = 0;
    humanActorSeen.clear();
    hasSystemContent = false;
  };

  for (const seg of segments) {
    if (!seg.text) continue;
    const actorId = seg.actorId || UNKNOWN_ACTOR_ID;
    const isSystem = actorId === SYSTEM_ACTOR_ID;

    let chunkStart = 0;
    for (let i = 0; i <= seg.text.length; i++) {
      const isNewline = i < seg.text.length && seg.text[i] === "\n";
      const isEnd = i === seg.text.length;
      if (!isNewline && !isEnd) continue;

      const slice = seg.text.slice(chunkStart, i).replace(/\r/g, "");
      if (slice.length > 0) {
        lineText += slice;
        if (isSystem) {
          hasSystemContent = true;
        } else {
          if (!humanActorSeen.has(actorId)) {
            humanActorSeen.add(actorId);
            humanActorOrder.push(actorId);
          }
          allCharsByActor.set(
            actorId,
            (allCharsByActor.get(actorId) ?? 0) + slice.length
          );
          const nonWsCount = slice.replace(/\s/g, "").length;
          if (nonWsCount > 0) {
            nonWsCharsByActor.set(
              actorId,
              (nonWsCharsByActor.get(actorId) ?? 0) + nonWsCount
            );
          }
        }
      }

      if (isNewline) {
        flushLine();
      }
      chunkStart = i + 1;
    }
  }

  // Always flush final line when there's trailing content (or trailing newline left empty line only omit if blank?)
  if (lineText.length > 0 || hasSystemContent || humanActorOrder.length > 0) {
    flushLine();
  }

  return lines;
}

/**
 * Pure reference calculation for PRD ATTR-5 contribution breakdown:
 * - Excludes `SYSTEM_ACTOR_ID` (server-seeded starter code) from human 100% totals.
 * - Counts exact character lengths for `chars` (excluding `\r` line-ending noise).
 * - Excludes blank/whitespace-only lines from `totalLines` (Decision 2A).
 * - Uses largest-remainder rounding to 1 decimal place so non-empty shares sum to `100.0`.
 */
export function computeContributionBreakdown(
  segments: readonly AuthorshipSegment[],
  authors: readonly AuthorInfo[]
): ContributionBreakdown {
  const authorMap = new Map<string, AuthorInfo>();
  for (const a of authors) {
    if (a.actorId && a.actorId !== SYSTEM_ACTOR_ID) {
      authorMap.set(a.actorId, a);
    }
  }

  const lineAuthors = computeLineAuthors(segments);

  const charsByActor = new Map<string, number>();
  const linesByActor = new Map<string, number>();

  for (const seg of segments) {
    if (!seg.text) continue;
    const actorId = seg.actorId || UNKNOWN_ACTOR_ID;
    if (actorId === SYSTEM_ACTOR_ID) continue;
    const len = seg.text.replace(/\r/g, "").length;
    if (len > 0) {
      charsByActor.set(actorId, (charsByActor.get(actorId) ?? 0) + len);
    }
  }

  for (const line of lineAuthors) {
    if (line.isBlank || line.isStarterOnly) continue;
    if (line.dominantActorId === SYSTEM_ACTOR_ID) continue;
    linesByActor.set(
      line.dominantActorId,
      (linesByActor.get(line.dominantActorId) ?? 0) + 1
    );
  }

  const participatingIds = new Set<string>([
    ...charsByActor.keys(),
    ...linesByActor.keys(),
  ]);

  const orderedIds = [...participatingIds].sort((a, b) => {
    const ca = charsByActor.get(a) ?? 0;
    const cb = charsByActor.get(b) ?? 0;
    if (cb !== ca) return cb - ca;
    return a.localeCompare(b);
  });

  const charCounts = orderedIds.map((id) => charsByActor.get(id) ?? 0);
  const lineCounts = orderedIds.map((id) => linesByActor.get(id) ?? 0);

  const charPcts = computeLargestRemainderPcts(charCounts);
  const linePcts = computeLargestRemainderPcts(lineCounts);

  const totalChars = charCounts.reduce((s, n) => s + n, 0);
  const totalLines = lineCounts.reduce((s, n) => s + n, 0);

  const entries: AuthorContribution[] = orderedIds.map((id, i) => {
    const info = resolveAuthorInfo(id, authorMap);
    return {
      actorId: info.actorId,
      displayName: info.displayName,
      isGuest: info.isGuest,
      color: info.color,
      initial: info.initial,
      ...(info.labelSuffix ? { labelSuffix: info.labelSuffix } : {}),
      chars: charCounts[i]!,
      lines: lineCounts[i]!,
      charPct: charPcts[i]!,
      linePct: linePcts[i]!,
    };
  });

  return {
    totalChars,
    totalLines,
    entries,
    lineAuthors,
  };
}
