import crypto from "node:crypto";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { RunnerExecuteRequest } from "@pairprep/shared";
import app from "../../index.js";
import { resetDefaultTrustProxyFn } from "../../config/proxyTrust.js";
import { setSocketServer, type getSocketServer } from "../../events/socketServer.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";
import {
  roomCreationLimiter,
  roomJoinLookupLimiter,
} from "../../middleware/roomRateLimiter.js";
import { authRateLimiter } from "../../middleware/authRateLimiter.js";
import { apiRateLimiter } from "../../middleware/rateLimiter.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";
import {
  createAuthenticatedUserAgent,
  createBarrier,
  createFakeBroadcaster,
  createGuestEditor,
  createIsolatedConcurrencyApp,
  createRoomWithOwner,
  makeExecResponse,
} from "./helpers.js";

describe("T12 REST Idempotency Matrix — Sequential, 20-Parallel & Payload Mismatch (CONC-3)", () => {
  let prevProxy: string | undefined;

  beforeAll(async () => {
    prevProxy = process.env["TRUSTED_PROXY_CIDRS"];
    process.env["TRUSTED_PROXY_CIDRS"] = "127.0.0.1";
    resetDefaultTrustProxyFn();
    await setupTestDb("t12_idempotency_matrix");
  });

  afterAll(async () => {
    if (prevProxy === undefined) delete process.env["TRUSTED_PROXY_CIDRS"];
    else process.env["TRUSTED_PROXY_CIDRS"] = prevProxy;
    resetDefaultTrustProxyFn();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    setSocketServer(undefined);
    roomCreationLimiter.resetKey("::ffff:127.0.0.1");
    roomCreationLimiter.resetKey("127.0.0.1");
    roomJoinLookupLimiter.resetKey("::ffff:127.0.0.1");
    roomJoinLookupLimiter.resetKey("127.0.0.1");
    authRateLimiter.resetKey("::ffff:127.0.0.1");
    authRateLimiter.resetKey("127.0.0.1");
    apiRateLimiter.resetKey("::ffff:127.0.0.1");
    apiRateLimiter.resetKey("127.0.0.1");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setSocketServer(undefined);
  });

  it("POST /api/v1/rooms: sequential replay, 20-parallel identical, and 422 payload mismatch", async () => {
    const { agent, user } = await createAuthenticatedUserAgent(
      app,
      "Room Creator",
      "idemp-create"
    );
    const key = crypto.randomUUID();
    const payload = { title: "Idempotent Matrix Room", language: "python" };

    // 20 parallel identical requests
    const barrier = createBarrier(20);
    const responses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await barrier();
        return agent
          .post("/api/v1/rooms")
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", key)
          .send(payload);
      })
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses.every((s) => s === 201)).toBe(true);
    const roomIds = new Set(responses.map((r) => r.body.room.id as string));
    expect(roomIds.size).toBe(1);
    const firstSlug = responses[0]!.body.room.slug as string;

    // Sequential replay returns exact same 201 + room id
    const replay = await agent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", key)
      .send(payload);
    expect(replay.status).toBe(201);
    expect(replay.body.room.slug).toBe(firstSlug);

    // Exactly 1 room record exists
    const count = await RoomModel.countDocuments({ ownerId: user.id });
    expect(count).toBe(1);

    // Payload mismatch -> 422
    const mismatch = await agent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", key)
      .send({ title: "Different Title", language: "cpp" });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("POST /api/v1/rooms/:slug/run: 20-parallel identical with raised rate limits deduplicate to 1 run (zero 409s)", async () => {
    const { events, broadcaster } = createFakeBroadcaster();
    setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

    let runnerCalls = 0;
    const store = new RunStore();
    const queue = new RunQueue(
      {
        execute: async (req: RunnerExecuteRequest) => {
          runnerCalls++;
          return makeExecResponse(req.runId);
        },
        health: async () => "ok",
      },
      store,
      () => broadcaster
    );

    // Refinement #1: raise test-only run rate limits so all 20 parallel hits reach idempotencyMiddleware
    const raisedLimiters = createRunRateLimiters({
      userLimit: 100,
      ipLimit: 100,
      roomLimit: 100,
    });
    const testApp = createIsolatedConcurrencyApp({
      runQueue: queue,
      runStore: store,
      rateLimiters: raisedLimiters,
    });

    const owner = await createAuthenticatedUserAgent(app, "Run Owner", "idemp-run");
    const room = await createRoomWithOwner(
      owner.user.id,
      owner.user.displayName,
      "Idemp Run Room"
    );
    const editor = await createGuestEditor(room.id, "Run Editor");
    const key = crypto.randomUUID();
    const payload = { language: "python", source: "print('once')", stdin: "" };

    try {
      const barrier = createBarrier(20);
      const responses = await Promise.all(
        Array.from({ length: 20 }, async (_, i) => {
          await barrier();
          return request(testApp)
            .post(`/api/v1/rooms/${room.slug}/run`)
            .set("Cookie", editor.cookie)
            .set("X-Requested-With", "pairprep")
            .set("X-Forwarded-For", `10.40.0.${i + 1}`)
            .set("Idempotency-Key", key)
            .send(payload);
        })
      );

      // Every single one of the 20 parallel hits must return 202 with identical runId (no 409s)
      expect(responses.map((r) => r.status)).toEqual(Array(20).fill(202));
      const runIds = new Set(responses.map((r) => r.body.runId as string));
      expect(runIds.size).toBe(1);
      const runId = [...runIds][0]!;

      await expect
        .poll(() => store.get(runId)?.status === "finished", { timeout: 2000 })
        .toBe(true);

      // Exactly 1 run dispatched and 1 run:queued event emitted
      expect(runnerCalls).toBe(1);
      expect(events.filter((e) => e.event === "run:queued")).toHaveLength(1);
      expect(events.filter((e) => e.event === "run:started")).toHaveLength(1);
      expect(events.filter((e) => e.event === "run:finished")).toHaveLength(1);

      // Sequential replay returns same 202 + runId without emitting
      const replay = await request(testApp)
        .post(`/api/v1/rooms/${room.slug}/run`)
        .set("Cookie", editor.cookie)
        .set("X-Requested-With", "pairprep")
        .set("Idempotency-Key", key)
        .send(payload);
      expect(replay.status).toBe(202);
      expect(replay.body.runId).toBe(runId);
      expect(runnerCalls).toBe(1);
      expect(events.filter((e) => e.event === "run:queued")).toHaveLength(1);

      // Mismatch -> 422
      const mismatch = await request(testApp)
        .post(`/api/v1/rooms/${room.slug}/run`)
        .set("Cookie", editor.cookie)
        .set("X-Requested-With", "pairprep")
        .set("Idempotency-Key", key)
        .send({ language: "python", source: "print('other')", stdin: "" });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    } finally {
      await queue.shutdown();
      await raisedLimiters.resetAll();
    }
  });

  it("PATCH /members/:id, POST /leave, POST /end, and DELETE /:slug: 20-parallel + sequential replay + 422 mismatch", async () => {
    const owner = await createAuthenticatedUserAgent(app, "Owner Admin", "idemp-all");
    const room = await createRoomWithOwner(
      owner.user.id,
      owner.user.displayName,
      "All Routes Idemp"
    );
    const peer = await createAuthenticatedUserAgent(
      app,
      "Leave Peer",
      "idemp-leave-peer"
    );
    const peerMember = await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: peer.user.id,
      displayName: peer.user.displayName,
      role: "editor",
    });

    // 1. PATCH /api/v1/rooms/:slug/members/:id (change role)
    const patchKey = crypto.randomUUID();
    const patchBarrier = createBarrier(20);
    const patchResponses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await patchBarrier();
        return owner.agent
          .patch(`/api/v1/rooms/${room.slug}/members/${peerMember.id}`)
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", patchKey)
          .send({ role: "viewer" });
      })
    );
    expect(patchResponses.map((r) => r.status)).toEqual(Array(20).fill(200));
    expect(new Set(patchResponses.map((r) => r.body.member.role))).toEqual(
      new Set(["viewer"])
    );
    const patchReplay = await owner.agent
      .patch(`/api/v1/rooms/${room.slug}/members/${peerMember.id}`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", patchKey)
      .send({ role: "viewer" });
    expect(patchReplay.status).toBe(200);
    const patchMismatch = await owner.agent
      .patch(`/api/v1/rooms/${room.slug}/members/${peerMember.id}`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", patchKey)
      .send({ role: "editor" });
    expect(patchMismatch.status).toBe(422);

    // 2. POST /api/v1/rooms/:slug/leave (authenticated peer; departing guest rows are deleted for privacy so post-leave replay hits 401 before idempotency)
    const leaveKey = crypto.randomUUID();
    const leaveBarrier = createBarrier(20);
    const leaveResponses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await leaveBarrier();
        return peer.agent
          .post(`/api/v1/rooms/${room.slug}/leave`)
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", leaveKey)
          .send({});
      })
    );
    expect(leaveResponses.map((r) => r.status)).toEqual(Array(20).fill(200));
    expect(await RoomMemberModel.countDocuments({ roomId: room.id })).toBe(1);
    const afterLeaveRoom = await roomRepo.findById(room.id);
    expect(afterLeaveRoom?.memberCount).toBe(1);
    const leaveReplay = await peer.agent
      .post(`/api/v1/rooms/${room.slug}/leave`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", leaveKey)
      .send({});
    expect(leaveReplay.status).toBe(200);
    const leaveMismatch = await peer.agent
      .post(`/api/v1/rooms/${room.slug}/leave`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", leaveKey)
      .send({ extra: true });
    expect(leaveMismatch.status).toBe(422);

    expect(await roomMemberRepo.findMember(room.id, peer.user.id)).toBeNull();

    // 3. POST /api/v1/rooms/:slug/end
    const endKey = crypto.randomUUID();
    const endBarrier = createBarrier(20);
    const endResponses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await endBarrier();
        return owner.agent
          .post(`/api/v1/rooms/${room.slug}/end`)
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", endKey)
          .send({});
      })
    );
    expect(endResponses.map((r) => r.status)).toEqual(Array(20).fill(200));
    expect(new Set(endResponses.map((r) => r.body.room.status))).toEqual(
      new Set(["ended"])
    );
    const endReplay = await owner.agent
      .post(`/api/v1/rooms/${room.slug}/end`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", endKey)
      .send({});
    expect(endReplay.status).toBe(200);
    const endMismatch = await owner.agent
      .post(`/api/v1/rooms/${room.slug}/end`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", endKey)
      .send({ reason: "mismatch" });
    expect(endMismatch.status).toBe(422);

    // 4. DELETE /api/v1/rooms/:slug
    const delKey = crypto.randomUUID();
    const delBarrier = createBarrier(20);
    const delResponses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await delBarrier();
        return owner.agent
          .delete(`/api/v1/rooms/${room.slug}`)
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", delKey);
      })
    );
    expect(delResponses.map((r) => r.status)).toEqual(Array(20).fill(204));
    expect(await roomRepo.findBySlug(room.slug)).toBeNull();
    const delReplay = await owner.agent
      .delete(`/api/v1/rooms/${room.slug}`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", delKey);
    expect(delReplay.status).toBe(204);
    const delMismatch = await owner.agent
      .delete(`/api/v1/rooms/${room.slug}`)
      .set("X-Requested-With", "pairprep")
      .set("Idempotency-Key", delKey)
      .send({ confirm: false });
    expect(delMismatch.status).toBe(422);
  });
});
