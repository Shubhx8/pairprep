import mongoose from "mongoose";
import type {
  AdminMetricsResponse,
  DailyRoomBucket,
  MetricsWindow,
  VerdictDistributionEntry,
} from "@pairprep/shared/admin";
import { EventModel } from "../models/events.js";
import { GuestModel } from "../models/guests.js";
import { RoomModel } from "../models/rooms.js";
import { ScorecardModel } from "../models/scorecards.js";
import { SubmissionModel } from "../models/submissions.js";
import { UserModel } from "../models/users.js";
import { getRuntimeMetricsSnapshot } from "../observability/runtimeMetrics.js";

const DAY_MS = 86_400_000;
const MAX_SESSION_LENGTH_MS = 12 * 3_600_000;
const METRICS_CACHE_TTL_MS = 30_000;
const DURATION_SAMPLE_LIMIT = 2_000;
const OBJECT_ID_REGEX = /^[a-f0-9]{24}$/i;

interface CachedMongoMetrics {
  readonly generatedAtIso: string;
  readonly sinceIso: string;
  readonly untilIso: string;
  readonly product: AdminMetricsResponse["product"];
  readonly persistedJudge: AdminMetricsResponse["engineering"]["persistedJudge"];
}

interface MetricsCacheEntry {
  readonly expiresAtMs: number;
  readonly data: CachedMongoMetrics;
}

// Strictly bounded to at most 2 entries ("7d" and "30d").
// Live OBS-5 runtime metrics are NEVER cached here — attached fresh per request.
const mongoMetricsCache = new Map<MetricsWindow, MetricsCacheEntry>();

export function resetMetricsCacheForTests(): void {
  mongoMetricsCache.clear();
}

export function computeMetricsWindowBounds(
  window: MetricsWindow,
  now: Date = new Date()
): { days: 7 | 30; since: Date; until: Date; dateKeys: string[] } {
  const days: 7 | 30 = window === "30d" ? 30 : 7;
  const todayUtcStartMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  const sinceMs = todayUtcStartMs - (days - 1) * DAY_MS;
  const dateKeys: string[] = [];
  for (let i = 0; i < days; i += 1) {
    dateKeys.push(new Date(sinceMs + i * DAY_MS).toISOString().slice(0, 10));
  }
  return { days, since: new Date(sinceMs), until: now, dateKeys };
}

function computeMedianSec(durationsMs: number[]): number | null {
  if (durationsMs.length === 0) return null;
  const sorted = [...durationsMs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round((medianMs / 1000) * 100) / 100;
}

function computeNearestRankP95Ms(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(
    0,
    Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)
  );
  return Math.round(sorted[idx]! * 100) / 100;
}

function buildResponse(
  window: MetricsWindow,
  cached: CachedMongoMetrics,
  cacheHit: boolean
): AdminMetricsResponse {
  return {
    window,
    generatedAtIso: cached.generatedAtIso,
    sinceIso: cached.sinceIso,
    untilIso: cached.untilIso,
    cacheHit,
    product: cached.product,
    engineering: {
      persistedJudge: cached.persistedJudge,
      liveSnapshot: {
        label: "Live since last restart",
        ...getRuntimeMetricsSnapshot(),
      },
      externalSources: {
        uptime: {
          trackedExternally: true,
          label: "UptimeRobot (5m interval, 2-fail alert)",
        },
        deployFrequency: {
          trackedExternally: true,
          label: "GitHub Actions CI/CD history",
        },
        testHealth: {
          trackedExternally: true,
          label: "CI coverage gates (QA-1) & Playwright",
        },
      },
    },
  };
}

async function computeMongoMetrics(
  window: MetricsWindow,
  now: Date
): Promise<CachedMongoMetrics> {
  const { since, until, dateKeys } = computeMetricsWindowBounds(window, now);
  const sevenDaysAgo = new Date(until.getTime() - 7 * DAY_MS);

  const [
    totalRegisteredUsers,
    newRegisteredUsers,
    guestsInWindow,
    roomsInWindow,
    endedInterviews,
    wauCandidateIds,
    returnVisitsByUser,
    verdictGroups,
    durationRows,
  ] = await Promise.all([
    UserModel.countDocuments({}).exec(),
    UserModel.countDocuments({ createdAt: { $gte: since, $lte: until } }).exec(),
    GuestModel.countDocuments({ createdAt: { $gte: since, $lte: until } }).exec(),
    // Surgical Fix #1: single indexed RoomModel.find feeds daily buckets, counts, AND windowRoomIds atomically
    RoomModel.find({
      createdAt: { $gte: since, $lte: until },
      status: { $ne: "deleted" },
    })
      .select("_id type createdAt")
      .lean<Array<{ _id: unknown; type: "practice" | "interview"; createdAt: Date }>>()
      .exec(),
    RoomModel.find({
      type: "interview",
      status: "ended",
      endedAt: { $gte: since, $lte: until },
    })
      .select("_id startedAt endedAt")
      .lean<Array<{ _id: unknown; startedAt?: Date; endedAt?: Date }>>()
      .exec(),
    EventModel.distinct("userId", {
      type: "join",
      ts: { $gte: sevenDaysAgo, $lte: until },
    }).exec(),
    // Two-stage aggregation collapses reconnect storms before grouping by user
    EventModel.aggregate<{
      _id: string;
      visits: Array<{ roomId: string; day: string; minTs: Date }>;
    }>([
      { $match: { type: "join", ts: { $gte: since, $lte: until } } },
      {
        $group: {
          _id: {
            userId: "$userId",
            roomId: "$roomId",
            day: {
              $dateToString: { format: "%Y-%m-%d", date: "$ts", timezone: "UTC" },
            },
          },
          minTs: { $min: "$ts" },
        },
      },
      {
        $group: {
          _id: "$_id.userId",
          visits: {
            $push: { roomId: "$_id.roomId", day: "$_id.day", minTs: "$minTs" },
          },
        },
      },
    ]).exec(),
    // Surgical Fix #2: single aggregation maps null verdictSummary directly to "Unknown" (zero double-count)
    SubmissionModel.aggregate<{ _id: string | null; count: number }>([
      { $match: { ts: { $gte: since, $lte: until }, status: "finished" } },
      { $group: { _id: "$verdictSummary", count: { $sum: 1 } } },
    ]).exec(),
    SubmissionModel.find({
      ts: { $gte: since, $lte: until },
      status: "finished",
      totalDurationMs: { $gte: 0 },
    })
      .select("totalDurationMs")
      .sort({ ts: -1 })
      .limit(DURATION_SAMPLE_LIMIT)
      .lean<Array<{ totalDurationMs: number }>>()
      .exec(),
  ]);

  // 1. Rooms Created (exact UTC calendar-day alignment + invariant sum === totalInWindow === windowRoomIds.length)
  const bucketMap = new Map<string, DailyRoomBucket>();
  for (const dateKey of dateKeys) {
    bucketMap.set(dateKey, { date: dateKey, practice: 0, interview: 0 });
  }
  const windowRoomIds: string[] = [];
  let practiceInWindow = 0;
  let interviewInWindow = 0;
  for (const room of roomsInWindow) {
    windowRoomIds.push(String(room._id));
    const dateKey = new Date(room.createdAt).toISOString().slice(0, 10);
    const bucket = bucketMap.get(dateKey);
    if (room.type === "interview") {
      interviewInWindow += 1;
      if (bucket) bucket.interview += 1;
    } else {
      practiceInWindow += 1;
      if (bucket) bucket.practice += 1;
    }
  }
  const totalRoomsInWindow = windowRoomIds.length;
  const daily = dateKeys.map((k) => bucketMap.get(k)!);

  // 2. Completed interviews (scorecards.roomId is string) & median session length
  let completedInterviewsInWindow = 0;
  let endedWithoutScorecardInWindow = 0;
  const sessionDurationsMs: number[] = [];
  if (endedInterviews.length > 0) {
    const endedRoomIdStrings = endedInterviews.map((r) => String(r._id));
    const scoredRoomIds = (await ScorecardModel.distinct("roomId", {
      roomId: { $in: endedRoomIdStrings },
    }).exec()) as string[];
    const scoredSet = new Set(scoredRoomIds.map(String));
    for (const room of endedInterviews) {
      if (scoredSet.has(String(room._id))) {
        completedInterviewsInWindow += 1;
      } else {
        endedWithoutScorecardInWindow += 1;
      }
      if (room.startedAt instanceof Date && room.endedAt instanceof Date) {
        const diffMs = room.endedAt.getTime() - room.startedAt.getTime();
        if (diffMs > 0 && diffMs <= MAX_SESSION_LENGTH_MS) {
          sessionDurationsMs.push(diffMs);
        }
      }
    }
  }

  // 3. Weekly active users (strictly non-deleted signed-in users, excluding guests & system IDs)
  const wauObjectIds = (wauCandidateIds as unknown[])
    .map((id) => String(id))
    .filter((id) => OBJECT_ID_REGEX.test(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  const weeklyActiveUsers =
    wauObjectIds.length === 0
      ? 0
      : await UserModel.countDocuments({ _id: { $in: wauObjectIds } }).exec();

  // 4. Two-stage return rate (non-deleted users, distinct room OR UTC day strictly within (firstTs, firstTs + 7d])
  const returnUserIds = returnVisitsByUser
    .map((entry) => String(entry._id))
    .filter((id) => OBJECT_ID_REGEX.test(id));
  let cohortSize = 0;
  let returnedCount = 0;
  if (returnUserIds.length > 0) {
    const existingUsers = await UserModel.find({
      _id: { $in: returnUserIds.map((id) => new mongoose.Types.ObjectId(id)) },
    })
      .select("_id")
      .lean<Array<{ _id: unknown }>>()
      .exec();
    const existingSet = new Set(existingUsers.map((u) => String(u._id)));
    for (const entry of returnVisitsByUser) {
      if (!existingSet.has(String(entry._id)) || entry.visits.length === 0) {
        continue;
      }
      cohortSize += 1;
      let first = entry.visits[0]!;
      let firstMs = new Date(first.minTs).getTime();
      for (let i = 1; i < entry.visits.length; i += 1) {
        const v = entry.visits[i]!;
        const vMs = new Date(v.minTs).getTime();
        if (vMs < firstMs) {
          first = v;
          firstMs = vMs;
        }
      }
      const cutoffMs = firstMs + 7 * DAY_MS;
      const didReturn = entry.visits.some((v) => {
        const vMs = new Date(v.minTs).getTime();
        return (
          (v.roomId !== first.roomId || v.day !== first.day) &&
          vMs > firstMs &&
          vMs <= cutoffMs
        );
      });
      if (didReturn) {
        returnedCount += 1;
      }
    }
  }

  // 5. Feature use (events.roomId is string; short-circuit when totalRoomsInWindow === 0)
  let runRoomCount = 0;
  let submitRoomCount = 0;
  if (totalRoomsInWindow > 0) {
    const [runRoomIds, submitRoomIds] = await Promise.all([
      EventModel.distinct("roomId", {
        type: "run",
        ts: { $gte: since, $lte: until },
        roomId: { $in: windowRoomIds },
      }).exec(),
      EventModel.distinct("roomId", {
        type: "submit",
        ts: { $gte: since, $lte: until },
        roomId: { $in: windowRoomIds },
      }).exec(),
    ]);
    runRoomCount = runRoomIds.length;
    submitRoomCount = submitRoomIds.length;
  }

  // 6. Persisted Judge Stats (single aggregation, null mapped to "Unknown")
  const verdictCounts = new Map<string, number>();
  let totalFinished = 0;
  let internalErrors = 0;
  for (const row of verdictGroups) {
    const label = row._id == null ? "Unknown" : String(row._id);
    const count = Number(row.count) || 0;
    if (count <= 0) continue;
    verdictCounts.set(label, (verdictCounts.get(label) ?? 0) + count);
    totalFinished += count;
    if (label === "Internal Error") {
      internalErrors += count;
    }
  }
  const verdicts: VerdictDistributionEntry[] = Array.from(verdictCounts.entries())
    .map(([verdict, count]) => ({ verdict, count }))
    .sort((a, b) => b.count - a.count || a.verdict.localeCompare(b.verdict));

  const validDurations = durationRows
    .map((r) => r.totalDurationMs)
    .filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0);

  return {
    generatedAtIso: now.toISOString(),
    sinceIso: since.toISOString(),
    untilIso: until.toISOString(),
    product: {
      registeredUsers: {
        total: totalRegisteredUsers,
        newInWindow: newRegisteredUsers,
      },
      guestParticipants: {
        inWindow: guestsInWindow,
        retentionNote:
          window === "30d"
            ? "Guests expire after 7 days via TTL — 30d shows retained guests only"
            : "Active non-expired guests created in the last 7 days",
      },
      roomsCreated: {
        totalInWindow: totalRoomsInWindow,
        practiceInWindow,
        interviewInWindow,
        daily,
      },
      completedInterviews: {
        inWindow: completedInterviewsInWindow,
        endedWithoutScorecardInWindow,
      },
      weeklyActiveUsers,
      returnRate: {
        cohortSize,
        returnedCount,
        rate: cohortSize === 0 ? null : returnedCount / cohortSize,
        label: "Window-cohort 7d return rate",
      },
      sessionLengthMedianSec: {
        sampleSize: sessionDurationsMs.length,
        medianSec: computeMedianSec(sessionDurationsMs),
      },
      featureUse: {
        run: {
          activeRoomsWithFeature: runRoomCount,
          totalRoomsInWindow,
          share: totalRoomsInWindow === 0 ? null : runRoomCount / totalRoomsInWindow,
          tracked: true,
        },
        submit: {
          activeRoomsWithFeature: submitRoomCount,
          totalRoomsInWindow,
          share: totalRoomsInWindow === 0 ? null : submitRoomCount / totalRoomsInWindow,
          tracked: true,
        },
        replay: {
          activeRoomsWithFeature: 0,
          totalRoomsInWindow,
          share: null,
          tracked: false,
        },
        follow: {
          activeRoomsWithFeature: 0,
          totalRoomsInWindow,
          share: null,
          tracked: false,
        },
      },
    },
    persistedJudge: {
      totalFinished,
      internalErrors,
      runSuccessRate:
        totalFinished === 0 ? null : (totalFinished - internalErrors) / totalFinished,
      durationP95Ms: computeNearestRankP95Ms(validDurations),
      verdicts,
    },
  };
}

export async function getAdminMetrics(options: {
  window: MetricsWindow;
  refresh?: boolean;
  now?: Date;
}): Promise<AdminMetricsResponse> {
  const { window, refresh = false, now = new Date() } = options;
  const nowMs = now.getTime();

  if (!refresh) {
    const existing = mongoMetricsCache.get(window);
    if (existing && existing.expiresAtMs > nowMs) {
      // Surgical Fix #4: never mutate cached entry; attach fresh liveSnapshot per call
      return buildResponse(window, existing.data, true);
    }
  }

  const computed = await computeMongoMetrics(window, now);
  mongoMetricsCache.set(window, {
    expiresAtMs: nowMs + METRICS_CACHE_TTL_MS,
    data: computed,
  });
  return buildResponse(window, computed, false);
}
