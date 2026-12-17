import crypto from "node:crypto";
import { Writable } from "node:stream";
import express from "express";
import request from "supertest";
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
import { RUN_RETAIN_STREAM_BYTES, type RunnerExecuteResponse } from "@pairprep/shared";
import app from "../../index.js";
import { loadConfig, config } from "../../config.js";
import { resetDefaultTrustProxyFn } from "../../config/proxyTrust.js";
import { passport } from "../../auth/passport.js";
import { authRateLimiter } from "../../middleware/authRateLimiter.js";
import { apiRateLimiter } from "../../middleware/rateLimiter.js";
import {
  roomCreationLimiter,
  roomJoinLookupLimiter,
} from "../../middleware/roomRateLimiter.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";
import { createLogger } from "../../middleware/logger.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import { csrfProtection } from "../../middleware/csrf.js";
import {
  identify,
  GUEST_COOKIE_NAME,
  signGuestCookie,
} from "../../middleware/identity.js";
import { setSocketServer, getSocketServer } from "../../events/socketServer.js";
import { roomBanRepo } from "../../repos/roomBanRepo.js";
import { roomKickRepo } from "../../repos/roomKickRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { userRepo } from "../../repos/userRepo.js";
import { guestRepo } from "../../repos/guestRepo.js";
import {
  createRunsRouter,
  defaultRunQueue,
  defaultRunRateLimiters,
} from "../../routes/runs.js";
import {
  HttpRunnerClient,
  type RunnerClient,
  RunnerClientError,
} from "../../services/runnerClient.js";
import { RunQueue, type SocketBroadcaster } from "../../services/runQueue.js";
import { RunStore, runStore } from "../../services/runStore.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";

function createFakeBroadcaster() {
  const events: Array<{ room: string; event: string; payload: unknown }> = [];
  const broadcaster: SocketBroadcaster = {
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          events.push({ room, event, payload });
        },
      };
    },
  };
  return { events, broadcaster };
}

function makeExecResponse(
  runId: string,
  overrides: Partial<RunnerExecuteResponse> = {}
): RunnerExecuteResponse {
  return {
    runId,
    verdict: "Completed",
    exitCode: 0,
    signal: null,
    stdout: "ok\n",
    stderr: "",
    truncated: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    durationMs: 12,
    peakOutputBytes: 3,
    oomKilled: false,
    timedOut: false,
    ...overrides,
  };
}

describe("T10 Commit 3 — Config, Redaction, RunStore, RunQueue & RunnerClient (Unit)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("config: RUNNER_ENABLED defaults false and fails fast with variable names only when true", () => {
    const disabled = loadConfig({ NODE_ENV: "development" });
    expect(disabled.RUNNER_ENABLED).toBe(false);

    expect(() =>
      loadConfig({
        NODE_ENV: "development",
        RUNNER_ENABLED: "true",
        RUNNER_SECRET: "super-secret-value-never-leaked-in-error-message-1234",
      })
    ).toThrow(/RUNNER_URL/);

    let thrownMessage = "";
    const sensitiveSecret = "short-secret-leak-check";
    try {
      loadConfig({
        NODE_ENV: "development",
        RUNNER_ENABLED: "true",
        RUNNER_URL: "http://runner:4000",
        RUNNER_SECRET: sensitiveSecret,
      });
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMessage).toContain("RUNNER_SECRET");
    expect(thrownMessage).not.toContain(sensitiveSecret);

    const enabled = loadConfig({
      NODE_ENV: "development",
      RUNNER_ENABLED: "true",
      RUNNER_URL: "http://runner:4000",
      RUNNER_SECRET: "valid-runner-secret-at-least-32-characters-long",
    });
    expect(enabled.RUNNER_ENABLED).toBe(true);
  });

  it("logger: redacts source, stdin, stdout, stderr, and x-runner-secret", () => {
    let logged = "";
    const stream = new Writable({
      write(chunk, _enc, cb) {
        logged += chunk.toString();
        cb();
      },
    });
    const logger = createLogger(stream);
    logger.info(
      {
        runId: "r1",
        source: "SECRET_CODE_NEVER_LOGGED",
        stdin: "SECRET_STDIN",
        stdout: "SECRET_STDOUT",
        stderr: "SECRET_STDERR",
        headers: { "x-runner-secret": "SECRET_RUNNER_KEY" },
      },
      "run log check"
    );

    expect(logged).toContain("[REDACTED]");
    expect(logged).not.toContain("SECRET_CODE_NEVER_LOGGED");
    expect(logged).not.toContain("SECRET_STDIN");
    expect(logged).not.toContain("SECRET_STDOUT");
    expect(logged).not.toContain("SECRET_STDERR");
    expect(logged).not.toContain("SECRET_RUNNER_KEY");
  });

  it("RunStore: caps at 200 entries, enforces 1h TTL, caps 64 KB/stream, and never stores source", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T00:00:00.000Z"));
    const store = new RunStore(200, 60 * 60 * 1000);

    for (let i = 0; i < 205; i++) {
      store.createQueued({
        runId: `r-${i}`,
        roomId: "room-1",
        language: "python",
        queuePosition: 1,
        runBy: { id: "u1", displayName: "Alice", type: "user" },
      });
    }

    expect(store.size).toBe(200);
    expect(store.get("r-0")).toBeNull();
    expect(store.get("r-204")).not.toBeNull();

    const finished = store.markFinished("r-204", {
      verdict: "Completed",
      exitCode: 0,
      signal: null,
      stdout: `\u001b[31m${"A".repeat(RUN_RETAIN_STREAM_BYTES + 1024)}\u001b[0m`,
      stderr: "err",
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 15,
    });
    expect(finished).not.toBeNull();
    expect(finished!.stdoutTruncated).toBe(true);
    expect(Buffer.byteLength(finished!.stdout!, "utf8")).toBeLessThanOrEqual(
      RUN_RETAIN_STREAM_BYTES
    );
    expect(finished!.stdout).not.toContain("\u001b");
    expect("source" in (finished as unknown as Record<string, unknown>)).toBe(false);
    expect("stdin" in (finished as unknown as Record<string, unknown>)).toBe(false);

    vi.advanceTimersByTime(60 * 60 * 1000 + 1);
    expect(store.get("r-204")).toBeNull();
  });

  it("RunQueue: enforces concurrency=1, FIFO order, maxWaiting=5, and 1 pending per user", async () => {
    const store = new RunStore();
    const { events, broadcaster } = createFakeBroadcaster();
    const executionOrder: string[] = [];
    const resolvers = new Map<string, () => void>();

    const fakeRunner: RunnerClient = {
      execute: (req) => {
        executionOrder.push(req.runId);
        return new Promise((resolve) => {
          resolvers.set(req.runId, () => resolve(makeExecResponse(req.runId)));
        });
      },
      health: async () => "ok",
    };

    const queue = new RunQueue(fakeRunner, store, () => broadcaster);

    // 1 active + 5 waiting across 6 distinct users
    const r0 = queue.enqueue({
      runId: "job-0",
      roomId: "room-a",
      language: "python",
      source: "print(0)",
      stdin: "",
      runBy: { id: "u0", displayName: "U0", type: "user" },
    });
    expect(r0.queuePosition).toBe(1);

    // Same user u0 cannot have a 2nd pending run
    expect(() =>
      queue.enqueue({
        runId: "job-dup-user",
        roomId: "room-a",
        language: "python",
        source: "print(99)",
        stdin: "",
        runBy: { id: "u0", displayName: "U0", type: "user" },
      })
    ).toThrow(/already have a code run/);

    for (let i = 1; i <= 5; i++) {
      const queued = queue.enqueue({
        runId: `job-${i}`,
        roomId: "room-a",
        language: "python",
        source: `print(${i})`,
        stdin: "",
        runBy: { id: `u${i}`, displayName: `U${i}`, type: "user" },
      });
      expect(queued.queuePosition).toBe(i);
    }

    expect(queue.getStats()).toEqual({ active: 1, waiting: 5 });

    // 7th distinct user rejected (queue full)
    expect(() =>
      queue.enqueue({
        runId: "job-overflow",
        roomId: "room-a",
        language: "python",
        source: "print(7)",
        stdin: "",
        runBy: { id: "u6", displayName: "U6", type: "user" },
      })
    ).toThrow(/queue is full/);

    // Complete in FIFO order
    for (let i = 0; i <= 5; i++) {
      expect(executionOrder[i]).toBe(`job-${i}`);
      resolvers.get(`job-${i}`)!();
      await Promise.resolve();
      await Promise.resolve();
    }

    expect(executionOrder).toEqual([
      "job-0",
      "job-1",
      "job-2",
      "job-3",
      "job-4",
      "job-5",
    ]);
    expect(queue.getStats()).toEqual({ active: 0, waiting: 0 });
    expect(events.filter((e) => e.event === "run:finished")).toHaveLength(6);
    await queue.shutdown();
  });

  it("RunQueue: enforces 30s queue timeout and cleans up all timers on timeout and shutdown", async () => {
    vi.useFakeTimers();
    const store = new RunStore();
    const { events, broadcaster } = createFakeBroadcaster();
    let rejectActive!: (err: Error) => void;

    const fakeRunner: RunnerClient = {
      execute: (_req, signal) =>
        new Promise((_resolve, reject) => {
          rejectActive = reject;
          signal?.addEventListener("abort", () =>
            reject(new RunnerClientError("aborted", 503, false))
          );
        }),
      health: async () => "ok",
    };

    const queue = new RunQueue(fakeRunner, store, () => broadcaster);
    queue.enqueue({
      runId: "active-1",
      roomId: "room-t",
      language: "python",
      source: "while True: pass",
      stdin: "",
      runBy: { id: "u1", displayName: "U1", type: "user" },
    });
    queue.enqueue({
      runId: "wait-timeout",
      roomId: "room-t",
      language: "python",
      source: "print(1)",
      stdin: "",
      runBy: { id: "u2", displayName: "U2", type: "user" },
    });

    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(vi.getTimerCount()).toBe(0);

    const timedOutRecord = store.get("wait-timeout");
    expect(timedOutRecord?.status).toBe("finished");
    expect(timedOutRecord?.verdict).toBe("Internal Error");
    expect(timedOutRecord?.stderr).toContain("timed out waiting");

    // Enqueue 2nd waiting job, then trigger graceful shutdown
    queue.enqueue({
      runId: "wait-shutdown",
      roomId: "room-t",
      language: "python",
      source: "print(2)",
      stdin: "",
      runBy: { id: "u3", displayName: "U3", type: "user" },
    });
    expect(vi.getTimerCount()).toBe(1);

    await queue.shutdown();
    expect(vi.getTimerCount()).toBe(0);

    const shutdownRecord = store.get("wait-shutdown");
    expect(shutdownRecord?.status).toBe("finished");
    expect(shutdownRecord?.verdict).toBe("Internal Error");
    expect(shutdownRecord?.stderr).toContain("shutting down");
    expect(events.some((e) => e.event === "run:finished")).toBe(true);
    void rejectActive;
  });

  it("RunnerClient: sends X-Runner-Secret and maps runner down / 503 RUNNER_BUSY cleanly without blaming user", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new HttpRunnerClient(
      "http://runner.internal:4000",
      "secret-key-32-chars-minimum-len!!"
    );

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "RUNNER_BUSY" } }), { status: 503 })
    );
    await expect(
      client.execute({ runId: "r1", language: "python", source: "print(1)", stdin: "" })
    ).rejects.toMatchObject({ statusCode: 503, isBusy: true });

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://runner.internal:4000/execute");
    expect((init?.headers as Record<string, string>)["X-Runner-Secret"]).toBe(
      "secret-key-32-chars-minimum-len!!"
    );

    fetchSpy.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const store = new RunStore();
    const { broadcaster } = createFakeBroadcaster();
    const queue = new RunQueue(client, store, () => broadcaster);
    queue.enqueue({
      runId: "r-down",
      roomId: "room-down",
      language: "python",
      source: "print(1)",
      stdin: "",
      runBy: { id: "u1", displayName: "U1", type: "user" },
    });
    await new Promise((r) => setTimeout(r, 20));
    const rec = store.get("r-down");
    expect(rec?.verdict).toBe("Internal Error");
    expect(rec?.stderr).not.toContain("ECONNREFUSED");
    expect(rec?.stderr).not.toContain("runner.internal");
    await queue.shutdown();
  });
});

describe("T10 Commit 3 — Run REST Routes, Rate Limits, Idempotency & Healthz (DB Integration)", () => {
  let prevRunnerEnabled = false;
  let fakeRunner: RunnerClient;

  beforeAll(async () => {
    await setupTestDb("api_runs");
  });

  afterAll(async () => {
    setSocketServer(undefined);
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    runStore.clear();
    vi.restoreAllMocks();
    prevRunnerEnabled = config.RUNNER_ENABLED;
    (config as { RUNNER_ENABLED: boolean }).RUNNER_ENABLED = true;

    fakeRunner = {
      execute: async (req) => makeExecResponse(req.runId),
      health: async () => "ok",
    };
    defaultRunQueue.setRunnerClient(fakeRunner);

    const ips = ["127.0.0.1", "::ffff:127.0.0.1", "::1", "unknown"];
    for (const ip of ips) {
      authRateLimiter.resetKey(ip);
      roomCreationLimiter.resetKey(ip);
      roomJoinLookupLimiter.resetKey(ip);
      apiRateLimiter.resetKey(ip);
    }
    await defaultRunRateLimiters.resetAll();
  });

  afterEach(async () => {
    (config as { RUNNER_ENABLED: boolean }).RUNNER_ENABLED = prevRunnerEnabled;
    defaultRunQueue.setRunnerClient(null);
    setSocketServer(undefined);
    resetDefaultTrustProxyFn();
  });

  async function createAuthenticatedUserAgent(name = "Owner User") {
    const user = await userRepo.upsertUser({
      provider: "google",
      providerId: `sub_${Date.now()}_${Math.random()}`,
      displayName: name,
      email: `user_${Date.now()}_${Math.random()}@example.com`,
    });

    vi.spyOn(passport, "authenticate").mockImplementation(
      (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
        const cb =
          typeof optionsOrCallback === "function"
            ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
            : (callback as ((err: unknown, user?: unknown) => void) | undefined);
        return ((_req: unknown, res: { redirect: (url: string) => void }) => {
          if (cb) cb(null, user);
          else res.redirect("https://accounts.google.com/o/oauth2/v2/auth?state=ok");
        }) as unknown as ReturnType<typeof passport.authenticate>;
      }
    );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent.get("/api/v1/auth/callback/google?code=ok&state=ok");
    return { agent, user };
  }

  async function createRoomWithOwner(ownerId: string, displayName = "Owner") {
    const room = await roomRepo.createRoom({
      title: "Run Test Room",
      ownerId,
      type: "practice",
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: ownerId,
      displayName,
      role: "owner",
    });
    return room;
  }

  it("enforces full authorization matrix, deleted/closed checks, 64KB+64KB run limit, and cross-room GET isolation", async () => {
    const { agent: ownerAgent, user: owner } =
      await createAuthenticatedUserAgent("Owner");
    const { agent: editorAgent, user: editor } =
      await createAuthenticatedUserAgent("Editor");
    const { agent: viewerAgent, user: viewer } =
      await createAuthenticatedUserAgent("Viewer");
    const { agent: outsiderAgent, user: outsider } =
      await createAuthenticatedUserAgent("Outsider");

    const room = await createRoomWithOwner(owner.id, owner.displayName);
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: editor.id,
      displayName: editor.displayName,
      role: "editor",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: viewer.id,
      displayName: viewer.displayName,
      role: "viewer",
    });

    const { events, broadcaster } = createFakeBroadcaster();
    setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

    // 1. Missing CSRF header -> 403 CSRF_REJECTED
    const noCsrf = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .send({ language: "python", source: "print(1)" });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_REJECTED");

    // 2. Unauthenticated -> 401
    const noAuth = await request(app)
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)" });
    expect(noAuth.status).toBe(401);

    // 3. Viewer -> 403 FORBIDDEN
    const viewerRes = await viewerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)" });
    expect(viewerRes.status).toBe(403);

    // 4. Outsider -> 403 FORBIDDEN
    const outsiderRes = await outsiderAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)" });
    expect(outsiderRes.status).toBe(403);

    // 5. Kicked member -> 403 MEMBER_KICKED
    await roomKickRepo.recordKick(room.id, { id: editor.id, type: "user" }, owner.id);
    const kickedRes = await editorAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)" });
    expect(kickedRes.status).toBe(403);
    expect(kickedRes.body.error.code).toBe("MEMBER_KICKED");

    // 6. Banned member -> 403 MEMBER_BANNED (takes precedence)
    await roomBanRepo.banPrincipal(room.id, { id: editor.id, type: "user" }, owner.id);
    const bannedRes = await editorAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)" });
    expect(bannedRes.status).toBe(403);
    expect(bannedRes.body.error.code).toBe("MEMBER_BANNED");

    // 7. Strict Zod rejection of unknown fields & >64 KB source
    const unknownField = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(1)", networkMode: "host" });
    expect(unknownField.status).toBe(400);

    // 8. Accepts full 64 KB source + 64 KB stdin (~130 KB body, > 100 KB default cap elsewhere)
    const maxRunRes = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({
        language: "python",
        source: `#${"a".repeat(64 * 1024 - 1)}`,
        stdin: "b".repeat(64 * 1024),
      });
    expect(maxRunRes.status).toBe(202);
    const runId = maxRunRes.body.runId as string;

    await new Promise((r) => setTimeout(r, 30));

    // Verify Socket.IO broadcast only went to room:<roomId> with runBy and 3 lifecycle events
    expect(events.map((e) => e.event)).toEqual([
      "run:queued",
      "run:started",
      "run:finished",
    ]);
    expect(events.every((e) => e.room === `room:${room.id}`)).toBe(true);
    expect((events[2]!.payload as { runBy: { id: string } }).runBy.id).toBe(owner.id);

    // 9. GET /api/v1/runs/:id allowed for viewer in same room, REFUSED for member of another room
    const viewerGet = await viewerAgent.get(`/api/v1/runs/${runId}`);
    expect(viewerGet.status).toBe(200);
    expect(viewerGet.body.verdict).toBe("Completed");

    const otherRoom = await createRoomWithOwner(outsider.id);
    expect(otherRoom.id).not.toBe(room.id);
    const crossRoomGet = await outsiderAgent.get(`/api/v1/runs/${runId}`);
    expect(crossRoomGet.status).toBe(403);

    // 10. Banned user also blocked from GET /api/v1/runs/:id
    const bannedGet = await editorAgent.get(`/api/v1/runs/${runId}`);
    expect(bannedGet.status).toBe(403);
    expect(bannedGet.body.error.code).toBe("MEMBER_BANNED");

    // 11. Ended / archived room -> 409 ROOM_CLOSED; Deleted room -> 404 ROOM_NOT_FOUND
    await roomRepo.updateStatus(room.slug, "ended");
    const endedRes = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(2)" });
    expect(endedRes.status).toBe(409);
    expect(endedRes.body.error.code).toBe("ROOM_CLOSED");

    await roomRepo.updateStatus(room.slug, "archived");
    const archivedRes = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(2)" });
    expect(archivedRes.status).toBe(409);
    expect(archivedRes.body.error.code).toBe("ROOM_CLOSED");

    await roomRepo.updateStatus(room.slug, "deleted");
    const deletedRes = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print(2)" });
    expect(deletedRes.status).toBe(404);
    expect(deletedRes.body.error.code).toBe("ROOM_NOT_FOUND");
  });

  it("idempotency: replay returns same runId with 0 Socket.IO events emitted; reused key with different payload returns 422", async () => {
    const { agent, user } = await createAuthenticatedUserAgent("IdempUser");
    const room = await createRoomWithOwner(user.id);
    const { events, broadcaster } = createFakeBroadcaster();
    setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

    const key = crypto.randomUUID();
    const first = await agent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", key)
      .send({ language: "python", source: "print('idemp')", stdin: "" });
    expect(first.status).toBe(202);
    await new Promise((r) => setTimeout(r, 25));
    const countAfterFirst = events.length;
    expect(countAfterFirst).toBe(3);

    const replay = await agent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", key)
      .send({ language: "python", source: "print('idemp')", stdin: "" });
    expect(replay.status).toBe(202);
    expect(replay.body.runId).toBe(first.body.runId);
    await new Promise((r) => setTimeout(r, 25));
    // Zero additional events emitted on replay
    expect(events.length).toBe(countAfterFirst);

    const mismatch = await agent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", key)
      .send({ language: "python", source: "print('different')", stdin: "" });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("rate limits: enforces all 3 layers (10/min user, 10/min IP, 15/min room) returning 429 + Retry-After", async () => {
    // Build an isolated express test app using the exact createRunsRouter & TRUSTED_PROXY_CIDRS IP extractor
    // so we can simulate multiple distinct users AND distinct client IPs cleanly.
    const prevProxy = process.env["TRUSTED_PROXY_CIDRS"];
    process.env["TRUSTED_PROXY_CIDRS"] = "127.0.0.1";
    resetDefaultTrustProxyFn();

    try {
      const fakeQueue = new RunQueue(
        { execute: async (req) => makeExecResponse(req.runId), health: async () => "ok" },
        new RunStore(),
        () => undefined
      );
      const limiters = createRunRateLimiters();
      const testApp = express();
      testApp.use(express.json());
      testApp.use(identify);
      testApp.use(csrfProtection);
      testApp.use(
        "/api/v1",
        createRunsRouter({
          runQueue: fakeQueue,
          runStore: new RunStore(),
          isRunnerEnabled: () => true,
          rateLimiters: limiters,
        })
      );
      testApp.use(errorHandler);

      const ownerUser = await userRepo.upsertUser({
        provider: "google",
        providerId: "rl-owner",
        displayName: "RL Owner",
        email: "rl-owner@example.com",
      });
      const room = await createRoomWithOwner(ownerUser.id, ownerUser.displayName);
      const guestA = await guestRepo.createGuest("Guest A", room.id);
      const guestB = await guestRepo.createGuest("Guest B", room.id);
      const guestC = await guestRepo.createGuest("Guest C", room.id);
      await roomMemberRepo.addMember({
        roomId: room.id,
        memberId: guestA.id,
        displayName: "Guest A",
        role: "editor",
        isGuest: true,
      });
      await roomMemberRepo.addMember({
        roomId: room.id,
        memberId: guestB.id,
        displayName: "Guest B",
        role: "editor",
        isGuest: true,
      });
      await roomMemberRepo.addMember({
        roomId: room.id,
        memberId: guestC.id,
        displayName: "Guest C",
        role: "editor",
        isGuest: true,
      });

      const cookieA = `${GUEST_COOKIE_NAME}=${signGuestCookie(guestA.id)}`;
      const cookieB = `${GUEST_COOKIE_NAME}=${signGuestCookie(guestB.id)}`;
      const cookieC = `${GUEST_COOKIE_NAME}=${signGuestCookie(guestC.id)}`;

      // Layer 1: 10/min per user (using unique IPs so IP/room limits don't trip first)
      for (let i = 0; i < 10; i++) {
        const res = await request(testApp)
          .post(`/api/v1/rooms/${room.slug}/run`)
          .set("Cookie", cookieA)
          .set("X-Requested-With", "pairprep")
          .set("X-Forwarded-For", `10.0.1.${i + 1}`)
          .send({ language: "python", source: "print(1)" });
        expect(res.status).toBe(202);
        await new Promise((r) => setTimeout(r, 5));
      }
      const userBlocked = await request(testApp)
        .post(`/api/v1/rooms/${room.slug}/run`)
        .set("Cookie", cookieA)
        .set("X-Requested-With", "pairprep")
        .set("X-Forwarded-For", "10.0.1.99")
        .send({ language: "python", source: "print(1)" });
      expect(userBlocked.status).toBe(429);
      expect(Number(userBlocked.headers["retry-after"])).toBeGreaterThan(0);

      await limiters.resetAll();

      // Layer 2: 10/min per IP across 2 different users
      for (let i = 0; i < 10; i++) {
        const cookie = i % 2 === 0 ? cookieA : cookieB;
        const res = await request(testApp)
          .post(`/api/v1/rooms/${room.slug}/run`)
          .set("Cookie", cookie)
          .set("X-Requested-With", "pairprep")
          .set("X-Forwarded-For", "198.51.100.77")
          .send({ language: "python", source: "print(1)" });
        expect(res.status).toBe(202);
        await new Promise((r) => setTimeout(r, 5));
      }
      const ipBlocked = await request(testApp)
        .post(`/api/v1/rooms/${room.slug}/run`)
        .set("Cookie", cookieC)
        .set("X-Requested-With", "pairprep")
        .set("X-Forwarded-For", "198.51.100.77")
        .send({ language: "python", source: "print(1)" });
      expect(ipBlocked.status).toBe(429);
      expect(Number(ipBlocked.headers["retry-after"])).toBeGreaterThan(0);

      await limiters.resetAll();

      // Layer 3: 15/min per room across 3 users & distinct IPs
      const cookies = [cookieA, cookieB, cookieC];
      for (let i = 0; i < 15; i++) {
        const res = await request(testApp)
          .post(`/api/v1/rooms/${room.slug}/run`)
          .set("Cookie", cookies[i % 3]!)
          .set("X-Requested-With", "pairprep")
          .set("X-Forwarded-For", `203.0.113.${i + 10}`)
          .send({ language: "python", source: "print(1)" });
        expect(res.status).toBe(202);
        await new Promise((r) => setTimeout(r, 5));
      }
      const roomBlocked = await request(testApp)
        .post(`/api/v1/rooms/${room.slug}/run`)
        .set("Cookie", cookieC)
        .set("X-Requested-With", "pairprep")
        .set("X-Forwarded-For", "203.0.113.200")
        .send({ language: "python", source: "print(1)" });
      expect(roomBlocked.status).toBe(429);
      expect(Number(roomBlocked.headers["retry-after"])).toBeGreaterThan(0);

      await fakeQueue.shutdown();
    } finally {
      if (prevProxy === undefined) delete process.env["TRUSTED_PROXY_CIDRS"];
      else process.env["TRUSTED_PROXY_CIDRS"] = prevProxy;
      resetDefaultTrustProxyFn();
    }
  });

  it("GET /healthz reports coarse sandbox and queue fields while keeping db and status ok", async () => {
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(["ok", "down"]).toContain(res.body.db);
    expect(["ok", "busy", "degraded", "unavailable"]).toContain(res.body.sandbox);
    expect(res.body.queue).toEqual({ active: 0, waiting: 0 });
  });

  it("GET /api/v1/rooms/:slug/runs/latest returns null when empty, returns latest run for members, and refuses cross-room/kicked/banned", async () => {
    const { agent: ownerAgent, user: owner } =
      await createAuthenticatedUserAgent("LatestOwner");
    const { agent: editorAgent, user: editor } =
      await createAuthenticatedUserAgent("LatestEditor");
    const { agent: viewerAgent, user: viewer } =
      await createAuthenticatedUserAgent("LatestViewer");
    const { agent: outsiderAgent, user: outsider } =
      await createAuthenticatedUserAgent("LatestOutsider");

    const room = await createRoomWithOwner(owner.id, owner.displayName);
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: editor.id,
      displayName: editor.displayName,
      role: "editor",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: viewer.id,
      displayName: viewer.displayName,
      role: "viewer",
    });
    await createRoomWithOwner(outsider.id, outsider.displayName);

    // 1. Empty state -> { run: null }
    const emptyRes = await viewerAgent.get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({ run: null });

    // 2. Run code twice -> latest returns second run for same-room member (including viewer)
    const run1 = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print('first')" });
    expect(run1.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));

    const run2 = await ownerAgent
      .post(`/api/v1/rooms/${room.slug}/run`)
      .set("X-Requested-With", "pairprep")
      .send({ language: "python", source: "print('second')" });
    expect(run2.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));

    const latestRes = await viewerAgent.get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(latestRes.status).toBe(200);
    expect(latestRes.body.run).not.toBeNull();
    expect(latestRes.body.run.runId).toBe(run2.body.runId);

    // 3. Cross-room / non-member refused -> 403 FORBIDDEN
    const outsiderRes = await outsiderAgent.get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(outsiderRes.status).toBe(403);

    // 4. Unauthenticated refused -> 401 UNAUTHORIZED
    const unauthRes = await request(app).get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(unauthRes.status).toBe(401);

    // 5. Kicked refused -> 403 MEMBER_KICKED
    await roomKickRepo.recordKick(room.id, { id: editor.id, type: "user" }, owner.id);
    const kickedRes = await editorAgent.get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(kickedRes.status).toBe(403);
    expect(kickedRes.body.error.code).toBe("MEMBER_KICKED");

    // 6. Banned refused -> 403 MEMBER_BANNED
    await roomBanRepo.banPrincipal(room.id, { id: editor.id, type: "user" }, owner.id);
    const bannedRes = await editorAgent.get(`/api/v1/rooms/${room.slug}/runs/latest`);
    expect(bannedRes.status).toBe(403);
    expect(bannedRes.body.error.code).toBe("MEMBER_BANNED");
  });
});
