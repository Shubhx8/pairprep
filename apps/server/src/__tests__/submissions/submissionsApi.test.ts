import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { RunnerExecuteRequest, RunnerExecuteResponse } from "@pairprep/shared";
import type {
  RunnerJudgeRequest,
  RunnerJudgeResponse,
} from "@pairprep/shared/submissions";
import { EventModel } from "../../models/events.js";
import { ProblemModel } from "../../models/problems.js";
import { ProblemTestModel } from "../../models/problem_tests.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { SubmissionModel } from "../../models/submissions.js";
import { problemTestRepo } from "../../repos/problemTestRepo.js";
import { roomBanRepo } from "../../repos/roomBanRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";
import { createSubmissionsRouter } from "../../routes/submissions.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import type { RunnerClient } from "../../services/runnerClient.js";
import type {
  SubmissionSocketServer,
  TargetableSocket,
} from "../../services/submitNotifier.js";

const MONGO_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/pairprep_t19_api_test";

const CANARY_INPUT = "CANARY_SECRET_INPUT_9f8a";
const CANARY_EXPECTED = "CANARY_SECRET_EXPECTED_9f8a";

class FakeRunnerClient implements RunnerClient {
  public judgeCalls: RunnerJudgeRequest[] = [];
  public executeCalls: RunnerExecuteRequest[] = [];
  public nextJudgeDelayMs = 0;
  public echoStdinAsStdout = false;

  async execute(req: RunnerExecuteRequest): Promise<RunnerExecuteResponse> {
    this.executeCalls.push(req);
    return {
      runId: req.runId,
      verdict: "Completed",
      exitCode: 0,
      signal: null,
      stdout: "ok\n",
      stderr: "",
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 10,
      peakOutputBytes: 3,
      oomKilled: false,
      timedOut: false,
    };
  }

  async judgeBatch(req: RunnerJudgeRequest): Promise<RunnerJudgeResponse> {
    this.judgeCalls.push(req);
    if (this.nextJudgeDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.nextJudgeDelayMs));
    }

    const results = req.tests.map((t) => {
      const expected = t.expected ?? "";
      const actual = this.echoStdinAsStdout ? t.input : expected;
      const verdict = actual === expected ? "Accepted" : "Wrong Answer";
      return {
        index: t.index,
        verdict: verdict as "Accepted" | "Wrong Answer",
        timeMs: 15,
        actual,
        stderr: this.echoStdinAsStdout ? `STDERR_LEAK:${t.input}` : "",
      };
    });
    const passedTests = results.filter((r) => r.verdict === "Accepted").length;
    return {
      runId: req.runId,
      verdictSummary: passedTests === results.length ? "Accepted" : "Wrong Answer",
      passedTests,
      totalTests: req.tests.length,
      totalDurationMs: 30,
      hitBatchCeiling: false,
      results,
    };
  }

  async health() {
    return "ok" as const;
  }
}

async function waitForQueueIdle(queue: RunQueue): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = queue.getStats();
    if (s.active === 0 && s.waiting === 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for RunQueue to drain");
}

describe("T19 Submissions API, INT-5 Isolation & Unified RunQueue", () => {
  let runner: FakeRunnerClient;
  let queue: RunQueue;
  let rateLimiters: ReturnType<typeof createRunRateLimiters>;
  let app: express.Express;
  let problemId: string;
  let emittedToSockets: Array<{ userId: string; event: string; payload: unknown }> = [];
  let fakeSockets: TargetableSocket[] = [];

  const fakeIo: SubmissionSocketServer = {
    in: () => ({
      fetchSockets: async () => fakeSockets,
    }),
  };

  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
    await Promise.all([
      ProblemModel.init(),
      ProblemTestModel.init(),
      RoomModel.init(),
      RoomMemberModel.init(),
      SubmissionModel.init(),
    ]);
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      ProblemModel.deleteMany({}),
      ProblemTestModel.deleteMany({}),
      RoomModel.deleteMany({}),
      RoomMemberModel.deleteMany({}),
      SubmissionModel.deleteMany({}),
      EventModel.deleteMany({}),
    ]);

    runner = new FakeRunnerClient();
    queue = new RunQueue(runner, new RunStore(), () => undefined, {
      maxActive: 1,
      maxWaiting: 5,
      queueTimeoutMs: 5_000,
    });
    rateLimiters = createRunRateLimiters({
      userLimit: 10,
      ipLimit: 20,
      roomLimit: 20,
      windowMs: 60_000,
    });
    emittedToSockets = [];
    fakeSockets = [];

    app = express();
    app.use(express.json({ limit: "256kb" }));
    app.use((req, _res, next) => {
      const uid = req.header("x-test-user");
      if (uid) {
        req.principal = {
          type: "user",
          id: uid,
          displayName: `User ${uid}`,
          role: "user",
          user: {} as never,
        };
      }
      next();
    });
    app.use(
      "/api/v1",
      createSubmissionsRouter({
        runQueue: queue,
        isRunnerEnabled: () => true,
        rateLimiters,
        socketServer: fakeIo,
      })
    );

    const problem = await ProblemModel.create({
      slug: "canary-problem",
      title: "Canary Problem",
      statementMd: "Return output",
      constraintsMd: "n <= 10",
      difficulty: "easy",
      topics: ["arrays"],
      samples: [{ input: "sample-in", expected: "sample-out" }],
      starterCode: {
        python: "print(1)",
        cpp: "int main(){}",
        javascript: "console.log(1)",
      },
      source: "pairprep-original-mit",
      license: "MIT",
      ownerId: null,
      visibility: "bank",
      testCount: 2,
      hiddenTestCount: 1,
    });
    problemId = String(problem._id);
    await problemTestRepo.replaceTestsForProblem(problemId, [
      {
        order: 0,
        input: "sample-in",
        expected: "sample-out",
        isHidden: false,
        timeLimitMs: 2000,
      },
      {
        order: 1,
        input: CANARY_INPUT,
        expected: CANARY_EXPECTED,
        isHidden: true,
        timeLimitMs: 2000,
      },
    ]);
  });

  async function seedInterviewRoom(status: "open" | "live" | "ended" = "live") {
    const room = await roomRepo.createRoom({
      title: "Interview Room",
      ownerId: "interviewer-1",
      type: "interview",
      language: "python",
    });
    room.status = status;
    room.problemId = problemId;
    await room.save();

    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "interviewer-1",
      displayName: "Interviewer",
      role: "interviewer",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "candidate-1",
      displayName: "Candidate",
      role: "candidate",
    });
    return room;
  }

  it("enforces INT-5 canary isolation even when candidate code prints hidden stdin to stdout & stderr", async () => {
    const room = await seedInterviewRoom("live");
    runner.echoStdinAsStdout = true;

    const submitRes = await request(app)
      .post(`/api/v1/rooms/${room.slug}/submit`)
      .set("x-test-user", "candidate-1")
      .send({ language: "python", source: "import sys; print(sys.stdin.read())" });
    expect(submitRes.status).toBe(202);
    expect(submitRes.headers["cache-control"]).toContain("no-store");

    await waitForQueueIdle(queue);
    const submissionId = submitRes.body.submissionId as string;

    // Candidate GET /submissions/:id — zero canary anywhere
    const candGet = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set("x-test-user", "candidate-1");
    expect(candGet.status).toBe(200);
    expect(candGet.headers["cache-control"]).toContain("no-store");
    expect(JSON.stringify(candGet.body)).not.toContain(CANARY_INPUT);
    expect(JSON.stringify(candGet.body)).not.toContain(CANARY_EXPECTED);
    expect(JSON.stringify(candGet.body)).not.toContain(`STDERR_LEAK:${CANARY_INPUT}`);
    expect(candGet.body.perTest[0].isHidden).toBe(false);
    expect(candGet.body.perTest[1]).toMatchObject({
      index: 1,
      isHidden: true,
      verdict: "Wrong Answer",
    });
    expect(Object.keys(candGet.body.perTest[1]).sort()).toEqual([
      "index",
      "isHidden",
      "timeMs",
      "verdict",
    ]);

    // Interviewer GET /submissions/:id — sees full hidden I/O
    const intGet = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set("x-test-user", "interviewer-1");
    expect(intGet.status).toBe(200);
    expect(intGet.body.perTest[1]).toMatchObject({
      index: 1,
      isHidden: true,
      input: CANARY_INPUT,
      expected: CANARY_EXPECTED,
      actual: CANARY_INPUT,
      stderr: `STDERR_LEAK:${CANARY_INPUT}`,
    });

    // Events log contains summary metadata only
    const events = await EventModel.find({ roomId: room.id, type: "submit" }).lean();
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain(CANARY_INPUT);
    expect(JSON.stringify(events[0])).not.toContain(CANARY_EXPECTED);
  });

  it("enforces full auth matrix and protects hidden bank tests in practice rooms", async () => {
    const interviewOpen = await seedInterviewRoom("open");

    // Anonymous -> 401
    expect(
      (
        await request(app)
          .post(`/api/v1/rooms/${interviewOpen.slug}/submit`)
          .send({ language: "python", source: "print(1)" })
      ).status
    ).toBe(401);

    // Client-supplied tests -> 400
    expect(
      (
        await request(app)
          .post(`/api/v1/rooms/${interviewOpen.slug}/submit`)
          .set("x-test-user", "interviewer-1")
          .send({ language: "python", source: "print(1)", tests: [] })
      ).status
    ).toBe(400);

    // Candidate in open (pre-start) interview -> 409 ROOM_NOT_LIVE
    expect(
      (
        await request(app)
          .post(`/api/v1/rooms/${interviewOpen.slug}/submit`)
          .set("x-test-user", "candidate-1")
          .send({ language: "python", source: "print(1)" })
      ).status
    ).toBe(409);

    // Interviewer dry-run in open interview -> 202
    expect(
      (
        await request(app)
          .post(`/api/v1/rooms/${interviewOpen.slug}/submit`)
          .set("x-test-user", "interviewer-1")
          .send({ language: "python", source: "print(1)" })
      ).status
    ).toBe(202);
    await waitForQueueIdle(queue);

    // Practice room owner gets Candidate DTO (bank hidden tests protected)
    const practice = await roomRepo.createRoom({
      title: "Practice Room",
      ownerId: "owner-p",
      type: "practice",
      language: "python",
    });
    practice.problemId = problemId;
    await practice.save();
    await roomMemberRepo.addMember({
      roomId: practice.id,
      memberId: "owner-p",
      displayName: "Owner",
      role: "owner",
    });

    const pSubmit = await request(app)
      .post(`/api/v1/rooms/${practice.slug}/submit`)
      .set("x-test-user", "owner-p")
      .send({ language: "python", source: "print(1)" });
    expect(pSubmit.status).toBe(202);
    await waitForQueueIdle(queue);

    const pGet = await request(app)
      .get(`/api/v1/rooms/${practice.slug}/submissions`)
      .set("x-test-user", "owner-p");
    expect(pGet.status).toBe(200);
    expect(JSON.stringify(pGet.body)).not.toContain(CANARY_INPUT);
    expect(JSON.stringify(pGet.body)).not.toContain(CANARY_EXPECTED);

    // Banned member -> 403
    await roomBanRepo.banPrincipal(
      practice.id,
      { id: "owner-p", type: "user" },
      "system"
    );
    expect(
      (
        await request(app)
          .get(`/api/v1/rooms/${practice.slug}/submissions`)
          .set("x-test-user", "owner-p")
      ).status
    ).toBe(403);
  });

  it("handles concurrent double-Submit with Idempotency-Key (1 row, 1 judge) and 422 on mismatch", async () => {
    const room = await seedInterviewRoom("live");
    const key = crypto.randomUUID();

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/rooms/${room.slug}/submit`)
        .set("x-test-user", "candidate-1")
        .set("Idempotency-Key", key)
        .send({ language: "python", source: "print(1)" }),
      request(app)
        .post(`/api/v1/rooms/${room.slug}/submit`)
        .set("x-test-user", "candidate-1")
        .set("Idempotency-Key", key)
        .send({ language: "python", source: "print(1)" }),
    ]);

    expect(r1.status).toBe(202);
    expect(r2.status).toBe(202);
    expect(r1.body.submissionId).toBe(r2.body.submissionId);
    await waitForQueueIdle(queue);

    expect(await SubmissionModel.countDocuments({ roomId: room.id })).toBe(1);
    expect(runner.judgeCalls).toHaveLength(1);

    const mismatch = await request(app)
      .post(`/api/v1/rooms/${room.slug}/submit`)
      .set("x-test-user", "candidate-1")
      .set("Idempotency-Key", key)
      .send({ language: "python", source: "print(2)" });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("cleans up ghost queued rows when RunQueue.enqueueSubmit fails (409 pending) and cascades deleteRoom", async () => {
    const room = await seedInterviewRoom("live");
    runner.nextJudgeDelayMs = 200;

    const first = await request(app)
      .post(`/api/v1/rooms/${room.slug}/submit`)
      .set("x-test-user", "candidate-1")
      .send({ language: "python", source: "print(1)" });
    expect(first.status).toBe(202);

    const second = await request(app)
      .post(`/api/v1/rooms/${room.slug}/submit`)
      .set("x-test-user", "candidate-1")
      .send({ language: "python", source: "print(2)" });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("RUN_ALREADY_PENDING");
    // Ghost row must have been deleted
    expect(await SubmissionModel.countDocuments({ roomId: room.id })).toBe(1);

    await waitForQueueIdle(queue);

    await roomRepo.deleteRoom(room.id);
    expect(await SubmissionModel.countDocuments({ roomId: room.id })).toBe(0);
    expect(emittedToSockets).toHaveLength(0);
  });

  it("does not overwrite Accepted with Internal Error if socket fanout throws after markFinished", async () => {
    const room = await seedInterviewRoom("live");
    fakeSockets.push({
      data: {
        principal: {
          type: "user",
          id: "candidate-1",
          displayName: "User candidate-1",
          role: "user",
          user: {} as never,
        },
      },
      emit: () => {
        throw new Error("socket emit failure");
      },
    });

    const res = await request(app)
      .post(`/api/v1/rooms/${room.slug}/submit`)
      .set("x-test-user", "candidate-1")
      .send({ language: "python", source: "print(1)" });

    expect(res.status).toBe(202);
    await waitForQueueIdle(queue);

    const saved = await SubmissionModel.findById(res.body.submissionId).lean();
    expect(saved?.status).toBe("finished");
    expect(saved?.verdictSummary).toBe("Accepted");
  });
});
