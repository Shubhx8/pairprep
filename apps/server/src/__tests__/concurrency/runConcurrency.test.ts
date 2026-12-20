import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RunnerExecuteRequest, RunFinishedPayload } from "@pairprep/shared";
import { resetDefaultTrustProxyFn } from "../../config/proxyTrust.js";
import { setSocketServer, type getSocketServer } from "../../events/socketServer.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";
import { userRepo } from "../../repos/userRepo.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";
import {
  createBarrier,
  createDeferred,
  createFakeBroadcaster,
  createGuestEditor,
  createIsolatedConcurrencyApp,
  createRoomWithOwner,
  makeExecResponse,
  type Deferred,
} from "./helpers.js";

describe("T12 Execution Queue & Rate-Limiter Concurrency (CONC-4, EX-6, SEC-1)", () => {
  let prevProxy: string | undefined;

  beforeAll(async () => {
    prevProxy = process.env["TRUSTED_PROXY_CIDRS"];
    process.env["TRUSTED_PROXY_CIDRS"] = "127.0.0.1";
    resetDefaultTrustProxyFn();
    await setupTestDb("t12_run_concurrency");
  });

  afterAll(async () => {
    if (prevProxy === undefined) delete process.env["TRUSTED_PROXY_CIDRS"];
    else process.env["TRUSTED_PROXY_CIDRS"] = prevProxy;
    resetDefaultTrustProxyFn();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    setSocketServer(undefined);
  });

  afterEach(() => {
    setSocketServer(undefined);
  });

  it("10 simultaneous run requests from 5 users: enforces 1 active, FIFO, 1 pending/user (5x202, 5x409)", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "conc4-owner-5u",
      displayName: "Owner 5U",
      email: "conc4-owner-5u@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "Fairness 5U");
    const users = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => createGuestEditor(room.id, `Runner ${i}`))
    );

    const gates = new Map<string, Deferred<void>>();
    const startedOrder: string[] = [];
    let currentInFlight = 0;
    let peakInFlight = 0;

    const { events, broadcaster } = createFakeBroadcaster();
    setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

    const store = new RunStore();
    const queue = new RunQueue(
      {
        execute: async (req: RunnerExecuteRequest) => {
          currentInFlight++;
          peakInFlight = Math.max(peakInFlight, currentInFlight);
          startedOrder.push(req.runId);
          const gate = createDeferred<void>();
          gates.set(req.runId, gate);
          try {
            await gate.promise;
            return makeExecResponse(req.runId, { stdout: `done:${req.source}\n` });
          } finally {
            currentInFlight--;
          }
        },
        health: async () => "ok",
      },
      store,
      () => broadcaster
    );

    const limiters = createRunRateLimiters();
    const testApp = createIsolatedConcurrencyApp({
      runQueue: queue,
      runStore: store,
      rateLimiters: limiters,
    });

    try {
      // Fire 2 simultaneous requests per user = 10 total in the same tick
      const barrier = createBarrier(10);
      const responses = await Promise.all(
        users.flatMap((u, uIdx) =>
          [0, 1].map(async (attempt) => {
            await barrier();
            const res = await request(testApp)
              .post(`/api/v1/rooms/${room.slug}/run`)
              .set("Cookie", u.cookie)
              .set("X-Requested-With", "pairprep")
              .set("X-Forwarded-For", `10.10.${uIdx + 1}.${attempt + 1}`)
              .send({ language: "python", source: `print(${uIdx}_${attempt})` });
            return { userIndex: uIdx, cookie: u.cookie, res };
          })
        )
      );

      const accepted = responses.filter((r) => r.res.status === 202);
      const rejected = responses.filter((r) => r.res.status === 409);

      expect(accepted).toHaveLength(5);
      expect(rejected).toHaveLength(5);
      for (const rej of rejected) {
        expect(rej.res.body.error.code).toBe("RUN_ALREADY_PENDING");
      }

      // Every distinct user got exactly 1 accepted run
      const acceptedUsers = new Set(accepted.map((a) => a.userIndex));
      expect(acceptedUsers.size).toBe(5);

      // Compute authoritative FIFO enqueue order directly from emitted run:queued events
      const queuedOrder = events
        .filter((e) => e.event === "run:queued")
        .map((e) => (e.payload as { runId: string }).runId);
      expect(queuedOrder).toHaveLength(5);

      // Release each active job one at a time while asserting max concurrency === 1
      for (let step = 0; step < 5; step++) {
        const expectedRunId = queuedOrder[step]!;
        await expect
          .poll(() => startedOrder.includes(expectedRunId), { timeout: 2000 })
          .toBe(true);
        expect(peakInFlight).toBe(1);
        expect(queue.getStats().active).toBe(1);
        gates.get(expectedRunId)!.resolve();
        await expect
          .poll(() => store.get(expectedRunId)?.status === "finished", { timeout: 2000 })
          .toBe(true);
      }

      expect(startedOrder).toEqual(queuedOrder);
      expect(peakInFlight).toBe(1);
      expect(queue.getStats()).toEqual({ active: 0, waiting: 0 });

      // Every accepted requester can fetch their finished result via GET /runs/:id
      for (const acc of accepted) {
        const runId = acc.res.body.runId as string;
        const getRes = await request(testApp)
          .get(`/api/v1/runs/${runId}`)
          .set("Cookie", acc.cookie);
        expect(getRes.status).toBe(200);
        expect(getRes.body.status).toBe("finished");
        expect(getRes.body.verdict).toBe("Completed");
      }

      // Room broadcasts include all 5 finished payloads with matching runBy attribution
      const finishedEvents = events.filter((e) => e.event === "run:finished");
      expect(finishedEvents).toHaveLength(5);
      for (const ev of finishedEvents) {
        expect(ev.room).toBe(`room:${room.id}`);
        const payload = ev.payload as RunFinishedPayload;
        expect(payload.verdict).toBe("Completed");
        expect(payload.runBy.displayName).toMatch(/^Runner [1-5]$/);
      }
    } finally {
      await queue.shutdown();
      await limiters.resetAll();
    }
  });

  it("7 distinct users simultaneously: enforces 1 active + 5 waiting cap (7th gets 503 RUN_QUEUE_FULL)", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "conc4-owner-7u",
      displayName: "Owner 7U",
      email: "conc4-owner-7u@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "Queue Cap 7U");
    // Add 5 guests + owner = 6 max members, then test 7th slot via second room?
    // Room capacity is 6, so use 5 editors + 1 owner = 6 in room 1, plus 1 editor in room 2.
    const room1Guests = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => createGuestEditor(room.id, `R1 User ${i}`))
    );
    const room2Owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "conc4-owner-r2",
      displayName: "Owner R2",
      email: "conc4-owner-r2@example.com",
    });
    const room2 = await createRoomWithOwner(
      room2Owner.id,
      room2Owner.displayName,
      "Queue Cap R2"
    );
    const room2Guest = await createGuestEditor(room2.id, "R2 User 7");

    const gates = new Map<string, Deferred<void>>();
    const startedOrder: string[] = [];
    const { events, broadcaster } = createFakeBroadcaster();
    setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

    const store = new RunStore();
    const queue = new RunQueue(
      {
        execute: async (req: RunnerExecuteRequest) => {
          startedOrder.push(req.runId);
          const gate = createDeferred<void>();
          gates.set(req.runId, gate);
          await gate.promise;
          return makeExecResponse(req.runId);
        },
        health: async () => "ok",
      },
      store,
      () => broadcaster
    );

    const limiters = createRunRateLimiters();
    const testApp = createIsolatedConcurrencyApp({
      runQueue: queue,
      runStore: store,
      rateLimiters: limiters,
    });

    try {
      const callers = [
        ...room1Guests.map((g, i) => ({
          slug: room.slug,
          cookie: g.cookie,
          ip: `10.20.0.${i + 1}`,
        })),
        { slug: room2.slug, cookie: room2Guest.cookie, ip: "10.20.0.6" },
      ];
      // Add a 7th distinct user in room 2 (different user + IP + room)
      const room2GuestB = await createGuestEditor(room2.id, "R2 User 8");
      callers.push({ slug: room2.slug, cookie: room2GuestB.cookie, ip: "10.20.0.7" });

      const barrier = createBarrier(callers.length);
      const responses = await Promise.all(
        callers.map(async (c, i) => {
          await barrier();
          return request(testApp)
            .post(`/api/v1/rooms/${c.slug}/run`)
            .set("Cookie", c.cookie)
            .set("X-Requested-With", "pairprep")
            .set("X-Forwarded-For", c.ip)
            .send({ language: "python", source: `print(${i})` });
        })
      );

      const ok = responses.filter((r) => r.status === 202);
      const full = responses.filter((r) => r.status === 503);
      expect(ok).toHaveLength(6);
      expect(full).toHaveLength(1);
      expect(full[0]!.body.error.code).toBe("RUN_QUEUE_FULL");
      expect(queue.getStats()).toEqual({ active: 1, waiting: 5 });

      // Drain all 6 jobs in FIFO order and verify positions on remaining waiters update
      const queuedOrder = events
        .filter((e) => e.event === "run:queued")
        .map((e) => (e.payload as { runId: string }).runId);
      expect(queuedOrder).toHaveLength(6);

      for (let i = 0; i < queuedOrder.length; i++) {
        const runId = queuedOrder[i]!;
        await expect
          .poll(() => startedOrder.includes(runId), { timeout: 2000 })
          .toBe(true);
        gates.get(runId)!.resolve();
        await expect
          .poll(() => store.get(runId)?.status === "finished", { timeout: 2000 })
          .toBe(true);
      }

      expect(startedOrder).toEqual(queuedOrder);
      expect(queue.getStats()).toEqual({ active: 0, waiting: 0 });
    } finally {
      await queue.shutdown();
      await limiters.resetAll();
    }
  });

  it("parallel 3-layer rate limits (10/user, 10/IP, 15/room) isolate bursts with zero bleed", async () => {
    const owner1 = await userRepo.upsertUser({
      provider: "google",
      providerId: "rl-par-owner1",
      displayName: "RL Owner 1",
      email: "rl-par-owner1@example.com",
    });
    const owner2 = await userRepo.upsertUser({
      provider: "google",
      providerId: "rl-par-owner2",
      displayName: "RL Owner 2",
      email: "rl-par-owner2@example.com",
    });
    const room1 = await createRoomWithOwner(owner1.id, owner1.displayName, "RL Room 1");
    const room2 = await createRoomWithOwner(owner2.id, owner2.displayName, "RL Room 2");

    const r1UserA = await createGuestEditor(room1.id, "R1 User A");
    const r1UserB = await createGuestEditor(room1.id, "R1 User B");
    const r1UserC = await createGuestEditor(room1.id, "R1 User C");
    const r2UserD = await createGuestEditor(room2.id, "R2 User D");

    const store = new RunStore();
    const queue = new RunQueue(
      {
        execute: async (req: RunnerExecuteRequest) => makeExecResponse(req.runId),
        health: async () => "ok",
      },
      store,
      () => undefined
    );
    const limiters = createRunRateLimiters();
    const testApp = createIsolatedConcurrencyApp({
      runQueue: queue,
      runStore: store,
      rateLimiters: limiters,
    });

    try {
      // 1. Per-user isolation: 12 parallel hits from User A (unique IPs, Room 1)
      //    vs 4 simultaneous hits from User D (unique IPs, Room 2).
      //    Bypass queue's 1-pending/user by letting fake enqueue resolve immediately via spy on queue.enqueue.
      let seq = 0;
      const origEnqueue = queue.enqueue.bind(queue);
      queue.enqueue = (input) => {
        seq++;
        const runId = input.runId ?? `rl-run-${seq}`;
        store.createQueued({
          runId,
          roomId: input.roomId,
          language: input.language,
          queuePosition: 1,
          runBy: input.runBy,
        });
        return { runId, status: "queued", queuePosition: 1 };
      };

      try {
        const userABarrier = createBarrier(16);
        const [userAResults, userDResults] = await Promise.all([
          Promise.all(
            Array.from({ length: 12 }, async (_, i) => {
              await userABarrier();
              return request(testApp)
                .post(`/api/v1/rooms/${room1.slug}/run`)
                .set("Cookie", r1UserA.cookie)
                .set("X-Requested-With", "pairprep")
                .set("X-Forwarded-For", `10.30.1.${i + 1}`)
                .send({ language: "python", source: "print(1)" });
            })
          ),
          Promise.all(
            Array.from({ length: 4 }, async (_, i) => {
              await userABarrier();
              return request(testApp)
                .post(`/api/v1/rooms/${room2.slug}/run`)
                .set("Cookie", r2UserD.cookie)
                .set("X-Requested-With", "pairprep")
                .set("X-Forwarded-For", `10.30.2.${i + 1}`)
                .send({ language: "python", source: "print(2)" });
            })
          ),
        ]);

        expect(userAResults.filter((r) => r.status === 202)).toHaveLength(10);
        const userABlocked = userAResults.filter((r) => r.status === 429);
        expect(userABlocked).toHaveLength(2);
        for (const r of userABlocked) {
          expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
        }
        // Zero bleed onto User D in Room 2
        expect(userDResults.filter((r) => r.status === 202)).toHaveLength(4);

        // 2. Per-IP limit: 12 parallel hits from 2 distinct users sharing 1 IP
        await limiters.resetAll();
        const ipBarrier = createBarrier(12);
        const ipResults = await Promise.all(
          Array.from({ length: 12 }, async (_, i) => {
            await ipBarrier();
            return request(testApp)
              .post(`/api/v1/rooms/${room1.slug}/run`)
              .set("Cookie", i % 2 === 0 ? r1UserA.cookie : r1UserB.cookie)
              .set("X-Requested-With", "pairprep")
              .set("X-Forwarded-For", "198.51.100.88")
              .send({ language: "python", source: "print(3)" });
          })
        );
        expect(ipResults.filter((r) => r.status === 202)).toHaveLength(10);
        expect(ipResults.filter((r) => r.status === 429)).toHaveLength(2);

        // 3. Per-room limit: 18 parallel hits across 3 users & unique IPs in Room 1
        //    vs 2 simultaneous hits in Room 2 (zero cross-room bleed)
        await limiters.resetAll();
        const roomUsers = [r1UserA, r1UserB, r1UserC];
        const roomBarrier = createBarrier(20);
        const [room1Results, room2Results] = await Promise.all([
          Promise.all(
            Array.from({ length: 18 }, async (_, i) => {
              await roomBarrier();
              return request(testApp)
                .post(`/api/v1/rooms/${room1.slug}/run`)
                .set("Cookie", roomUsers[i % 3]!.cookie)
                .set("X-Requested-With", "pairprep")
                .set("X-Forwarded-For", `10.30.3.${i + 1}`)
                .send({ language: "python", source: "print(4)" });
            })
          ),
          Promise.all(
            Array.from({ length: 2 }, async (_, i) => {
              await roomBarrier();
              return request(testApp)
                .post(`/api/v1/rooms/${room2.slug}/run`)
                .set("Cookie", r2UserD.cookie)
                .set("X-Requested-With", "pairprep")
                .set("X-Forwarded-For", `10.30.4.${i + 1}`)
                .send({ language: "python", source: "print(5)" });
            })
          ),
        ]);
        expect(room1Results.filter((r) => r.status === 202)).toHaveLength(15);
        expect(room1Results.filter((r) => r.status === 429)).toHaveLength(3);
        expect(room2Results.filter((r) => r.status === 202)).toHaveLength(2);
      } finally {
        queue.enqueue = origEnqueue;
      }
    } finally {
      await queue.shutdown();
      await limiters.resetAll();
    }
  });
});
