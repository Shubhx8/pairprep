import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import request from "supertest";
import type { Request, Response } from "express";
import app from "../../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "../db/testDb.js";
import { userRepo } from "../../repos/userRepo.js";
import { SubmissionModel } from "../../models/submissions.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { passport } from "../../auth/passport.js";
import { authRateLimiter } from "../../middleware/authRateLimiter.js";

describe("GET /api/v1/me/activity", () => {
  beforeAll(async () => {
    await setupTestDb("me_activity_t21");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    vi.useRealTimers();
    authRateLimiter.resetKey("127.0.0.1");
    authRateLimiter.resetKey("::ffff:127.0.0.1");
    authRateLimiter.resetKey("::1");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function createAuthenticatedAgent(name: string) {
    const user = await userRepo.upsertUser({
      provider: "google",
      providerId: `sub_act_${name}_${Date.now()}_${Math.random()}`,
      displayName: name,
      email: `${name.toLowerCase()}@pairprep.test`,
    });

    const spy = vi
      .spyOn(passport, "authenticate")
      .mockImplementation(
        (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
          const cb =
            typeof optionsOrCallback === "function"
              ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
              : (callback as ((err: unknown, user?: unknown) => void) | undefined);
          return ((_req: Request, res: Response) => {
            if (cb) cb(null, user);
            else res.redirect("/");
          }) as unknown as ReturnType<typeof passport.authenticate>;
        }
      );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent
      .get("/api/v1/auth/callback/google?code=mock_code&state=mock_state")
      .expect(302);
    spy.mockRestore();
    return { agent, user };
  }

  it("rejects unauthenticated requests with 401 and invalid tz with 400", async () => {
    await request(app).get("/api/v1/me/activity").expect(401);

    const { agent } = await createAuthenticatedAgent("Alice");
    const badTz = await agent.get("/api/v1/me/activity?tz=Mars/Olympus").expect(400);
    expect(badTz.body.error.code).toBe("VALIDATION_ERROR");

    const badMonth = await agent.get("/api/v1/me/activity?month=2026-13").expect(400);
    expect(badMonth.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("computes timezone-aware days, grace-window streak, longestStreak, and excludes non-AC from solvedProblemIds", async () => {
    // Fix clock to 2026-12-26T20:00:00Z (which is 2026-12-27 01:30 in Asia/Kolkata!)
    vi.setSystemTime(new Date("2026-12-26T20:00:00.000Z"));
    const { agent, user } = await createAuthenticatedAgent("TzUser");

    await SubmissionModel.create([
      // Dec 26 IST (2026-12-25T23:30:00Z = Dec 26 05:00 IST) -> Accepted
      {
        roomId: "r1",
        problemId: "p_solved_1",
        userId: user.id,
        submittedBy: { id: user.id, displayName: user.displayName, type: "user" },
        language: "python",
        codeHash: "h1",
        status: "finished",
        totalTests: 2,
        passedTests: 2,
        verdictSummary: "Accepted",
        ts: new Date("2026-12-25T23:30:00.000Z"),
        hiddenDetails: [
          {
            index: 1,
            input: "SECRET_SHOULD_NOT_APPEAR",
            expected: "1",
            actual: "1",
            stderr: "",
          },
        ],
      },
      // Dec 25 IST -> Wrong Answer (practiced only, NOT solvedProblemIds)
      {
        roomId: "r1",
        problemId: "p_wrong_1",
        userId: user.id,
        submittedBy: { id: user.id, displayName: user.displayName, type: "user" },
        language: "python",
        codeHash: "h2",
        status: "finished",
        totalTests: 2,
        passedTests: 0,
        verdictSummary: "Wrong Answer",
        ts: new Date("2026-12-25T10:00:00.000Z"),
      },
      // Older 3-day run (Dec 10, 11, 12 IST) -> longestStreak = 3
      {
        roomId: "r1",
        problemId: "p_solved_1",
        userId: user.id,
        submittedBy: { id: user.id, displayName: user.displayName, type: "user" },
        language: "python",
        codeHash: "h3",
        status: "finished",
        totalTests: 2,
        passedTests: 2,
        verdictSummary: "Accepted",
        ts: new Date("2026-12-10T10:00:00.000Z"),
      },
      {
        roomId: "r1",
        problemId: "p_solved_2",
        userId: user.id,
        submittedBy: { id: user.id, displayName: user.displayName, type: "user" },
        language: "python",
        codeHash: "h4",
        status: "finished",
        totalTests: 2,
        passedTests: 2,
        verdictSummary: "Accepted",
        ts: new Date("2026-12-11T10:00:00.000Z"),
      },
    ]);

    await RoomMemberModel.create({
      roomId: "r_dec12",
      memberId: user.id,
      displayName: user.displayName,
      role: "owner",
      joinedAt: new Date("2026-12-12T10:00:00.000Z"),
    });

    const res = await agent
      .get("/api/v1/me/activity?month=2026-12&tz=Asia/Kolkata")
      .expect(200);

    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.today).toBe("2026-12-27");
    expect(res.body.activeToday).toBe(false);
    // Grace window keeps streak alive because Dec 26 & Dec 25 IST are active!
    expect(res.body.currentStreak).toBe(2);
    expect(res.body.longestStreak).toBe(3);
    expect(res.body.solvedProblemIds.sort()).toEqual(["p_solved_1", "p_solved_2"]);
    expect(res.body.totalSolved).toBe(2);
    expect(res.body.recentWeek).toHaveLength(7);
    expect(JSON.stringify(res.body)).not.toContain("SECRET_SHOULD_NOT_APPEAR");

    const dec26 = res.body.days.find((d: { date: string }) => d.date === "2026-12-26");
    expect(dec26.status).toBe("solved");
    const dec25 = res.body.days.find((d: { date: string }) => d.date === "2026-12-25");
    expect(dec25.status).toBe("practiced");
    const dec12 = res.body.days.find((d: { date: string }) => d.date === "2026-12-12");
    expect(dec12.status).toBe("practiced");
  });
});
