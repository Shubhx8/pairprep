import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import type {
  RunnerJudgeRequest,
  RunnerJudgeResponse,
} from "@pairprep/shared/submissions";
import { createRunsRouter } from "../../routes/runs.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { SampleRunStore } from "../../services/sampleRunStore.js";
import { problemRepo } from "../../repos/problemRepo.js";
import { problemTestRepo } from "../../repos/problemTestRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomBanRepo } from "../../repos/roomBanRepo.js";
import { roomKickRepo } from "../../repos/roomKickRepo.js";
import { SubmissionModel } from "../../models/submissions.js";
import * as identity from "../../middleware/identity.js";
import * as idempotency from "../../middleware/idempotency.js";
import type { RunnerClient } from "../../services/runnerClient.js";

class FakeBatchRunner implements RunnerClient {
  public calls: RunnerJudgeRequest[] = [];
  async execute(): Promise<never> {
    throw new Error("unused");
  }
  async judgeBatch(req: RunnerJudgeRequest): Promise<RunnerJudgeResponse> {
    this.calls.push(req);
    return {
      runId: req.runId,
      verdictSummary: "Accepted",
      passedTests: req.tests.length,
      totalTests: req.tests.length,
      totalDurationMs: 42,
      hitBatchCeiling: false,
      results: req.tests.map((t) => ({
        index: t.index,
        verdict: "Accepted" as const,
        timeMs: 1.5,
        actual: t.expected ?? "[9,9]",
        stderr: "",
        userStdout: "dbg\n",
        stdoutTruncated: false,
        ...(t.expected === null ? { executedOnly: true } : {}),
      })),
    };
  }
  async health() {
    return "ok" as const;
  }
}

describe("T22a POST/GET /api/v1/rooms/:slug/run-samples", () => {
  const roomId = "507f1f77bcf86cd799439011";
  const problemId = "507f1f77bcf86cd799439022";
  const userId = "507f1f77bcf86cd799439033";

  let fakeRunner: FakeBatchRunner;
  let sampleStore: SampleRunStore;
  let queue: RunQueue;
  let app: express.Express;

  beforeEach(() => {
    vi.restoreAllMocks();
    fakeRunner = new FakeBatchRunner();
    sampleStore = new SampleRunStore({ maxEntries: 200, ttlMs: 300_000 });
    queue = new RunQueue(fakeRunner, new RunStore(), () => undefined, {
      sampleRunStore: sampleStore,
    });

    vi.spyOn(identity, "requirePrincipal").mockImplementation((req, _res, next) => {
      req.principal = {
        type: "user",
        id: userId,
        displayName: "Alice",
        role: "user",
        user: {} as never,
      };
      next();
    });
    vi.spyOn(idempotency, "idempotencyMiddleware").mockImplementation(
      (_req, _res, next) => next()
    );

    vi.spyOn(roomRepo, "findBySlug").mockResolvedValue({
      id: roomId,
      slug: "demo-room",
      type: "practice",
      status: "open",
      problemId,
    } as never);
    vi.spyOn(roomRepo, "findById").mockResolvedValue({
      id: roomId,
      slug: "demo-room",
      type: "practice",
      status: "open",
      problemId,
    } as never);
    vi.spyOn(roomBanRepo, "isBanned").mockResolvedValue(false);
    vi.spyOn(roomKickRepo, "isKicked").mockResolvedValue(false);
    vi.spyOn(roomMemberRepo, "findMember").mockResolvedValue({
      roomId,
      memberId: userId,
      role: "owner",
    } as never);
    vi.spyOn(problemRepo, "findMetadataByIdForJudge").mockResolvedValue({
      _id: problemId,
      visibility: "bank",
      ownerId: null,
      testCount: 55,
      hiddenTestCount: 52,
      executionMode: "function",
      entrypoint: "twoSum",
      paramMeta: [
        { name: "nums", type: "int[]" },
        { name: "target", type: "int" },
      ],
      returnType: "int[]",
      compareMode: "unordered_array",
    });
    vi.spyOn(problemTestRepo, "findVisibleSampleTests").mockResolvedValue([
      {
        _id: "t0",
        problemId,
        order: 0,
        input: "[[2,7,11,15],9]",
        expected: "[0,1]",
        isHidden: false,
        timeLimitMs: 2000,
      },
    ]);
    const hiddenSpy = vi.spyOn(problemTestRepo, "findAllTestsForJudge");
    const subSpy = vi.spyOn(SubmissionModel, "create");

    app = express();
    app.use(express.json());
    app.use(
      "/api/v1",
      createRunsRouter({
        runQueue: queue,
        sampleRunStore: sampleStore,
        isRunnerEnabled: () => true,
        rateLimiters: createRunRateLimiters({
          userLimit: 100,
          ipLimit: 100,
          roomLimit: 100,
        }),
      })
    );

    expect(hiddenSpy).not.toHaveBeenCalled();
    expect(subSpy).not.toHaveBeenCalled();
  });

  it("returns 202, downgrades forged isCustom:false inputs, never reads hidden tests, and supports GET recovery", async () => {
    const res = await request(app)
      .post("/api/v1/rooms/demo-room/run-samples")
      .send({
        language: "python",
        source:
          "class Solution:\n    def twoSum(self, nums, target):\n        return [0, 1]\n",
        cases: [
          { caseIndex: 0, input: "[[2, 7, 11, 15], 9]", isCustom: false }, // matches DB semantically
          { caseIndex: 1, input: "[[1,2,3],5]", isCustom: false }, // forged isCustom:false!
        ],
      });

    expect(res.status).toBe(202);
    expect(res.body.status).toBe("queued");
    expect(res.body.sampleRunId).toBeTruthy();

    // Wait for queue to drain
    for (let i = 0; i < 40; i++) {
      if (queue.getStats().active === 0 && queue.getStats().waiting === 0) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(problemTestRepo.findAllTestsForJudge).not.toHaveBeenCalled();
    expect(fakeRunner.calls).toHaveLength(1);
    const runnerReq = fakeRunner.calls[0]!;
    expect(runnerReq.batchMode).toBe("single_container");
    expect(runnerReq.tests[0]!.expected).toBe("[0,1]");
    expect(runnerReq.tests[1]!.expected).toBeNull(); // auto-downgraded!

    const getRes = await request(app).get(
      `/api/v1/rooms/demo-room/run-samples/${res.body.sampleRunId}`
    );
    expect(getRes.status).toBe(200);
    expect(getRes.body.status).toBe("finished");
    expect(getRes.body.passedCases).toBe(1);
    expect(getRes.body.comparableCases).toBe(1);
    expect(getRes.body.cases[0].verdict).toBe("Accepted");
    expect(getRes.body.cases[0].userStdout).toBe("dbg\n");
    expect(getRes.body.cases[1].isCustom).toBe(true);
    expect(getRes.body.cases[1].expected).toBeNull();
    expect(getRes.body.cases[1].verdict).toBe("Executed");
  });

  it("rejects invalid JSON parameter inputs with 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/api/v1/rooms/demo-room/run-samples")
      .send({
        language: "python",
        source: "class Solution: pass",
        cases: [{ caseIndex: 0, input: '[[1,2], "wrong"]' }],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
