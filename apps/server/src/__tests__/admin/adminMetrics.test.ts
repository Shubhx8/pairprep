import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import type { UserPrincipal } from "../../middleware/identity.js";
import { adminRouter, resetAdminRateLimitForTests } from "../../routes/admin.js";
import {
  computeMetricsWindowBounds,
  getAdminMetrics,
  resetMetricsCacheForTests,
} from "../../services/metricsService.js";
import { EventModel } from "../../models/events.js";
import { GuestModel } from "../../models/guests.js";
import { RoomModel } from "../../models/rooms.js";
import { ScorecardModel } from "../../models/scorecards.js";
import { SubmissionModel } from "../../models/submissions.js";
import { UserModel } from "../../models/users.js";
import * as runtimeMetrics from "../../observability/runtimeMetrics.js";

const OWNER_ID = "610000000000000000000001";
const USER_A = "610000000000000000000002";
const USER_B = "610000000000000000000003";
const USER_DELETED = "610000000000000000000004";
const USER_DAY25 = "610000000000000000000005";

const ROOM_1 = new mongoose.Types.ObjectId("620000000000000000000001");
const ROOM_2 = new mongoose.Types.ObjectId("620000000000000000000002");
const ROOM_3 = new mongoose.Types.ObjectId("620000000000000000000003");

function makeUserPrincipal(overrides: Partial<UserPrincipal> = {}): UserPrincipal {
  return {
    type: "user",
    id: OWNER_ID,
    role: "owner-admin",
    displayName: "Owner Admin",
    user: { disabled: false } as UserPrincipal["user"],
    ...overrides,
  };
}

function createAdminTestApp(principal: UserPrincipal | null) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.setHeader("X-Request-Id", "req-metrics-test");
    if (principal) req.principal = principal;
    next();
  });
  app.use("/api/v1/admin", adminRouter);
  return app;
}

function mockChainExec<T>(value: T) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(value),
  };
}

function mockEmptyDb() {
  vi.spyOn(UserModel, "countDocuments").mockReturnValue({
    exec: vi.fn().mockResolvedValue(0),
  } as unknown as ReturnType<typeof UserModel.countDocuments>);
  vi.spyOn(GuestModel, "countDocuments").mockReturnValue({
    exec: vi.fn().mockResolvedValue(0),
  } as unknown as ReturnType<typeof GuestModel.countDocuments>);
  vi.spyOn(RoomModel, "find").mockReturnValue(
    mockChainExec([]) as unknown as ReturnType<typeof RoomModel.find>
  );
  vi.spyOn(ScorecardModel, "distinct").mockReturnValue({
    exec: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof ScorecardModel.distinct>);
  vi.spyOn(EventModel, "distinct").mockReturnValue({
    exec: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof EventModel.distinct>);
  vi.spyOn(EventModel, "aggregate").mockReturnValue({
    exec: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof EventModel.aggregate>);
  vi.spyOn(UserModel, "find").mockReturnValue(
    mockChainExec([]) as unknown as ReturnType<typeof UserModel.find>
  );
  vi.spyOn(SubmissionModel, "aggregate").mockReturnValue({
    exec: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof SubmissionModel.aggregate>);
  vi.spyOn(SubmissionModel, "find").mockReturnValue(
    mockChainExec([]) as unknown as ReturnType<typeof SubmissionModel.find>
  );
}

describe("MET-1 GET /api/v1/admin/metrics & metricsService", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetAdminRateLimitForTests();
    resetMetricsCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("auth & query validation: returns 401 anon, 403 user, 400 invalid params, 200 owner-admin with no-store", async () => {
    mockEmptyDb();

    const anonRes = await request(createAdminTestApp(null)).get("/api/v1/admin/metrics");
    expect(anonRes.status).toBe(401);
    expect(anonRes.headers["cache-control"]).toBe("no-store");

    const userRes = await request(
      createAdminTestApp(makeUserPrincipal({ role: "user" }))
    ).get("/api/v1/admin/metrics");
    expect(userRes.status).toBe(403);
    expect(userRes.headers["cache-control"]).toBe("no-store");

    const ownerApp = createAdminTestApp(makeUserPrincipal());
    const badWindow = await request(ownerApp).get("/api/v1/admin/metrics?window=90d");
    expect(badWindow.status).toBe(400);

    const extraParam = await request(ownerApp).get("/api/v1/admin/metrics?foo=bar");
    expect(extraParam.status).toBe(400);

    const okRes = await request(ownerApp).get("/api/v1/admin/metrics?window=7d");
    expect(okRes.status).toBe(200);
    expect(okRes.headers["cache-control"]).toBe("no-store");
    expect(okRes.body.window).toBe("7d");
    expect(okRes.body.product.roomsCreated.daily).toHaveLength(7);
  });

  it("computeMetricsWindowBounds: anchors strictly to UTC 00:00:00.000Z for 7d and 30d", () => {
    const now = new Date("2027-01-15T14:35:22.123Z");
    const b7 = computeMetricsWindowBounds("7d", now);
    expect(b7.days).toBe(7);
    expect(b7.since.toISOString()).toBe("2027-01-09T00:00:00.000Z");
    expect(b7.dateKeys).toHaveLength(7);
    expect(b7.dateKeys[0]).toBe("2027-01-09");
    expect(b7.dateKeys[6]).toBe("2027-01-15");

    const b30 = computeMetricsWindowBounds("30d", now);
    expect(b30.days).toBe(30);
    expect(b30.since.toISOString()).toBe("2026-12-17T00:00:00.000Z");
    expect(b30.dateKeys).toHaveLength(30);
    expect(b30.dateKeys[0]).toBe("2026-12-17");
    expect(b30.dateKeys[29]).toBe("2027-01-15");
  });

  it("empty DB: returns clean null ratios (zero NaN) and short-circuits featureUse queries", async () => {
    mockEmptyDb();
    const res = await getAdminMetrics({
      window: "30d",
      now: new Date("2027-01-15T12:00:00.000Z"),
    });

    expect(res.product.roomsCreated.totalInWindow).toBe(0);
    expect(res.product.roomsCreated.daily).toHaveLength(30);
    expect(res.product.returnRate.rate).toBeNull();
    expect(res.product.sessionLengthMedianSec.medianSec).toBeNull();
    expect(res.product.featureUse.run.share).toBeNull();
    expect(res.product.featureUse.submit.share).toBeNull();
    expect(res.product.featureUse.replay).toMatchObject({
      tracked: false,
      share: null,
    });
    expect(res.product.featureUse.follow).toMatchObject({
      tracked: false,
      share: null,
    });
    expect(res.engineering.persistedJudge.runSuccessRate).toBeNull();
    expect(res.engineering.persistedJudge.durationP95Ms).toBeNull();
    expect(res.product.guestParticipants.retentionNote).toContain("7 days via TTL");
    expect(JSON.stringify(res)).not.toContain("NaN");

    // Only WAU distinct ran; run/submit short-circuited when totalRoomsInWindow === 0
    expect(EventModel.distinct).toHaveBeenCalledTimes(1);
    expect(ScorecardModel.distinct).not.toHaveBeenCalled();
  });

  it("computes UTC daily sum invariant, scorecard requirement, deleted-user WAU exclusion, 7d returnRate cutoff, nearest-rank p95, null verdict non-double-count, and zero PII", async () => {
    const now = new Date("2027-01-31T10:00:00.000Z");

    vi.spyOn(UserModel, "countDocuments").mockImplementation((filter: unknown) => {
      const f = filter as Record<string, unknown>;
      if ("_id" in f) {
        // WAU lookup: only USER_A and USER_B exist (USER_DELETED & guest excluded)
        return { exec: vi.fn().mockResolvedValue(2) } as unknown as ReturnType<
          typeof UserModel.countDocuments
        >;
      }
      if ("createdAt" in f) {
        return { exec: vi.fn().mockResolvedValue(3) } as unknown as ReturnType<
          typeof UserModel.countDocuments
        >;
      }
      return { exec: vi.fn().mockResolvedValue(12) } as unknown as ReturnType<
        typeof UserModel.countDocuments
      >;
    });

    vi.spyOn(GuestModel, "countDocuments").mockReturnValue({
      exec: vi.fn().mockResolvedValue(4),
    } as unknown as ReturnType<typeof GuestModel.countDocuments>);

    vi.spyOn(RoomModel, "find").mockImplementation((filter: unknown) => {
      const f = filter as Record<string, unknown>;
      if (f["status"] === "ended") {
        // 2 ended interviews: ROOM_2 has scorecard (40m), ROOM_3 lacks scorecard (20m)
        return mockChainExec([
          {
            _id: ROOM_2,
            startedAt: new Date("2027-01-20T10:00:00.000Z"),
            endedAt: new Date("2027-01-20T10:40:00.000Z"),
          },
          {
            _id: ROOM_3,
            startedAt: new Date("2027-01-21T10:00:00.000Z"),
            endedAt: new Date("2027-01-21T10:20:00.000Z"),
          },
        ]) as unknown as ReturnType<typeof RoomModel.find>;
      }
      return mockChainExec([
        {
          _id: ROOM_1,
          type: "practice",
          createdAt: new Date("2027-01-10T03:00:00.000Z"),
        },
        {
          _id: ROOM_2,
          type: "interview",
          createdAt: new Date("2027-01-20T09:50:00.000Z"),
        },
        {
          _id: ROOM_3,
          type: "interview",
          createdAt: new Date("2027-01-20T11:00:00.000Z"),
        },
      ]) as unknown as ReturnType<typeof RoomModel.find>;
    });

    const scorecardSpy = vi.spyOn(ScorecardModel, "distinct").mockReturnValue({
      exec: vi.fn().mockResolvedValue([String(ROOM_2)]),
    } as unknown as ReturnType<typeof ScorecardModel.distinct>);

    vi.spyOn(EventModel, "distinct").mockImplementation((_field, filter: unknown) => {
      const f = filter as { type?: string };
      if (f.type === "join") {
        return {
          exec: vi
            .fn()
            .mockResolvedValue([USER_A, USER_B, USER_DELETED, "system:timer", "guest-1"]),
        } as unknown as ReturnType<typeof EventModel.distinct>;
      }
      if (f.type === "run") {
        return {
          exec: vi.fn().mockResolvedValue([String(ROOM_1), String(ROOM_2)]),
        } as unknown as ReturnType<typeof EventModel.distinct>;
      }
      return {
        exec: vi.fn().mockResolvedValue([String(ROOM_2)]),
      } as unknown as ReturnType<typeof EventModel.distinct>;
    });

    vi.spyOn(EventModel, "aggregate").mockReturnValue({
      exec: vi.fn().mockResolvedValue([
        {
          // USER_A returned within 2 days -> RETURNED
          _id: USER_A,
          visits: [
            {
              roomId: String(ROOM_1),
              day: "2027-01-05",
              minTs: new Date("2027-01-05T10:00:00.000Z"),
            },
            {
              roomId: String(ROOM_2),
              day: "2027-01-07",
              minTs: new Date("2027-01-07T10:00:00.000Z"),
            },
          ],
        },
        {
          // USER_B visited once -> NOT returned
          _id: USER_B,
          visits: [
            {
              roomId: String(ROOM_1),
              day: "2027-01-10",
              minTs: new Date("2027-01-10T10:00:00.000Z"),
            },
          ],
        },
        {
          // USER_DAY25 returned on Day 25 (> 7d cutoff!) -> NOT counted as 7d return
          _id: USER_DAY25,
          visits: [
            {
              roomId: String(ROOM_1),
              day: "2027-01-02",
              minTs: new Date("2027-01-02T10:00:00.000Z"),
            },
            {
              roomId: String(ROOM_2),
              day: "2027-01-27",
              minTs: new Date("2027-01-27T10:00:00.000Z"),
            },
          ],
        },
        {
          // Deleted user -> excluded from BOTH cohortSize and returnedCount
          _id: USER_DELETED,
          visits: [
            {
              roomId: String(ROOM_1),
              day: "2027-01-05",
              minTs: new Date("2027-01-05T10:00:00.000Z"),
            },
            {
              roomId: String(ROOM_2),
              day: "2027-01-06",
              minTs: new Date("2027-01-06T10:00:00.000Z"),
            },
          ],
        },
      ]),
    } as unknown as ReturnType<typeof EventModel.aggregate>);

    vi.spyOn(UserModel, "find").mockReturnValue(
      mockChainExec([
        { _id: new mongoose.Types.ObjectId(USER_A) },
        { _id: new mongoose.Types.ObjectId(USER_B) },
        { _id: new mongoose.Types.ObjectId(USER_DAY25) },
      ]) as unknown as ReturnType<typeof UserModel.find>
    );

    // Surgical Fix #2: null verdict mapped directly to "Unknown" (total = 3+1+1 = 5, NOT double-counted)
    vi.spyOn(SubmissionModel, "aggregate").mockReturnValue({
      exec: vi.fn().mockResolvedValue([
        { _id: "Accepted", count: 3 },
        { _id: "Internal Error", count: 1 },
        { _id: null, count: 1 },
      ]),
    } as unknown as ReturnType<typeof SubmissionModel.aggregate>);

    // 20 durations 100..2000; nearest-rank p95 idx = ceil(0.95*20)-1 = 18 => 1900ms
    const durations = Array.from({ length: 20 }, (_, i) => ({
      totalDurationMs: (i + 1) * 100,
    }));
    durations.push({ totalDurationMs: -50 }); // filtered out
    durations.push({ totalDurationMs: Number.NaN }); // filtered out
    vi.spyOn(SubmissionModel, "find").mockReturnValue(
      mockChainExec(durations) as unknown as ReturnType<typeof SubmissionModel.find>
    );

    const res = await getAdminMetrics({ window: "30d", now });

    // Exact UTC daily sum invariant
    const dailySum = res.product.roomsCreated.daily.reduce(
      (acc, d) => acc + d.practice + d.interview,
      0
    );
    expect(res.product.roomsCreated.daily).toHaveLength(30);
    expect(dailySum).toBe(res.product.roomsCreated.totalInWindow);
    expect(res.product.roomsCreated.totalInWindow).toBe(3);
    expect(res.product.roomsCreated.practiceInWindow).toBe(1);
    expect(res.product.roomsCreated.interviewInWindow).toBe(2);

    // Scorecard check uses exact string roomIds
    expect(scorecardSpy).toHaveBeenCalledWith("roomId", {
      roomId: { $in: [String(ROOM_2), String(ROOM_3)] },
    });
    expect(res.product.completedInterviews).toEqual({
      inWindow: 1,
      endedWithoutScorecardInWindow: 1,
    });
    expect(res.product.sessionLengthMedianSec).toEqual({
      sampleSize: 2,
      medianSec: 1800, // avg(2400s, 1200s)
    });

    // WAU excludes deleted/guest/system
    expect(res.product.weeklyActiveUsers).toBe(2);

    // Return rate: 3 surviving users (A returned, B didn't, DAY25 returned > 7d) => 1/3
    expect(res.product.returnRate).toEqual({
      cohortSize: 3,
      returnedCount: 1,
      rate: 1 / 3,
      label: "Window-cohort 7d return rate",
    });

    // Feature use shares
    expect(res.product.featureUse.run.share).toBeCloseTo(2 / 3);
    expect(res.product.featureUse.submit.share).toBeCloseTo(1 / 3);

    // Persisted judge: 5 finished (3 Accepted + 1 Internal Error + 1 Unknown) => 4/5 = 0.8
    expect(res.engineering.persistedJudge.totalFinished).toBe(5);
    expect(res.engineering.persistedJudge.internalErrors).toBe(1);
    expect(res.engineering.persistedJudge.runSuccessRate).toBeCloseTo(0.8);
    expect(res.engineering.persistedJudge.durationP95Ms).toBe(1900);
    expect(res.engineering.persistedJudge.verdicts).toEqual([
      { verdict: "Accepted", count: 3 },
      { verdict: "Internal Error", count: 1 },
      { verdict: "Unknown", count: 1 },
    ]);

    // Zero PII check (no user IDs, room IDs, emails, slugs)
    const raw = JSON.stringify(res);
    for (const forbidden of [
      USER_A,
      USER_B,
      USER_DELETED,
      String(ROOM_1),
      String(ROOM_2),
      "@",
    ]) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it("split cache: returns cached Mongo aggregates with fresh liveSnapshot, and bypasses cache on refresh=true", async () => {
    mockEmptyDb();
    let activeRoomsGauge = 1;
    const snapSpy = vi
      .spyOn(runtimeMetrics, "getRuntimeMetricsSnapshot")
      .mockImplementation(() => ({
        startedAtIso: "2027-01-01T00:00:00.000Z",
        uptimeSec: activeRoomsGauge * 10,
        activeRooms: activeRoomsGauge,
        activeSyncConnections: activeRoomsGauge * 2,
        activeSocketConnections: activeRoomsGauge * 2,
        queue: { active: 0, waiting: 0 },
        syncHandlingMs: { count: 0, p50: null, p95: null, sampleSize: 0 },
        persistenceFlushMs: { count: 0, p50: null, p95: null, sampleSize: 0 },
        runDurationMs: { count: 0, p50: null, p95: null, sampleSize: 0 },
        submitDurationMs: { count: 0, p50: null, p95: null, sampleSize: 0 },
        queueWaitMs: { count: 0, p50: null, p95: null, sampleSize: 0 },
        verdicts: {
          Accepted: 0,
          "Wrong Answer": 0,
          Completed: 0,
          Executed: 0,
          "Compile Error": 0,
          "Runtime Error": 0,
          "Time Limit": 0,
          "Memory Limit": 0,
          "Output Limit": 0,
          "Internal Error": 0,
        },
        httpRequests: { total: 0, status4xx: 0, status5xx: 0, rateLimited429: 0 },
        processMemory: {
          rssBytes: 64 * 1024 * 1024,
          heapUsedBytes: 32 * 1024 * 1024,
          heapTotalBytes: 48 * 1024 * 1024,
          externalBytes: 1024 * 1024,
          memAvailableBytes: 400 * 1024 * 1024,
        },
      }));

    const t0 = new Date("2027-01-15T12:00:00.000Z");
    const first = await getAdminMetrics({ window: "7d", now: t0 });
    expect(first.cacheHit).toBe(false);
    expect(first.engineering.liveSnapshot.activeRooms).toBe(1);
    expect(RoomModel.find).toHaveBeenCalledTimes(2);

    // Within 30s TTL: Mongo cached, liveSnapshot FRESH (not mutated!)
    activeRoomsGauge = 7;
    const second = await getAdminMetrics({
      window: "7d",
      now: new Date(t0.getTime() + 5_000),
    });
    expect(second.cacheHit).toBe(true);
    expect(second.engineering.liveSnapshot.activeRooms).toBe(7);
    expect(first.engineering.liveSnapshot.activeRooms).toBe(1);
    expect(RoomModel.find).toHaveBeenCalledTimes(2);
    expect(snapSpy).toHaveBeenCalledTimes(2);

    // refresh=true bypasses cache
    activeRoomsGauge = 9;
    const third = await getAdminMetrics({
      window: "7d",
      refresh: true,
      now: new Date(t0.getTime() + 6_000),
    });
    expect(third.cacheHit).toBe(false);
    expect(third.engineering.liveSnapshot.activeRooms).toBe(9);
    expect(RoomModel.find).toHaveBeenCalledTimes(4);
  });
});
