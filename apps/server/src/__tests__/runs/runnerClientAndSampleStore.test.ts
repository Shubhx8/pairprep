import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HttpRunnerClient, RunnerClientError } from "../../services/runnerClient.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { SampleRunStore } from "../../services/sampleRunStore.js";
import {
  appendSubmitEvent,
  emitSubmissionResultPerSocket,
} from "../../services/submitNotifier.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { eventRepo } from "../../repos/eventRepo.js";
import type { IRoom } from "../../models/rooms.js";
import type { SubmissionDocLike } from "@pairprep/shared/submissions";

describe("T28b HttpRunnerClient, SampleRunStore & submitNotifier coverage", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("HttpRunnerClient.execute: handles network error, 503 busy, 500 error, bad JSON, malformed schema, and valid payload", async () => {
    const client = new HttpRunnerClient("http://runner.local:4000/", "s".repeat(32));
    const req = {
      runId: "r1",
      language: "python" as const,
      source: "print(1)",
      stdin: "",
    };

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await expect(client.execute(req)).rejects.toMatchObject({
      name: "RunnerClientError",
      statusCode: 503,
      isBusy: false,
    } satisfies Partial<RunnerClientError>);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }));
    await expect(client.execute(req)).rejects.toMatchObject({
      statusCode: 503,
      isBusy: true,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 500 }));
    await expect(client.execute(req)).rejects.toMatchObject({
      statusCode: 500,
      isBusy: false,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response("{bad-json", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await expect(client.execute(req)).rejects.toMatchObject({ statusCode: 502 });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ wrong: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await expect(client.execute(req)).rejects.toMatchObject({ statusCode: 502 });

    const validExecute = {
      runId: "r1",
      verdict: "Completed",
      exitCode: 0,
      signal: null,
      stdout: "1\n",
      stderr: "",
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 12,
      peakOutputBytes: 2,
      oomKilled: false,
      timedOut: false,
    };
    const abortController = new AbortController();
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(validExecute), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await expect(client.execute(req, abortController.signal)).resolves.toMatchObject({
      runId: "r1",
      verdict: "Completed",
    });
  });

  it("HttpRunnerClient.judgeBatch & health: cover error/malformed/valid branches", async () => {
    const client = new HttpRunnerClient("http://runner.local:4000", "s".repeat(32));
    const judgeReq = {
      runId: "j1",
      language: "python" as const,
      source: "print(1)",
      batchMode: "per_test" as const,
      compareMode: "exact" as const,
      stopOnFirstFatal: false,
      batchWallTimeMs: 5000,
      tests: [{ index: 0, timeLimitMs: 1000, input: "", expected: "1" }],
    };

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error("timeout"));
    await expect(client.judgeBatch(judgeReq)).rejects.toMatchObject({
      statusCode: 503,
      isBusy: false,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }));
    await expect(client.judgeBatch(judgeReq)).rejects.toMatchObject({
      statusCode: 503,
      isBusy: true,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 400 }));
    await expect(client.judgeBatch(judgeReq)).rejects.toMatchObject({
      statusCode: 400,
      isBusy: false,
    });

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("nope", { status: 200 }));
    await expect(client.judgeBatch(judgeReq)).rejects.toMatchObject({ statusCode: 502 });

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ bad: 1 }), { status: 200 }));
    await expect(client.judgeBatch(judgeReq)).rejects.toMatchObject({ statusCode: 502 });

    const validJudge = {
      runId: "j1",
      verdictSummary: "Accepted",
      passedTests: 1,
      totalTests: 1,
      totalDurationMs: 25,
      results: [
        {
          index: 0,
          verdict: "Accepted",
          timeMs: 25,
          actual: "1\n",
          stderr: "",
        },
      ],
    };
    const ac = new AbortController();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(validJudge), { status: 200 }));
    await expect(client.judgeBatch(judgeReq, ac.signal)).resolves.toMatchObject({
      verdictSummary: "Accepted",
      passedTests: 1,
    });

    // health()
    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 500 }));
    expect(await client.health()).toBe("degraded");

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ bad: true }), { status: 200 })
      );
    expect(await client.health()).toBe("degraded");

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error("down"));
    expect(await client.health()).toBe("unavailable");

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ok",
          busy: false,
          dockerOk: true,
          memAvailableMb: 512,
          activeRunId: null,
          uptimeSec: 42,
        }),
        { status: 200 }
      )
    );
    expect(await client.health()).toBe("ok");
  });

  it("SampleRunStore: handles TTL pruning, FIFO eviction, queue updates, size, and reset", () => {
    const store = new SampleRunStore({ maxEntries: 2, ttlMs: 1_000 });
    const t0 = new Date(10_000);
    const runBy = { id: "u1", displayName: "Alice", type: "user" as const };

    store.createQueued({
      sampleRunId: "s1",
      roomId: "r1",
      problemId: "p1",
      language: "python",
      totalCases: 2,
      queuePosition: 1,
      runBy,
      createdAt: t0,
    });
    store.createQueued({
      sampleRunId: "s2",
      roomId: "r1",
      problemId: "p1",
      language: "python",
      totalCases: 2,
      queuePosition: 2,
      runBy,
      createdAt: new Date(10_100),
    });
    expect(store.size()).toBe(2);

    store.updateQueuePosition("s1", 0);
    expect(store.get("s1", 10_200)?.queuePosition).toBe(0);

    // Adding s3 evicts oldest s1
    store.createQueued({
      sampleRunId: "s3",
      roomId: "r1",
      problemId: "p1",
      language: "python",
      totalCases: 2,
      queuePosition: 1,
      runBy,
      createdAt: new Date(10_200),
    });
    expect(store.get("s1", 10_250)).toBeNull();
    expect(store.size()).toBe(2);

    // Transition s2 -> running; updateQueuePosition becomes a no-op
    expect(store.markStarted("s2", new Date(10_300))?.status).toBe("running");
    store.updateQueuePosition("s2", 9);
    expect(store.get("s2", 10_350)?.queuePosition).toBeNull();

    // Missing entries return null
    expect(store.markStarted("missing", new Date(10_300))).toBeNull();
    expect(
      store.markFinished("missing", {
        verdictSummary: "Accepted",
        passedCases: 0,
        comparableCases: 0,
        totalCases: 0,
        compileStderr: null,
        totalDurationMs: 0,
        cases: [],
        finishedAt: new Date(10_400),
      })
    ).toBeNull();

    // TTL expiration deletes lazily on get()
    expect(store.get("s3", 12_000)).toBeNull();
    // Prune expired entry on createQueued
    store.createQueued({
      sampleRunId: "s4",
      roomId: "r1",
      problemId: "p1",
      language: "python",
      totalCases: 2,
      queuePosition: 1,
      runBy,
      createdAt: new Date(20_000),
    });
    expect(store.size()).toBe(1);
    store.reset();
    expect(store.size()).toBe(0);
  });

  it("submitNotifier: skips missing io, deleted room, sockets without principal, and swallows eventRepo errors", async () => {
    const fakeSub = {
      id: "sub1",
      roomId: "r1",
      problemId: "p1",
      userId: "u1",
      submittedBy: { id: "u1", displayName: "Alice", type: "user" as const },
      language: "python",
      codeHash: "a".repeat(64),
      status: "finished",
      verdictSummary: "Accepted",
      passedTests: 1,
      totalTests: 1,
      totalDurationMs: 10,
      judgedBy: "server",
      sampleDetails: [],
      hiddenDetails: [],
      ts: new Date(),
    } as unknown as SubmissionDocLike;

    // Missing io
    expect(await emitSubmissionResultPerSocket("r1", fakeSub, {} as never)).toEqual({
      interviewerCount: 0,
      candidateCount: 0,
      skippedCount: 0,
    });

    // Deleted room
    vi.spyOn(roomRepo, "findById").mockResolvedValueOnce({
      id: "r1",
      status: "deleted",
    } as IRoom);
    expect(
      await emitSubmissionResultPerSocket("r1", fakeSub, {
        in: () => ({ fetchSockets: async () => [] }),
      })
    ).toEqual({ interviewerCount: 0, candidateCount: 0, skippedCount: 0 });

    // Socket missing principal
    vi.spyOn(roomRepo, "findById").mockResolvedValueOnce({
      id: "r1",
      status: "live",
      type: "interview",
    } as IRoom);
    expect(
      await emitSubmissionResultPerSocket("r1", fakeSub, {
        in: () => ({
          fetchSockets: async () => [{ data: {}, emit: vi.fn() }],
        }),
      })
    ).toEqual({ interviewerCount: 0, candidateCount: 0, skippedCount: 1 });

    // eventRepo failure is swallowed cleanly
    vi.spyOn(eventRepo, "appendEvent").mockRejectedValueOnce(new Error("mongo down"));
    await expect(
      appendSubmitEvent({
        roomId: "r1",
        userId: "u1",
        submissionId: "sub1",
        verdictSummary: "Accepted",
        passedTests: 1,
        totalTests: 1,
      })
    ).resolves.toBeUndefined();
  });

  it("RunQueue: covers shuttingDown/unavailable guards, queue position refresh, sample_run/submit timeouts, and internal error callbacks", async () => {
    const runStore = new RunStore();
    const sStore = new SampleRunStore();
    const emit = vi.fn();
    const broadcaster = { to: () => ({ emit }) };

    // Null runnerClient throws 503 SANDBOX_UNAVAILABLE
    const unavailQueue = new RunQueue(null, runStore, () => broadcaster);
    expect(() =>
      unavailQueue.enqueue({
        roomId: "r-q",
        language: "python",
        source: "print(1)",
        stdin: "",
        runBy: { id: "u1", displayName: "A", type: "user" },
      })
    ).toThrow(/unavailable/i);

    let callIdx = 0;
    let releaseFirst!: () => void;
    const blockingClient = {
      execute: () =>
        new Promise<never>(() => {
          /* held until released via abort or test end */
        }),
      judgeBatch: async () => {
        callIdx += 1;
        if (callIdx === 1) {
          await new Promise<void>((r) => {
            releaseFirst = r;
          });
        }
        throw new Error("runner crashed");
      },
      health: async () => "ok" as const,
    };

    const q = new RunQueue(blockingClient, runStore, () => broadcaster, {
      queueTimeoutMs: 500,
      sampleRunStore: sStore,
    });

    const onQueuePosition = vi.fn().mockRejectedValueOnce(new Error("cb fail"));
    const onInternalError = vi.fn().mockRejectedValueOnce(new Error("err cb fail"));

    // Job 1 (active sample_run)
    q.enqueueSampleRun({
      sampleRunId: "sr-active",
      roomId: "r-q1",
      problemId: "p1",
      language: "python",
      source: "pass",
      wrappedSource: "pass",
      driverNonce: "0".repeat(32),
      compareMode: "exact",
      userLineOffset: 0,
      userEndLine: 1,
      cases: [{ caseIndex: 0, isCustom: false, input: "[]", expected: "1" }],
      tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
      runBy: { id: "u1", displayName: "A", type: "user" },
    });

    // Job 2 (waiting sample_run -> exercises refreshQueuePositions sample_run branch)
    q.enqueueSampleRun({
      sampleRunId: "sr-wait",
      roomId: "r-q2",
      problemId: "p1",
      language: "python",
      source: "pass",
      wrappedSource: "pass",
      driverNonce: "0".repeat(32),
      compareMode: "exact",
      userLineOffset: 0,
      userEndLine: 1,
      cases: [{ caseIndex: 0, isCustom: false, input: "[]", expected: "1" }],
      tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
      runBy: { id: "u2", displayName: "B", type: "user" },
    });

    // Job 3 (waiting submit -> exercises onQueuePosition & onInternalError branches)
    q.enqueueSubmit({
      submissionId: "sub-wait",
      roomId: "r-q3",
      language: "python",
      source: "pass",
      tests: [{ index: 0, timeLimitMs: 500, input: "", expected: "1" }],
      submittedBy: { id: "u3", displayName: "C", type: "user" },
      callbacks: {
        onStarted: async () => {},
        onQueuePosition,
        onResult: async () => {},
        onInternalError,
      },
    });

    // Trigger release so sr-active fails -> refreshQueuePositions runs on sr-wait & sub-wait
    await new Promise((r) => setTimeout(r, 25));
    releaseFirst();
    await new Promise((r) => setTimeout(r, 80));

    // Shutting down rejects new enqueue attempts with 503 SERVICE_UNAVAILABLE
    await q.shutdown();
    expect(() =>
      q.enqueue({
        roomId: "r-q",
        language: "python",
        source: "print(1)",
        stdin: "",
        runBy: { id: "u9", displayName: "Z", type: "user" },
      })
    ).toThrow(/shutting down/i);
    expect(onQueuePosition).toHaveBeenCalled();
  });
});
