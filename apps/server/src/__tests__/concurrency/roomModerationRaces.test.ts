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
import { roomJoinLookupLimiter } from "../../middleware/roomRateLimiter.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { idempotencyRepo } from "../../repos/idempotencyRepo.js";
import { roomBanRepo } from "../../repos/roomBanRepo.js";
import { roomKickRepo } from "../../repos/roomKickRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { userRepo } from "../../repos/userRepo.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { clearTestDb, setupTestDb, teardownTestDb } from "../db/testDb.js";
import {
  createAuthenticatedUserAgent,
  createBarrier,
  createDeferred,
  createFakeBroadcaster,
  createGuestEditor,
  createIsolatedConcurrencyApp,
  createRoomWithOwner,
  makeExecResponse,
} from "./helpers.js";

describe("T12 Room State, Auth & Moderation Races (ROOM-3, ROOM-4, ED-6, SEC-1)", () => {
  let prevProxy: string | undefined;

  beforeAll(async () => {
    prevProxy = process.env["TRUSTED_PROXY_CIDRS"];
    process.env["TRUSTED_PROXY_CIDRS"] = "127.0.0.1";
    resetDefaultTrustProxyFn();
    await setupTestDb("t12_room_moderation_races");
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
    roomJoinLookupLimiter.resetKey("::ffff:127.0.0.1");
    roomJoinLookupLimiter.resetKey("127.0.0.1");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setSocketServer(undefined);
  });

  it("10 distinct guests joining simultaneously: exactly 5 succeed (total 6 incl. owner), 5 get 409 ROOM_FULL", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "join-cap-owner",
      displayName: "Join Owner",
      email: "join-cap-owner@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "Join Cap Room");

    const barrier = createBarrier(10);
    const responses = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        await barrier();
        return request(app)
          .post(`/api/v1/rooms/${room.slug}/join`)
          .set("X-Requested-With", "pairprep")
          .set("X-Forwarded-For", `10.50.0.${i + 1}`)
          .send({ displayName: `Guest ${i + 1}` });
      })
    );

    const joined = responses.filter((r) => r.status === 200);
    const full = responses.filter((r) => r.status === 409);

    expect(joined).toHaveLength(5);
    expect(full).toHaveLength(5);
    for (const f of full) {
      expect(f.body.error.code).toBe("ROOM_FULL");
    }

    const updatedRoom = await roomRepo.findById(room.id);
    const memberDocs = await RoomMemberModel.find({ roomId: room.id }).exec();
    expect(updatedRoom?.memberCount).toBe(6);
    expect(memberDocs).toHaveLength(6);
    expect(new Set(memberDocs.map((m) => m.memberId)).size).toBe(6);
  });

  it("same brand-new principal firing 5 concurrent joins at memberCount=5: all succeed with 1 member doc and memberCount=6", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "dup-join-owner",
      displayName: "Dup Owner",
      email: "dup-join-owner@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "Dup Join 5");

    // Fill 4 slots so memberCount === 5 (owner + 4 editors)
    await Promise.all([1, 2, 3, 4].map((i) => createGuestEditor(room.id, `Filler ${i}`)));
    expect((await roomRepo.findById(room.id))?.memberCount).toBe(5);

    const newcomer = await userRepo.upsertUser({
      provider: "google",
      providerId: "dup-newcomer-6",
      displayName: "Newcomer 6",
      email: "dup-newcomer-6@example.com",
    });

    const barrier = createBarrier(5);
    const results = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        await barrier();
        return roomMemberRepo.addMember({
          roomId: room.id,
          memberId: newcomer.id,
          displayName: newcomer.displayName,
          role: "editor",
          opId: `join-op-${i}`,
        });
      })
    );

    expect(results).toHaveLength(5);
    expect(new Set(results.map((m) => m.id)).size).toBe(1);
    const afterRoom = await roomRepo.findById(room.id);
    expect(afterRoom?.memberCount).toBe(6);
    expect(
      await RoomMemberModel.countDocuments({ roomId: room.id, memberId: newcomer.id })
    ).toBe(1);
  });

  it("concurrent rejoin of existing member with 10 distinct opIds preserves every appliedOpId (no lost update)", async () => {
    const owner = await userRepo.upsertUser({
      provider: "google",
      providerId: "rejoin-owner",
      displayName: "Rejoin Owner",
      email: "rejoin-owner@example.com",
    });
    const room = await createRoomWithOwner(owner.id, owner.displayName, "Rejoin Room");
    const guest = await createGuestEditor(room.id, "Churn Guest");

    const opIds = Array.from({ length: 10 }, (_, i) => `churn-op-${i}`);
    const barrier = createBarrier(opIds.length);
    await Promise.all(
      opIds.map(async (opId) => {
        await barrier();
        await roomMemberRepo.addMember({
          roomId: room.id,
          memberId: guest.guest.id,
          displayName: "Churn Guest",
          role: "editor",
          isGuest: true,
          opId,
        });
      })
    );

    const finalMember = await roomMemberRepo.findMember(room.id, guest.guest.id);
    expect(finalMember).not.toBeNull();
    for (const opId of opIds) {
      expect(finalMember!.appliedOpIds).toContain(opId);
    }
  });

  it.each([
    { action: "demote", expectedStatuses: [403] },
    { action: "kick", expectedStatuses: [403] },
    { action: "ban", expectedStatuses: [403] },
    { action: "end", expectedStatuses: [409] },
    { action: "delete", expectedStatuses: [404] },
  ] as const)(
    "TOCTOU race: %s committed during POST /run idempotency gap prevents enqueue & broadcast",
    async ({ action, expectedStatuses }) => {
      const owner = await createAuthenticatedUserAgent(
        app,
        "TOCTOU Owner",
        `toctou-${action}`
      );
      const room = await createRoomWithOwner(
        owner.user.id,
        owner.user.displayName,
        `TOCTOU ${action}`
      );
      const editor = await createGuestEditor(room.id, "Racing Editor");

      let runnerDispatched = 0;
      const { events, broadcaster } = createFakeBroadcaster();
      setSocketServer(broadcaster as unknown as ReturnType<typeof getSocketServer>);

      const store = new RunStore();
      const queue = new RunQueue(
        {
          execute: async (req: RunnerExecuteRequest) => {
            runnerDispatched++;
            return makeExecResponse(req.runId);
          },
          health: async () => "ok",
        },
        store,
        () => broadcaster
      );
      const limiters = createRunRateLimiters({
        userLimit: 50,
        ipLimit: 50,
        roomLimit: 50,
      });
      const testApp = createIsolatedConcurrencyApp({
        runQueue: queue,
        runStore: store,
        rateLimiters: limiters,
      });

      const pausedInsideIdempotency = createDeferred<void>();
      const releaseIdempotency = createDeferred<void>();
      const origReserve = idempotencyRepo.reserveKey.bind(idempotencyRepo);
      const spy = vi
        .spyOn(idempotencyRepo, "reserveKey")
        .mockImplementation(async (d) => {
          const res = await origReserve(d);
          pausedInsideIdempotency.resolve();
          await releaseIdempotency.promise;
          return res;
        });

      try {
        const runPromise = request(testApp)
          .post(`/api/v1/rooms/${room.slug}/run`)
          .set("Cookie", editor.cookie)
          .set("X-Requested-With", "pairprep")
          .set("Idempotency-Key", crypto.randomUUID())
          .send({ language: "python", source: "print('race')", stdin: "" })
          .then((res) => res);

        // Wait until authorizeRunRoomAccess passed and request is paused inside idempotencyMiddleware
        await pausedInsideIdempotency.promise;

        // Commit the revocation/closure mutation while POST /run is in flight
        if (action === "demote") {
          await roomMemberRepo.updateRole(
            room.id,
            editor.member.id,
            "viewer",
            "op-demote"
          );
        } else if (action === "kick") {
          await roomKickRepo.recordKick(
            room.id,
            { id: editor.guest.id, type: "guest" },
            owner.user.id
          );
          await roomMemberRepo.removeMember(room.id, editor.member.id);
        } else if (action === "ban") {
          await roomBanRepo.banPrincipal(
            room.id,
            { id: editor.guest.id, type: "guest" },
            owner.user.id
          );
          await roomMemberRepo.removeMember(room.id, editor.member.id);
        } else if (action === "end") {
          await roomRepo.updateStatus(room.slug, "ended", "op-end");
        } else {
          await owner.agent
            .delete(`/api/v1/rooms/${room.slug}`)
            .set("X-Requested-With", "pairprep");
        }

        releaseIdempotency.resolve();
        const runRes = await runPromise;

        expect(expectedStatuses).toContain(runRes.status);
        expect(runnerDispatched).toBe(0);
        expect(events.filter((e) => e.event.startsWith("run:"))).toHaveLength(0);
      } finally {
        spy.mockRestore();
        await queue.shutdown();
        await limiters.resetAll();
      }
    }
  );

  it("concurrent End Session and Delete Room leaves room permanently deleted (no resurrection)", async () => {
    const owner = await createAuthenticatedUserAgent(app, "EndDel Owner", "end-del");
    const room = await createRoomWithOwner(
      owner.user.id,
      owner.user.displayName,
      "End vs Delete"
    );

    const barrier = createBarrier(2);
    const [endRes, delRes] = await Promise.all([
      (async () => {
        await barrier();
        return owner.agent
          .post(`/api/v1/rooms/${room.slug}/end`)
          .set("X-Requested-With", "pairprep")
          .send({});
      })(),
      (async () => {
        await barrier();
        return owner.agent
          .delete(`/api/v1/rooms/${room.slug}`)
          .set("X-Requested-With", "pairprep");
      })(),
    ]);

    expect([200, 404]).toContain(endRes.status);
    expect([204]).toContain(delRes.status);
    expect(await roomRepo.findBySlug(room.slug)).toBeNull();
    const rawDoc = await roomRepo.findById(room.id);
    expect(!rawDoc || rawDoc.status === "deleted").toBe(true);
  });
});
