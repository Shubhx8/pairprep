import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import crypto from "node:crypto";
import { Writable } from "node:stream";
import express from "express";
import app from "../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "./db/testDb.js";
import { userRepo } from "../repos/userRepo.js";
import { roomRepo } from "../repos/roomRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { guestRepo } from "../repos/guestRepo.js";
import { messageRepo } from "../repos/messageRepo.js";
import { idempotencyRepo } from "../repos/idempotencyRepo.js";
import { RoomModel } from "../models/rooms.js";
import { RoomMemberModel } from "../models/room_members.js";
import { DocUpdateModel } from "../models/doc_updates.js";
import { DocSnapshotModel } from "../models/doc_snapshots.js";
import { MessageModel } from "../models/messages.js";
import { EventModel } from "../models/events.js";
import { ClientMapModel } from "../models/client_map.js";
import { GuestModel } from "../models/guests.js";
import { IdempotencyKeyModel } from "../models/idempotency_keys.js";
import { passport } from "../auth/passport.js";
import { authRateLimiter } from "../middleware/authRateLimiter.js";
import {
  roomCreationLimiter,
  roomJoinLookupLimiter,
} from "../middleware/roomRateLimiter.js";
import { apiRateLimiter } from "../middleware/rateLimiter.js";
import { signGuestCookie, GUEST_COOKIE_NAME } from "../middleware/identity.js";
import { runArchiveAndPurgeJobOnce } from "../services/archiveJob.js";
import { roomsRouter } from "../routes/rooms.js";
import { createLogger, createRequestLogger } from "../middleware/logger.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { csrfProtection } from "../middleware/csrf.js";

describe("Room & Roles API (Task T05)", () => {
  beforeAll(async () => {
    await setupTestDb("api_rooms");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    const ips = ["127.0.0.1", "::ffff:127.0.0.1", "::1", "unknown"];
    for (const ip of ips) {
      authRateLimiter.resetKey(ip);
      roomCreationLimiter.resetKey(ip);
      roomJoinLookupLimiter.resetKey(ip);
      apiRateLimiter.resetKey(ip);
    }
  });

  async function getAuthenticatedAgent(profileData?: {
    displayName?: string;
    email?: string;
    avatarUrl?: string;
    provider?: "google" | "github";
  }) {
    const user = await userRepo.upsertUser({
      provider: profileData?.provider || "google",
      providerId: `sub_${Date.now()}_${Math.random()}`,
      displayName: profileData?.displayName || "Test User",
      email: profileData?.email || `user_${Date.now()}_${Math.random()}@example.com`,
      avatarUrl: profileData?.avatarUrl,
    });

    vi.spyOn(passport, "authenticate").mockImplementation(
      (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
        const cb =
          typeof optionsOrCallback === "function"
            ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
            : (callback as ((err: unknown, user?: unknown) => void) | undefined);
        return ((_req: unknown, res: { redirect: (url: string) => void }) => {
          if (cb) {
            cb(null, user);
          } else {
            res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?state=mock_state`);
          }
        }) as unknown as ReturnType<typeof passport.authenticate>;
      }
    );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent.get(`/api/v1/auth/callback/google?code=mock_code&state=mock_state`);
    return { agent, user };
  }

  // Helper to create a guest agent
  async function getGuestAgent(displayName: string, roomId: string) {
    const guest = await guestRepo.createGuest(displayName, roomId);
    const cookie = `${GUEST_COOKIE_NAME}=${signGuestCookie(guest.id)}`;
    const agent = request.agent(app);
    agent.set("Cookie", cookie);
    return { agent, guest, cookie };
  }

  // -------------------------------------------------------------------------
  // 1. ROUTER COVERAGE GUARD TEST
  // -------------------------------------------------------------------------
  it("router coverage guard: verifies all routes on roomsRouter are accounted for in tests", () => {
    const routeList: Array<{ method: string; path: string }> = [];

    for (const layer of roomsRouter.stack) {
      if (layer.route) {
        const path = layer.route.path;
        const methods = Object.keys(
          (layer.route as unknown as { methods: Record<string, boolean> }).methods
        );
        for (const m of methods) {
          routeList.push({ method: m.toUpperCase(), path });
        }
      }
    }

    const expectedRoutes = [
      { method: "POST", path: "/" },
      { method: "GET", path: "/" },
      { method: "GET", path: "/:slug" },
      { method: "POST", path: "/:slug/join" },
      { method: "POST", path: "/:slug/leave" },
      { method: "PATCH", path: "/:slug/members/:id" },
      { method: "DELETE", path: "/:slug/members/:id" },
      { method: "POST", path: "/:slug/end" },
      { method: "PATCH", path: "/:slug" },
      { method: "POST", path: "/:slug/rotate-link" },
      { method: "DELETE", path: "/:slug" },
      { method: "GET", path: "/:slug/problem" },
      { method: "PATCH", path: "/:slug/problem" },
      { method: "GET", path: "/:slug/messages" },
      { method: "GET", path: "/:slug/authorship" },
    ];

    expect(routeList.length).toBe(expectedRoutes.length);
    for (const exp of expectedRoutes) {
      const match = routeList.some((r) => r.method === exp.method && r.path === exp.path);
      expect(match).toBe(true);
    }
  });

  // -------------------------------------------------------------------------
  // 2. AUTHORIZATION MATRIX TEST
  // -------------------------------------------------------------------------
  describe("Authorization Matrix (Table-Driven)", () => {
    it("enforces strict role and principal matrix against every endpoint", async () => {
      // Setup room with owner
      const { agent: ownerAgent, user: ownerUser } = await getAuthenticatedAgent({
        displayName: "Owner",
      });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Auth Matrix Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Editor user
      const { agent: editorAgent } = await getAuthenticatedAgent({
        displayName: "Editor",
      });
      await editorAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Editor" });

      // Viewer user
      const { agent: viewerAgent } = await getAuthenticatedAgent({
        displayName: "Viewer",
      });
      const viewerJoin = await viewerAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Viewer" });
      const viewerMemberDocId = viewerJoin.body.currentMember.id;
      // Demote to viewer
      await ownerAgent
        .patch(`/api/v1/rooms/${slug}/members/${viewerMemberDocId}`)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });

      // Guest in this room
      const { agent: guestThisRoom, guest: guestDoc } = await getGuestAgent(
        "Guest Member",
        roomId
      );
      await roomMemberRepo.addMember({
        roomId,
        memberId: guestDoc.id,
        displayName: "Guest Member",
        role: "editor",
        isGuest: true,
      });

      // Guest from other room
      const otherRoom = await roomRepo.createRoom({
        title: "Other Room",
        ownerId: ownerUser.id,
      });
      await getGuestAgent("Guest Other", otherRoom.id);

      // Signed in non-member
      const { agent: nonMemberAgent } = await getAuthenticatedAgent({
        displayName: "Non Member",
      });

      // Anonymous agent
      const anonAgent = request.agent(app);

      // Matrix definitions:
      // Endpoint 1: POST /api/v1/rooms (requireUser)
      // Anon -> 401, Guest -> 401, User -> 201
      expect(
        (
          await anonAgent
            .post("/api/v1/rooms")
            .set("X-Requested-With", "pairprep")
            .send({ title: "T" })
        ).status
      ).toBe(401);
      expect(
        (
          await guestThisRoom
            .post("/api/v1/rooms")
            .set("X-Requested-With", "pairprep")
            .send({ title: "T" })
        ).status
      ).toBe(401);
      expect(
        (
          await nonMemberAgent
            .post("/api/v1/rooms")
            .set("X-Requested-With", "pairprep")
            .send({ title: "T" })
        ).status
      ).toBe(201);

      // Endpoint 2: GET /api/v1/rooms (requireUser)
      expect((await anonAgent.get("/api/v1/rooms")).status).toBe(401);
      expect((await guestThisRoom.get("/api/v1/rooms")).status).toBe(401);
      expect((await nonMemberAgent.get("/api/v1/rooms")).status).toBe(200);

      // Endpoint 3: GET /api/v1/rooms/:slug
      // Anon, Guest Other, Non-member -> 200 (PublicRoomDto)
      // Editor, Viewer, Owner -> 200 (Full RoomResponse)
      const anonSlug = await anonAgent.get(`/api/v1/rooms/${slug}`);
      expect(anonSlug.status).toBe(200);
      expect(anonSlug.body.members).toBeUndefined(); // Non-members get public DTO

      const ownerSlug = await ownerAgent.get(`/api/v1/rooms/${slug}`);
      expect(ownerSlug.status).toBe(200);
      expect(ownerSlug.body.members).toBeDefined(); // Members get full DTO

      // Endpoint 4: PATCH /api/v1/rooms/:slug/members/:id (Owner only)
      // Editor -> 403, Viewer -> 403, Owner -> 200
      const patchEditor = await editorAgent
        .patch(`/api/v1/rooms/${slug}/members/${viewerMemberDocId}`)
        .set("X-Requested-With", "pairprep")
        .send({ role: "editor" });
      expect(patchEditor.status).toBe(403);

      const patchOwner = await ownerAgent
        .patch(`/api/v1/rooms/${slug}/members/${viewerMemberDocId}`)
        .set("X-Requested-With", "pairprep")
        .send({ role: "editor" });
      expect(patchOwner.status).toBe(200);
      expect(patchOwner.body.member).toBeDefined();
      expect(patchOwner.body.member.role).toBe("editor");

      // Endpoint 5: DELETE /api/v1/rooms/:slug/members/:id (Owner only)
      const delEditor = await editorAgent
        .delete(`/api/v1/rooms/${slug}/members/${viewerMemberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(delEditor.status).toBe(403);

      // Endpoint 6: POST /api/v1/rooms/:slug/end (Owner only)
      const endViewer = await viewerAgent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("X-Requested-With", "pairprep");
      expect(endViewer.status).toBe(403);

      // Endpoint 7: PATCH /api/v1/rooms/:slug & POST /api/v1/rooms/:slug/rotate-link (Owner only)
      const patchRoomEditor = await editorAgent
        .patch(`/api/v1/rooms/${slug}`)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Hijacked Title" });
      expect(patchRoomEditor.status).toBe(403);

      const patchRoomGuest = await guestThisRoom
        .patch(`/api/v1/rooms/${slug}`)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Guest Title" });
      expect(patchRoomGuest.status).toBe(401);

      const rotateViewer = await viewerAgent
        .post(`/api/v1/rooms/${slug}/rotate-link`)
        .set("X-Requested-With", "pairprep");
      expect(rotateViewer.status).toBe(403);

      const rotateGuest = await guestThisRoom
        .post(`/api/v1/rooms/${slug}/rotate-link`)
        .set("X-Requested-With", "pairprep");
      expect(rotateGuest.status).toBe(401);

      // Endpoint 8: DELETE /api/v1/rooms/:slug (Owner only)
      const delNonMember = await nonMemberAgent
        .delete(`/api/v1/rooms/${slug}`)
        .set("X-Requested-With", "pairprep");
      expect(delNonMember.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // 3. ROOM CREATION & PARTIAL INDEX TESTS
  // -------------------------------------------------------------------------
  describe("ROOM-1: Room Creation & Partial Index", () => {
    it("creates a room with 128-bit unguessable slug and owner member", async () => {
      const { agent } = await getAuthenticatedAgent({ displayName: "Aarav" });
      const res = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({
          title: "System Design Mock",
          type: "practice",
          language: "python",
        });

      expect(res.status).toBe(201);
      expect(res.body.room).toBeDefined();
      expect(res.body.room.slug).toMatch(/^[A-Za-z0-9_-]{22}$/); // 16 bytes base64url = 22 chars
      expect(res.body.currentMember.displayName).toBe("Aarav");
      expect(res.body.currentMember.role).toBe("owner");
    });

    it("partial index test: one owner creates two rooms without Idempotency-Key header", async () => {
      const { agent } = await getAuthenticatedAgent({ displayName: "MultiRoomOwner" });
      const res1 = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room One" });
      expect(res1.status).toBe(201);

      const res2 = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room Two" });
      expect(res2.status).toBe(201);
      expect(res1.body.room.id).not.toBe(res2.body.room.id);
    });

    it("rejects unknown room types with 400", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({
          title: "Unknown Mode Room",
          type: "invalid_mode",
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("strips control characters from title and rejects empty title", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({
          title: "   \u0000\u001F   ", // empty after stripping
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("rate limit: 11th room creation within 1 hour returns 429 RATE_LIMIT_EXCEEDED", async () => {
      const { agent } = await getAuthenticatedAgent();
      for (let i = 0; i < 10; i++) {
        const res = await agent
          .post("/api/v1/rooms")
          .set("X-Requested-With", "pairprep")
          .send({ title: `Room ${i}` });
        expect(res.status).toBe(201);
      }

      const blocked = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room 11" });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
      expect(blocked.headers["retry-after"]).toBeDefined();
    });

    it("owner-insert compensation: failed owner member creation deletes newly created room", async () => {
      const { agent } = await getAuthenticatedAgent();
      vi.spyOn(roomMemberRepo, "addMember").mockRejectedValueOnce(
        new Error("Simulated owner insert failure")
      );

      const res = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Compensation Room" });

      expect(res.status).toBe(500);

      // Verify no orphan room was left in database
      const orphan = await RoomModel.findOne({ title: "Compensation Room" });
      expect(orphan).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 4. ATOMIC CONCURRENCY & THREE DETERMINISTIC SELF-HEAL TESTS
  // -------------------------------------------------------------------------
  describe("ROOM-4: Concurrency & Deterministic Self-Healing", () => {
    it("10 parallel joins on owner room: 5 succeed (200), 5 fail (409 ROOM_FULL), final count 6", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Parallel Joins Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // 10 distinct parallel joiners
      const joinPromises = Array.from({ length: 10 }).map((_, i) =>
        request(app)
          .post(`/api/v1/rooms/${slug}/join`)
          .set("X-Requested-With", "pairprep")
          .send({ displayName: `Parallel Candidate ${i}` })
      );

      const results = await Promise.all(joinPromises);
      const successes = results.filter((r) => r.status === 200);
      const fullFailures = results.filter(
        (r) => r.status === 409 && r.body.error.code === "ROOM_FULL"
      );

      expect(successes.length).toBe(5);
      expect(fullFailures.length).toBe(5);

      const finalRoom = await RoomModel.findById(roomId);
      const finalMembers = await RoomMemberModel.countDocuments({ roomId });
      expect(finalRoom?.memberCount).toBe(6);
      expect(finalMembers).toBe(6);
    });

    it("self-heal 4a (stale-high counter): recount occurs and join succeeds", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Stale High Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Add 2 more members (total real members = 3)
      await roomMemberRepo.addMember({
        roomId,
        memberId: "m2",
        displayName: "M2",
        role: "editor",
      });
      await roomMemberRepo.addMember({
        roomId,
        memberId: "m3",
        displayName: "M3",
        role: "editor",
      });

      // Simulate drift: counter set to 6, updatedAt set to 70 seconds ago (>60s)
      await RoomModel.findByIdAndUpdate(roomId, {
        memberCount: 6,
        memberCountUpdatedAt: new Date(Date.now() - 70000),
      });

      // Join attempt should trigger fenced recount (sees 3 < 6), heal, and succeed
      const joinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Healed Candidate" });

      expect(joinRes.status).toBe(200);
      const updated = await RoomModel.findById(roomId);
      expect(updated?.memberCount).toBe(4); // healed to 3, then incremented to 4
    });

    it("self-heal 4b (fresh full counter): rejects 409 ROOM_FULL without recount", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Fresh Full Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Simulate drift with fresh timestamp (10 seconds ago, <= 60s)
      await RoomModel.findByIdAndUpdate(roomId, {
        memberCount: 6,
        memberCountUpdatedAt: new Date(Date.now() - 10000),
      });

      const countSpy = vi.spyOn(RoomMemberModel, "countDocuments");

      const joinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Blocked Candidate" });

      expect(joinRes.status).toBe(409);
      expect(joinRes.body.error.code).toBe("ROOM_FULL");
      // Must not execute recount query
      expect(countSpy).not.toHaveBeenCalled();
    });

    it("self-heal 4c (concurrent heal, join, and removal): memberCount never exceeds 6", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Concurrent Mix Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Seed 4 members (total 5)
      for (let i = 1; i <= 4; i++) {
        await roomMemberRepo.addMember({
          roomId,
          memberId: `seed_${i}`,
          displayName: `Seed ${i}`,
          role: "editor",
        });
      }

      let removalResult = false;
      const removalOp = async () => {
        removalResult = await roomMemberRepo.removeByMemberId(roomId, "seed_1");
      };

      // Mix 8 concurrent operations: 6 joins, 1 removal, 1 stale trigger
      const ops = [
        ...Array.from({ length: 6 }).map((_, i) =>
          request(app)
            .post(`/api/v1/rooms/${slug}/join`)
            .set("X-Requested-With", "pairprep")
            .send({ displayName: `Mixer ${i}` })
        ),
        removalOp(),
        (async () => {
          await RoomModel.findByIdAndUpdate(roomId, {
            memberCountUpdatedAt: new Date(Date.now() - 75000),
          });
        })(),
      ];

      await Promise.allSettled(ops);

      expect(removalResult).toBe(true);
      const finalRoom = await RoomModel.findById(roomId);
      const actualDocs = await RoomMemberModel.countDocuments({ roomId });
      expect(finalRoom?.memberCount).toBeLessThanOrEqual(6);
      expect(actualDocs).toBeLessThanOrEqual(6);
      expect(finalRoom?.memberCount).toBeGreaterThanOrEqual(actualDocs);
    });

    it("same-principal parallel join creates only 1 membership document", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Same Principal Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      const { agent: userAgent, user } = await getAuthenticatedAgent({
        displayName: "DuplicateUser",
      });

      // 5 concurrent join requests with same authenticated user
      const parallel = Array.from({ length: 5 }).map(() =>
        userAgent
          .post(`/api/v1/rooms/${slug}/join`)
          .set("X-Requested-With", "pairprep")
          .send({ displayName: "DuplicateUser" })
      );

      const results = await Promise.all(parallel);
      for (const r of results) {
        expect(r.status).toBe(200);
      }

      const memberships = await RoomMemberModel.find({ roomId, memberId: user.id });
      expect(memberships.length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // 5. GUEST COOKIES, SECURITY & CROSS-ROOM JOINS
  // -------------------------------------------------------------------------
  describe("AUTH-3: Guest Cookie Security & Lifecycle", () => {
    it("guest cookie on /me returns 401 UNAUTHORIZED", async () => {
      const { cookie } = await getGuestAgent("Guest User", "some-room-id");
      const res = await request(app).get("/api/v1/me").set("Cookie", cookie);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    });

    it("guest cookie on POST /api/v1/rooms returns 401 UNAUTHORIZED", async () => {
      const { cookie } = await getGuestAgent("Guest User", "some-room-id");
      const res = await request(app)
        .post("/api/v1/rooms")
        .set("Cookie", cookie)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Guest Room" });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    });

    it("tampered cookie clears cookie and returns 401 on protected route", async () => {
      const { cookie } = await getGuestAgent("Tamper Guest", "some-room-id");
      const tampered = cookie + "tampered";

      const res = await request(app)
        .patch("/api/v1/rooms/any-slug/members/any-id")
        .set("Cookie", tampered)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
      expect(res.headers["set-cookie"]).toBeDefined(); // Cookie cleared
    });

    it("cross-room guest join creates Room B membership first and sets new cookie", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomA = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room A" });
      const roomB = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room B" });

      // Join Room A as guest
      const joinARes = await request(app)
        .post(`/api/v1/rooms/${roomA.body.room.slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Roaming Guest" });
      expect(joinARes.status).toBe(200);

      const cookieA = (joinARes.headers["set-cookie"] as string[] | undefined)?.[0] || "";

      // Join Room B presenting Room A cookie
      const joinBRes = await request(app)
        .post(`/api/v1/rooms/${roomB.body.room.slug}/join`)
        .set("Cookie", cookieA)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Roaming Guest" });

      expect(joinBRes.status).toBe(200);
      expect(joinBRes.headers["set-cookie"]).toBeDefined();
      const cookieB = (joinBRes.headers["set-cookie"] as string[] | undefined)?.[0] || "";
      expect(cookieB).not.toBe(cookieA);

      // Verify Room A membership is gone and Room A memberCount decremented
      await new Promise((r) => setTimeout(r, 60));
      const roomAMembers = await RoomMemberModel.find({ roomId: roomA.body.room.id });
      expect(roomAMembers.length).toBe(1); // Only room owner remains
      const updatedRoomA = await RoomModel.findById(roomA.body.room.id);
      expect(updatedRoomA?.memberCount).toBe(1);
    });

    it("expired guest cookie clears cookie and returns 401 on protected route", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const room = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Expired Cookie Room" });
      const slug = room.body.room.slug;

      // Join room as guest
      const joinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Soon Expired" });
      const guestCookie =
        (joinRes.headers["set-cookie"] as string[] | undefined)?.[0] || "";
      const guestDoc = await GuestModel.findOne({ displayName: "Soon Expired" });
      expect(guestDoc).not.toBeNull();
      // Manually expire the guest document in MongoDB
      await GuestModel.findByIdAndUpdate(guestDoc!._id, {
        expiresAt: new Date(Date.now() - 10000),
      });

      // Attempt protected action with expired cookie
      const res = await request(app)
        .post(`/api/v1/rooms/${slug}/end`)
        .set("Cookie", guestCookie)
        .set("X-Requested-With", "pairprep");

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
      expect(res.headers["set-cookie"]).toBeDefined(); // Cookie cleared
    });

    it("wrong-room guest cookie receives 403 FORBIDDEN on member actions in a different room", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomA = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room Alpha" });
      const roomB = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room Beta" });

      // Guest joins Room A
      const joinRes = await request(app)
        .post(`/api/v1/rooms/${roomA.body.room.slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Alpha Guest" });
      const cookieA = (joinRes.headers["set-cookie"] as string[] | undefined)?.[0] || "";

      // Present Room A cookie for a member-gated action on Room B
      const actionRes = await request(app)
        .post(`/api/v1/rooms/${roomB.body.room.slug}/end`)
        .set("Cookie", cookieA)
        .set("X-Requested-With", "pairprep");

      expect(actionRes.status).toBe(403);
      expect(actionRes.body.error.code).toBe("FORBIDDEN");
    });
  });

  // -------------------------------------------------------------------------
  // 6. ROLE PATCHING, DEMOTION & REMOVAL RESTRICTIONS
  // -------------------------------------------------------------------------
  describe("ROOM-3: Role Mutation Restrictions", () => {
    it("role patch to owner, interviewer, or candidate returns 400", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Role Test Room" });
      const slug = roomRes.body.room.slug;

      const { agent: userAgent } = await getAuthenticatedAgent({
        displayName: "Student",
      });
      const joined = await userAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Student" });
      const memberDocId = joined.body.currentMember.id;

      for (const invalidRole of ["owner", "interviewer", "candidate"]) {
        const res = await ownerAgent
          .patch(`/api/v1/rooms/${slug}/members/${memberDocId}`)
          .set("X-Requested-With", "pairprep")
          .send({ role: invalidRole });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
      }
    });

    it("owner cannot be demoted (400 CANNOT_DEMOTE_OWNER)", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Owner Demote Room" });
      const slug = roomRes.body.room.slug;
      const ownerMemberDocId = roomRes.body.currentMember.id;

      const res = await ownerAgent
        .patch(`/api/v1/rooms/${slug}/members/${ownerMemberDocId}`)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("CANNOT_DEMOTE_OWNER");
    });

    it("owner cannot be removed (400 CANNOT_REMOVE_OWNER)", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Owner Remove Room" });
      const slug = roomRes.body.room.slug;
      const ownerMemberDocId = roomRes.body.currentMember.id;

      const res = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${ownerMemberDocId}`)
        .set("X-Requested-With", "pairprep");

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("CANNOT_REMOVE_OWNER");
    });

    it("double removal: removing already removed participant returns 404 MEMBER_NOT_FOUND", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Double Remove Room" });
      const slug = roomRes.body.room.slug;

      const { agent: userAgent } = await getAuthenticatedAgent({
        displayName: "To Remove",
      });
      const joined = await userAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "To Remove" });
      const memberDocId = joined.body.currentMember.id;

      const del1 = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${memberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(del1.status).toBe(200);

      const del2 = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${memberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(del2.status).toBe(404);
      expect(del2.body.error.code).toBe("MEMBER_NOT_FOUND");
    });
  });

  // -------------------------------------------------------------------------
  // 7. ROOM LIFECYCLE & CASCADING DELETION
  // -------------------------------------------------------------------------
  describe("ROOM-6: Lifecycle & Cascade Emptiness", () => {
    it("POST /end is idempotent; ended room rejects joins and mutations with 409 ROOM_CLOSED", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "End Room" });
      const slug = roomRes.body.room.slug;

      const end1 = await ownerAgent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("X-Requested-With", "pairprep");
      expect(end1.status).toBe(200);
      expect(end1.body.room.status).toBe("ended");

      // Idempotent end call returns 200 with same body
      const end2 = await ownerAgent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("X-Requested-With", "pairprep");
      expect(end2.status).toBe(200);
      expect(end2.body.room.status).toBe("ended");

      // Joining ended room rejected with 409 ROOM_CLOSED
      const joinEnded = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Late" });
      expect(joinEnded.status).toBe(409);
      expect(joinEnded.body.error.code).toBe("ROOM_CLOSED");

      // Owner can still delete ended room
      const delEnded = await ownerAgent
        .delete(`/api/v1/rooms/${slug}`)
        .set("X-Requested-With", "pairprep");
      expect(delEnded.status).toBe(204);
    });

    it("POST /end on an archived room returns 409 ROOM_CLOSED", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Archived Room End" });
      const slug = roomRes.body.room.slug;

      // Mark room as archived directly in DB
      await RoomModel.updateOne({ slug }, { $set: { status: "archived" } });

      const res = await ownerAgent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("X-Requested-With", "pairprep");

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("ROOM_CLOSED");
    });

    it("cascade deletion emptiness across all 8 collections (children first, room last)", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Cascade Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Seed all child collections
      await DocUpdateModel.create({
        roomId,
        seq: 1,
        authorId: "a",
        ts: new Date(),
        update: Buffer.from("u"),
        size: 1,
      });
      await DocSnapshotModel.create({
        roomId,
        seq: 1,
        ts: new Date(),
        state: Buffer.from("s"),
        text: "t",
      });
      await MessageModel.create({
        roomId,
        authorId: "a",
        text: "hi",
        ts: new Date(),
        kind: "user",
      });
      await EventModel.create({ roomId, userId: "a", type: "join", ts: new Date() });
      await GuestModel.create({
        roomId,
        displayName: "Guest",
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 10000),
      });
      await ClientMapModel.create({ roomId, clientId: 1, actorId: "a" });

      const delRes = await ownerAgent
        .delete(`/api/v1/rooms/${slug}`)
        .set("X-Requested-With", "pairprep");
      expect(delRes.status).toBe(204);

      // Verify all 8 collections are empty for that roomId
      expect(await RoomModel.findById(roomId)).toBeNull();
      expect(await RoomMemberModel.countDocuments({ roomId })).toBe(0);
      expect(await DocUpdateModel.countDocuments({ roomId })).toBe(0);
      expect(await DocSnapshotModel.countDocuments({ roomId })).toBe(0);
      expect(await MessageModel.countDocuments({ roomId })).toBe(0);
      expect(await EventModel.countDocuments({ roomId })).toBe(0);
      expect(await GuestModel.countDocuments({ roomId })).toBe(0);
      expect(await ClientMapModel.countDocuments({ roomId })).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 8. ARCHIVE JOB & GUEST PURGE TESTS
  // -------------------------------------------------------------------------
  describe("Maintenance: Archive Job & Guest Purge", () => {
    it("inactivity archive transitions 30-day idle rooms to archived", async () => {
      const { user } = await getAuthenticatedAgent();
      const room = await roomRepo.createRoom({
        title: "Idle Room",
        ownerId: user.id,
      });

      // Set lastActivityAt to 31 days ago
      await RoomModel.findByIdAndUpdate(room.id, {
        lastActivityAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
      });

      const { archivedCount } = await runArchiveAndPurgeJobOnce();
      expect(archivedCount).toBeGreaterThanOrEqual(1);

      const refreshed = await RoomModel.findById(room.id);
      expect(refreshed?.status).toBe("archived");
    });

    it("guest purge deletes expired room_members and decrements memberCount", async () => {
      const { user } = await getAuthenticatedAgent();
      const room = await roomRepo.createRoom({
        title: "Purge Room",
        ownerId: user.id,
      });

      // Add 2 expired guest members
      await roomMemberRepo.addMember({
        roomId: room.id,
        memberId: "g1",
        displayName: "Expired 1",
        role: "editor",
        isGuest: true,
        guestExpiresAt: new Date(Date.now() - 5000), // expired 5s ago
      });
      await roomMemberRepo.addMember({
        roomId: room.id,
        memberId: "g2",
        displayName: "Expired 2",
        role: "editor",
        isGuest: true,
        guestExpiresAt: new Date(Date.now() - 10000), // expired 10s ago
      });

      const beforeRoom = await RoomModel.findById(room.id);
      expect(beforeRoom?.memberCount).toBe(3); // 1 owner + 2 guests

      const { purgedGuestsCount } = await runArchiveAndPurgeJobOnce();
      expect(purgedGuestsCount).toBeGreaterThanOrEqual(2);

      const afterRoom = await RoomModel.findById(room.id);
      expect(afterRoom?.memberCount).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // 9. CURSOR PAGINATION & DTO KEY-SETS
  // -------------------------------------------------------------------------
  describe("PER-2: Pagination & DTO Exact-Key Tests", () => {
    it("cursor pagination pages through my rooms newest first", async () => {
      const { agent } = await getAuthenticatedAgent();
      for (let i = 0; i < 5; i++) {
        await agent
          .post("/api/v1/rooms")
          .set("X-Requested-With", "pairprep")
          .send({ title: `Paging Room ${i}` });
      }

      // First page with limit = 2
      const p1 = await agent.get("/api/v1/rooms?limit=2");
      expect(p1.status).toBe(200);
      expect(p1.body.rooms.length).toBe(2);
      expect(p1.body.nextCursor).toBeDefined();

      // Second page using cursor
      const p2 = await agent.get(`/api/v1/rooms?limit=2&cursor=${p1.body.nextCursor}`);
      expect(p2.status).toBe(200);
      expect(p2.body.rooms.length).toBe(2);
      expect(p2.body.rooms[0].id).not.toBe(p1.body.rooms[0].id);
    });

    it("malformed cursor returns 400 INVALID_CURSOR", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.get("/api/v1/rooms?cursor=invalid-not-base64url-json");
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_CURSOR");
    });

    it("DTO key-set validation: strictly excludes internal fields (__v, passwords, emails)", async () => {
      const { agent } = await getAuthenticatedAgent({ displayName: "StrictDTO" });
      const res = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Strict Room" });

      const roomKeys = Object.keys(res.body.room);
      expect(roomKeys).not.toContain("__v");
      expect(roomKeys).not.toContain("_id");

      const memberKeys = Object.keys(res.body.currentMember);
      expect(memberKeys).not.toContain("__v");
      expect(memberKeys).not.toContain("_id");
      expect(memberKeys).not.toContain("email");
    });
  });

  // -------------------------------------------------------------------------
  // 10. ELEVEN IDEMPOTENCY TESTS (CONC-3)
  // -------------------------------------------------------------------------
  describe("CONC-3: Idempotency Key Suite", () => {
    it("1. sequential duplicate POST /rooms returns identical 201 response", async () => {
      const { agent } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();
      const payload = { title: "Idempotent Room" };

      const r1 = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send(payload);
      expect(r1.status).toBe(201);

      const r2 = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send(payload);
      expect(r2.status).toBe(201);
      expect(r1.body.room.id).toBe(r2.body.room.id);
      expect(await RoomModel.countDocuments({ title: "Idempotent Room" })).toBe(1);
    });

    it("2. concurrent duplicate POST /rooms creates exactly one room", async () => {
      const { agent } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();
      const payload = { title: "Concurrent Idempotent Room" };

      const [r1, r2] = await Promise.all([
        agent
          .post("/api/v1/rooms")
          .set("Idempotency-Key", key)
          .set("X-Requested-With", "pairprep")
          .send(payload),
        agent
          .post("/api/v1/rooms")
          .set("Idempotency-Key", key)
          .set("X-Requested-With", "pairprep")
          .send(payload),
      ]);

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r1.body.room.id).toBe(r2.body.room.id);
      expect(
        await RoomModel.countDocuments({ title: "Concurrent Idempotent Room" })
      ).toBe(1);
    });

    it("3. reused key with different payload returns 422 IDEMPOTENCY_KEY_REUSED", async () => {
      const { agent } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();

      await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Payload A" });
      const bad = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Payload B" });

      expect(bad.status).toBe(422);
      expect(bad.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    });

    it("4. role patch replay returns cached 200", async () => {
      const { agent } = await getAuthenticatedAgent();
      const room = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Role Replay Room" });
      const slug = room.body.room.slug;

      const { agent: userAgent } = await getAuthenticatedAgent({
        displayName: "Student",
      });
      const join = await userAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Student" });
      const memberDocId = join.body.currentMember.id;

      const key = crypto.randomUUID();
      const r1 = await agent
        .patch(`/api/v1/rooms/${slug}/members/${memberDocId}`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });
      expect(r1.status).toBe(200);

      const r2 = await agent
        .patch(`/api/v1/rooms/${slug}/members/${memberDocId}`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });
      expect(r2.status).toBe(200);
      expect(r1.body.room.id).toBe(r2.body.room.id);
    });

    it("5. end room replay returns cached 200", async () => {
      const { agent } = await getAuthenticatedAgent();
      const room = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "End Replay Room" });
      const slug = room.body.room.slug;

      const key = crypto.randomUUID();
      const r1 = await agent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep");
      expect(r1.status).toBe(200);

      const r2 = await agent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep");
      expect(r2.status).toBe(200);
    });

    it("6. delete room replay returns cached 204", async () => {
      const { agent } = await getAuthenticatedAgent();
      const room = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Delete Replay Room" });
      const slug = room.body.room.slug;

      const key = crypto.randomUUID();
      const r1 = await agent
        .delete(`/api/v1/rooms/${slug}`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep");
      expect(r1.status).toBe(204);

      const r2 = await agent
        .delete(`/api/v1/rooms/${slug}`)
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep");
      expect(r2.status).toBe(204);
    });

    it("7. stale lease (>30s) takeover", async () => {
      const { user } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();
      const route = "/api/v1/rooms";

      // Seed an in-progress record that is 35 seconds old (>30s)
      await IdempotencyKeyModel.create({
        key,
        actorId: user.id,
        route,
        requestHash: "POST:/api/v1/rooms:dummy",
        status: "in_progress",
        startedAt: new Date(Date.now() - 35000),
      });

      // Subsequent reserveKey takes over lease
      const result = await idempotencyRepo.reserveKey({
        key,
        actorId: user.id,
        route,
        requestHash: "POST:/api/v1/rooms:dummy",
      });

      expect(result.status).toBe("won");
    });

    it("8. non-2xx response deletes key, allowing retry", async () => {
      const { agent } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();

      // Send invalid payload (empty title)
      const bad = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "" });
      expect(bad.status).toBe(400);

      // Verify key was deleted so retrying with valid payload succeeds
      const good = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Valid Now" });
      expect(good.status).toBe(201);
    });

    it("9. crash-after-insert recovery via (ownerId, idempotencyKey)", async () => {
      const { agent, user } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();

      // Simulate a created room with this idempotency key where server crashed before owner member insert
      const created = await roomRepo.createRoom({
        title: "Crash Recovery Room",
        ownerId: user.id,
        idempotencyKey: key,
      });

      // Assert no owner member exists prior to the retry
      const ownerBefore = await roomMemberRepo.findMember(created.id, user.id);
      expect(ownerBefore).toBeNull();

      // A retry arrives
      const res = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "Crash Recovery Room" });
      expect(res.status).toBe(201);
      expect(res.body.room.id).toBe(created.id);
      expect(res.body.currentMember).toBeDefined();
      expect(res.body.currentMember.role).toBe("owner");
      expect(res.body.currentMember.displayName).toBe(user.displayName);

      // Verify owner member was created in DB
      const ownerAfter = await roomMemberRepo.findMember(created.id, user.id);
      expect(ownerAfter).not.toBeNull();
      expect(ownerAfter?.memberId).toBe(user.id);
    });

    it("10. invalid UUID idempotency key returns 400 INVALID_IDEMPOTENCY_KEY", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", "not-a-valid-uuid")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room" });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_IDEMPOTENCY_KEY");
    });

    it("11. cached response stores and returns DTO only", async () => {
      const { agent } = await getAuthenticatedAgent();
      const key = crypto.randomUUID();
      await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "DTO Cache Room" });
      const res2 = await agent
        .post("/api/v1/rooms")
        .set("Idempotency-Key", key)
        .set("X-Requested-With", "pairprep")
        .send({ title: "DTO Cache Room" });

      expect(res2.body.room.__v).toBeUndefined();
      expect(res2.body.room._id).toBeUndefined();
      expect(res2.body.currentMember.__v).toBeUndefined();
    });

    it("12. x-idempotency-key alias is not accepted as an idempotency key", async () => {
      const { agent } = await getAuthenticatedAgent();
      const legacyKey = crypto.randomUUID();
      const res1 = await agent
        .post("/api/v1/rooms")
        .set("x-idempotency-key", legacyKey)
        .set("X-Requested-With", "pairprep")
        .send({ title: "No Alias Room 1" });
      expect(res1.status).toBe(201);

      const res2 = await agent
        .post("/api/v1/rooms")
        .set("x-idempotency-key", legacyKey)
        .set("X-Requested-With", "pairprep")
        .send({ title: "No Alias Room 2" });
      expect(res2.status).toBe(201);
      expect(res2.body.room.id).not.toBe(res1.body.room.id);
    });

    it("same Idempotency-Key on DELETE for two different rooms must not replay the first room's 204 (second room really deleted)", async () => {
      const { agent } = await getAuthenticatedAgent();
      const roomA = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room A Delete" });
      expect(roomA.status).toBe(201);
      const slugA = roomA.body.room.slug;
      const roomIdA = roomA.body.room.id;

      const roomB = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Room B Delete" });
      expect(roomB.status).toBe(201);
      const slugB = roomB.body.room.slug;
      const roomIdB = roomB.body.room.id;

      const sharedKey = crypto.randomUUID();

      // Delete Room A with sharedKey
      const resA = await agent
        .delete(`/api/v1/rooms/${slugA}`)
        .set("Idempotency-Key", sharedKey)
        .set("X-Requested-With", "pairprep");
      expect(resA.status).toBe(204);

      // Verify Room A is deleted
      const checkA = await RoomModel.findById(roomIdA);
      expect(checkA).toBeNull();

      // Delete Room B with the same sharedKey - must NOT replay Room A's 204
      const resB = await agent
        .delete(`/api/v1/rooms/${slugB}`)
        .set("Idempotency-Key", sharedKey)
        .set("X-Requested-With", "pairprep");
      expect(resB.status).toBe(204);

      // Verify Room B is really deleted, confirming no cached replay occurred
      const checkB = await RoomModel.findById(roomIdB);
      expect(checkB).toBeNull();
    });

    it("no idempotency_keys.route contains a raw slug", async () => {
      const { agent } = await getAuthenticatedAgent();
      const createRes = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Delete Idempotency Slug Test" });
      expect(createRes.status).toBe(201);
      const slug = createRes.body.room.slug;

      const deleteKey = crypto.randomUUID();
      const deleteRes = await agent
        .delete(`/api/v1/rooms/${slug}`)
        .set("Idempotency-Key", deleteKey)
        .set("X-Requested-With", "pairprep");
      expect(deleteRes.status).toBe(204);

      const record = await IdempotencyKeyModel.findOne({ key: deleteKey });
      expect(record).not.toBeNull();
      expect(record?.route).not.toContain(slug);
      expect(record?.route).toMatch(/^\/api\/v1\/rooms\/:slug~[0-9a-f]{16}$/);
    });
  });

  // -------------------------------------------------------------------------
  // 11. LOG REDACTION, ERROR SANITIZATION & NAT RATE LIMITING
  // -------------------------------------------------------------------------
  describe("Security: Slug Redaction & Error Sanitization", () => {
    it("error messages on 404 never echo the slug", async () => {
      const secretSlug = "secret-128bit-random-slug-xyz123";
      const res = await request(app).get(`/api/v1/rooms/${secretSlug}`);
      expect(res.status).toBe(404);
      expect(res.body.error.message).toBe("Room not found");
      expect(res.body.error.message).not.toContain(secretSlug);
    });

    it("lookup rate limiter uses skipSuccessfulRequests: true", async () => {
      const { agent } = await getAuthenticatedAgent();
      const room = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "NAT Limiter Room" });
      const slug = room.body.room.slug;

      // 65 rapid successful lookups from same IP do not trip the 60 req/min limit
      for (let i = 0; i < 65; i++) {
        const res = await request(app).get(`/api/v1/rooms/${slug}`);
        expect(res.status).toBe(200);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 12. REVIEWER-REQUIRED TESTS
  // -------------------------------------------------------------------------
  describe("Reviewer: Removed-guest 403, Real-log slug redaction, Error-body slug exclusion", () => {
    /**
     * REVIEWER TEST A: Removed guest receives 403 FORBIDDEN on later actions.
     * After the owner removes a joined guest, the same guest cookie must be
     * rejected with 403 on any member-gated endpoint.
     */
    it("removed guest receives 403 FORBIDDEN on subsequent room actions", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({
        displayName: "Owner",
      });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Guest Removal Test Room" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Guest joins the room
      const joinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Removable Guest" });
      expect(joinRes.status).toBe(200);

      const guestMemberDocId = joinRes.body.currentMember.id;
      const guestCookie =
        (joinRes.headers["set-cookie"] as string[] | undefined)?.[0] || "";
      expect(guestCookie).toBeTruthy();

      // Owner removes the guest
      const removeRes = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${guestMemberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(removeRes.status).toBe(200);

      // Verify the guest is no longer in the DB
      const removed = await RoomMemberModel.findById(guestMemberDocId);
      expect(removed).toBeNull();

      // Guest attempts to GET room details. Under P0-D, owner kick records ban, so removed guest receives 403 MEMBER_BANNED
      const afterRemoval = await request(app)
        .get(`/api/v1/rooms/${slug}`)
        .set("Cookie", guestCookie);
      expect(afterRemoval.status).toBe(403);
      expect(afterRemoval.body.error.code).toBe("MEMBER_BANNED");
      expect(afterRemoval.body.currentMember).toBeUndefined();
      expect(afterRemoval.body.members).toBeUndefined();

      // Use PATCH (member + owner role required) to confirm 403 FORBIDDEN
      const patchAfterRemoval = await request(app)
        .patch(`/api/v1/rooms/${slug}/members/${guestMemberDocId}`)
        .set("Cookie", guestCookie)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });

      expect(patchAfterRemoval.status).toBe(403);
      expect(patchAfterRemoval.body.error.code).toBe("FORBIDDEN");
      // Error message must not contain the room slug or the member id
      expect(patchAfterRemoval.body.error.message).not.toContain(slug);
      expect(patchAfterRemoval.body.error.message).not.toContain(roomId);

      // Also verify POST /end on removed guest returns 403 via requireMember
      const endRes = await request(app)
        .post(`/api/v1/rooms/${slug}/end`)
        .set("Cookie", guestCookie)
        .set("X-Requested-With", "pairprep");
      expect(endRes.status).toBe(403);
      expect(endRes.body.error.code).toBe("FORBIDDEN");
      expect(endRes.body.error.message).not.toContain(slug);
    });

    /**
     * REVIEWER TEST B: Request logs redact the slug in the path field.
     * Uses a Writable stream wired into createLogger (same pattern as logger.test.ts)
     * to capture real JSON log output and assert that the path field replaces the
     * 22-char base64url slug with ":slug".
     */
    it("request logs redact the 22-char slug in path field (real captured log output)", async () => {
      // Capture log output into an in-memory stream
      const logChunks: string[] = [];
      const captureStream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString());
          callback();
        },
      });

      // Build a minimal test app wired directly with the production requestLogger factory
      const captureLogger = createLogger(captureStream);
      const testApp = express();
      testApp.use(createRequestLogger(captureLogger));

      // Attach a stub handler for the rooms/:slug path
      testApp.get("/api/v1/rooms/:slug", (_req, res) => {
        res.status(200).json({ stub: true });
      });

      // Use a deterministic 22-char base64url slug (16 bytes)
      const realSlug = "aB3dEfGhIjKlMnOpQrStUv"; // exactly 22 chars, matches [A-Za-z0-9_-]{22}
      await request(testApp).get(`/api/v1/rooms/${realSlug}`);

      expect(logChunks.length).toBeGreaterThan(0);
      const parsed = JSON.parse(logChunks[logChunks.length - 1]!);

      // The slug must be replaced by :slug in the log path
      expect(parsed.path).toBe("/api/v1/rooms/:slug");
      expect(parsed.path).not.toContain(realSlug);

      // Raw captured bytes must not contain the slug either
      const rawOutput = logChunks.join("");
      expect(rawOutput).not.toContain(realSlug);
    });

    /**
     * REVIEWER TEST C: 403 and 409 error response bodies never contain the slug.
     * Exercises the two error codes the reviewer called out explicitly.
     */
    it("403 FORBIDDEN and 409 ROOM_FULL error bodies never echo the slug", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({
        displayName: "Owner",
      });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Error Body Slug Test" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Fill room to capacity (owner = 1, add 5 more)
      for (let i = 0; i < 5; i++) {
        await roomMemberRepo.addMember({
          roomId,
          memberId: `filler_${i}`,
          displayName: `Filler ${i}`,
          role: "editor",
        });
      }

      // Count guests before join attempt
      const guestsBefore = await GuestModel.countDocuments({ roomId });

      // 409 ROOM_FULL – join attempt on a full room
      const fullRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Overflow Guest" });
      expect(fullRes.status).toBe(409);
      expect(fullRes.body.error.code).toBe("ROOM_FULL");
      // Error message must not leak the slug
      const fullMsg: string = fullRes.body.error.message ?? "";
      expect(fullMsg).not.toContain(slug);

      // Assert no orphan guest document after join failure
      const guestsAfter = await GuestModel.countDocuments({ roomId });
      expect(guestsAfter).toBe(guestsBefore);

      // 403 FORBIDDEN – non-member tries a member-only action
      const { agent: nonMemberAgent } = await getAuthenticatedAgent({
        displayName: "Outsider",
      });
      const forbiddenRes = await nonMemberAgent
        .post(`/api/v1/rooms/${slug}/end`)
        .set("X-Requested-With", "pairprep");
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.error.code).toBe("FORBIDDEN");
      const forbiddenMsg: string = forbiddenRes.body.error.message ?? "";
      expect(forbiddenMsg).not.toContain(slug);
    });

    it("500 raised inside a room route does not log the slug, and no logger prints req.originalUrl, req.url or req.path unredacted", async () => {
      const logChunks: string[] = [];
      const captureStream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString());
          callback();
        },
      });

      const captureLogger = createLogger(captureStream);
      const testApp = express();
      testApp.use(createRequestLogger(captureLogger));

      const realSlug = "aB3dEfGhIjKlMnOpQrStUv";
      testApp.get("/api/v1/rooms/:slug", (_req, _res) => {
        throw new Error("Simulated unhandled internal error");
      });
      testApp.use(errorHandler);

      const res = await request(testApp).get(`/api/v1/rooms/${realSlug}`);
      expect(res.status).toBe(500);

      expect(logChunks.length).toBeGreaterThan(0);
      const rawOutput = logChunks.join("");

      expect(rawOutput).not.toContain(realSlug);

      const parsed = JSON.parse(logChunks[logChunks.length - 1]!);
      expect(parsed.path).toBe("/api/v1/rooms/:slug");
      expect(parsed.statusCode).toBe(500);

      expect(parsed.path).not.toContain(realSlug);
      expect(parsed).not.toHaveProperty("originalUrl");
      expect(parsed).not.toHaveProperty("url");
    });

    it("a CSRF-rejected POST to /api/v1/rooms/SECRETSLUG/join must not put SECRETSLUG in any log line", async () => {
      const logChunks: string[] = [];
      const captureStream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString());
          callback();
        },
      });

      const captureLogger = createLogger(captureStream);
      const testApp = express();
      testApp.use(createRequestLogger(captureLogger));
      testApp.use("/api", csrfProtection);
      testApp.use("/api/v1/rooms", roomsRouter);

      const res = await request(testApp)
        .post("/api/v1/rooms/SECRETSLUG/join")
        .send({ displayName: "CSRF Visitor" });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");

      expect(logChunks.length).toBeGreaterThan(0);
      const rawOutput = logChunks.join("");
      expect(rawOutput).not.toContain("SECRETSLUG");

      const parsed = JSON.parse(logChunks[logChunks.length - 1]!);
      expect(parsed.path).toBe("/api/v1/rooms/:slug/join");
      expect(parsed.path).not.toContain("SECRETSLUG");
    });

    it("POST to /API/V1/ROOMS/SECRETSLUG/join (upper-case) leaves SECRETSLUG out of the logs", async () => {
      const logChunks: string[] = [];
      const captureStream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString());
          callback();
        },
      });

      const captureLogger = createLogger(captureStream);
      const testApp = express();
      testApp.use(createRequestLogger(captureLogger));
      testApp.use("/api", csrfProtection);
      testApp.use("/api/v1/rooms", roomsRouter);

      await request(testApp)
        .post("/API/V1/ROOMS/SECRETSLUG/join")
        .send({ displayName: "CSRF Visitor" });

      expect(logChunks.length).toBeGreaterThan(0);
      const rawOutput = logChunks.join("");
      expect(rawOutput).not.toContain("SECRETSLUG");

      const parsed = JSON.parse(logChunks[logChunks.length - 1]!);
      expect(parsed.path).toBe("/api/v1/rooms/:slug/join");
      expect(parsed.path).not.toContain("SECRETSLUG");
    });

    it("anonymous GET /:slug returns 200 with the public DTO", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const createRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Public Room" });
      expect(createRes.status).toBe(201);
      const slug = createRes.body.room.slug;

      // Unauthenticated / anonymous visitor (no session, no guest cookie)
      const res = await request(app).get(`/api/v1/rooms/${slug}`);
      expect(res.status).toBe(200);
      expect(res.body.room).toBeDefined();
      expect(res.body.room.slug).toBe(slug);
      expect(res.body.room.title).toBe("Public Room");
      expect(res.body.room.status).toBe("open");
      // Public DTO must NOT leak currentMember or members list
      expect(res.body.currentMember).toBeUndefined();
      expect(res.body.members).toBeUndefined();
    });

    it("anonymous join returns 200 and sets the guest cookie, returning memberCount 2", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const createRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Joinable Room" });
      expect(createRes.status).toBe(201);
      expect(createRes.body.room.memberCount).toBe(1);
      const slug = createRes.body.room.slug;

      // Anonymous join without any existing credentials
      const joinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Anon Guest" });

      expect(joinRes.status).toBe(200);
      expect(joinRes.body.room).toBeDefined();
      expect(joinRes.body.room.memberCount).toBe(2);
      expect(joinRes.body.currentMember).toBeDefined();
      expect(joinRes.body.currentMember.displayName).toBe("Anon Guest");
      expect(joinRes.body.currentMember.role).toBe("editor");
      expect(joinRes.body.currentMember.isGuest).toBe(true);

      // Verify guest cookie is set in response headers
      const setCookieHeader = joinRes.headers["set-cookie"];
      expect(setCookieHeader).toBeDefined();
      const guestCookie = (
        Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader]
      ).find((c: string) => c.startsWith(`${GUEST_COOKIE_NAME}=`));
      expect(guestCookie).toBeDefined();
      expect(guestCookie).toContain("HttpOnly");
    });

    it("signed-in user joining a newly created room returns room.memberCount === 2", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({
        displayName: "HostUser",
      });
      const createRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "User Join Room" });
      expect(createRes.status).toBe(201);
      expect(createRes.body.room.memberCount).toBe(1);
      const slug = createRes.body.room.slug;

      const { agent: userAgent } = await getAuthenticatedAgent({
        displayName: "CollaboratorUser",
      });
      const joinRes = await userAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({});

      expect(joinRes.status).toBe(200);
      expect(joinRes.body.room).toBeDefined();
      expect(joinRes.body.room.memberCount).toBe(2);
      expect(joinRes.body.currentMember).toBeDefined();
      expect(joinRes.body.currentMember.displayName).toBe("CollaboratorUser");
      expect(joinRes.body.currentMember.role).toBe("editor");
    });

    it("join with a 40-character name returns 200 for a guest and a user", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({
        displayName: "OwnerUser",
      });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Max Length Test Room" });
      const slug = roomRes.body.room.slug;

      const name40Chars = "A".repeat(40);

      // Guest join with 40-character displayName
      const guestRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: name40Chars });

      expect(guestRes.status).toBe(200);
      expect(guestRes.body.currentMember.displayName).toBe(name40Chars);
      expect(guestRes.body.currentMember.displayName.length).toBe(40);
      expect(guestRes.body.currentMember.isGuest).toBe(true);

      // Authenticated user join with 40-character displayName
      const { agent: userAgent } = await getAuthenticatedAgent({
        displayName: "B".repeat(40),
      });
      const userRes = await userAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({});

      expect(userRes.status).toBe(200);
      expect(userRes.body.currentMember.displayName).toBe("B".repeat(40));
      expect(userRes.body.currentMember.displayName.length).toBe(40);
      expect(userRes.body.currentMember.isGuest).toBe(false);
    });

    it('join with "😀".repeat(40) as a guest returns 200', async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent();
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Emoji Test Room" });
      const slug = roomRes.body.room.slug;

      const emojiName = "😀".repeat(40);
      const guestRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: emojiName });

      expect(guestRes.status).toBe(200);
      expect(guestRes.body.currentMember.displayName).toBe(emojiName);
      expect([...guestRes.body.currentMember.displayName].length).toBe(40);
      expect(guestRes.body.currentMember.isGuest).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // CSRF Defense-in-Depth on All Mutating Room Routes
  // -------------------------------------------------------------------------
  describe("CSRF Protection on Room Routes", () => {
    it("POST /api/v1/rooms rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.post("/api/v1/rooms").send({ title: "CSRF Test Room" });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("POST /api/v1/rooms/:slug/join rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const res = await request(app)
        .post("/api/v1/rooms/dummy-slug/join")
        .send({ displayName: "CSRF Visitor" });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("POST /api/v1/rooms/:slug/leave rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.post("/api/v1/rooms/dummy-slug/leave");
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("PATCH /api/v1/rooms/:slug/members/:id rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent
        .patch("/api/v1/rooms/dummy-slug/members/6ae25b55bd195c12272d8a2a")
        .send({ role: "viewer" });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("DELETE /api/v1/rooms/:slug/members/:id rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.delete(
        "/api/v1/rooms/dummy-slug/members/6ae25b55bd195c12272d8a2a"
      );
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("POST /api/v1/rooms/:slug/end rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.post("/api/v1/rooms/dummy-slug/end");
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });

    it("DELETE /api/v1/rooms/:slug rejects with 403 CSRF_REJECTED without X-Requested-With header", async () => {
      const { agent } = await getAuthenticatedAgent();
      const res = await agent.delete("/api/v1/rooms/dummy-slug");
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("CSRF_REJECTED");
    });
  });

  describe("PRD CH-1 & CH-2: GET /api/v1/rooms/:slug/messages", () => {
    it("accepts limit of 200, rejects 201, defaults to 50, and allows viewers", async () => {
      const { agent, user } = await getAuthenticatedAgent({ displayName: "Host Owner" });
      const createRes = await agent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .set("Idempotency-Key", crypto.randomUUID())
        .send({ title: "Chat Room Limit Test" });
      expect(createRes.status).toBe(201);
      const slug = createRes.body.room.slug;

      // Seed 5 messages
      for (let i = 1; i <= 5; i++) {
        await MessageModel.create({
          roomId: createRes.body.room.id,
          authorId: String(user.id),
          authorName: "Host Owner",
          text: `Message ${i}`,
          seq: i,
          clientMsgId: `client-msg-${i}`,
          kind: "user",
          ts: new Date(),
        });
      }
      await RoomModel.updateOne(
        { _id: createRes.body.room.id },
        { $set: { messageSeq: 5 } }
      );

      // Default limit (50)
      const defaultRes = await agent.get(`/api/v1/rooms/${slug}/messages`);
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body.messages.length).toBe(5);

      // Limit 200 is accepted
      const limit200Res = await agent.get(`/api/v1/rooms/${slug}/messages?limit=200`);
      expect(limit200Res.status).toBe(200);
      expect(limit200Res.body.messages.length).toBe(5);

      // Limit 201 is rejected with 400 VALIDATION_ERROR
      const limit201Res = await agent.get(`/api/v1/rooms/${slug}/messages?limit=201`);
      expect(limit201Res.status).toBe(400);
      expect(limit201Res.body.error.code).toBe("VALIDATION_ERROR");

      // Verify a viewer member is allowed to fetch messages
      const { agent: viewerAgent } = await getAuthenticatedAgent({
        displayName: "Viewer Bob",
      });
      const joinRes = await viewerAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Viewer Bob" });
      expect(joinRes.status).toBe(200);
      const viewerMemberId = joinRes.body.currentMember.id;

      // Host demotes viewer to "viewer"
      const patchRes = await agent
        .patch(`/api/v1/rooms/${slug}/members/${viewerMemberId}`)
        .set("X-Requested-With", "pairprep")
        .send({ role: "viewer" });
      expect(patchRes.status).toBe(200);

      // Viewer fetches messages successfully (5 initial user messages + join system message + role change system message)
      const viewerMsgRes = await viewerAgent.get(`/api/v1/rooms/${slug}/messages`);
      expect(viewerMsgRes.status).toBe(200);
      expect(viewerMsgRes.body.messages.length).toBe(7);
    });
  });

  // -------------------------------------------------------------------------
  // P0 ROOM MANAGEMENT & RE-ENTRY SECURITY
  // -------------------------------------------------------------------------
  describe("P0 Room Management & Re-entry Security", () => {
    it("voluntary leave: authenticated participant leaves successfully, decrements memberCount, and deletes membership", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Voluntary Leave Test" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      const { agent: memberAgent, user: memberUser } = await getAuthenticatedAgent({
        displayName: "Leaving User",
      });
      const joinRes = await memberAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Leaving User" });
      expect(joinRes.status).toBe(200);
      expect(joinRes.body.room.memberCount).toBe(2);

      // Verify member document exists
      const memberDocBefore = await roomMemberRepo.findMember(roomId, memberUser.id);
      expect(memberDocBefore).toBeTruthy();

      // Voluntary leave
      const leaveRes = await memberAgent
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep");
      expect(leaveRes.status).toBe(200);
      expect(leaveRes.body.status).toBe("ok");

      // Verify member document is deleted
      const memberDocAfter = await roomMemberRepo.findMember(roomId, memberUser.id);
      expect(memberDocAfter).toBeNull();

      // Verify memberCount is decremented to 1
      const updatedRoom = await roomRepo.findById(roomId);
      expect(updatedRoom?.memberCount).toBe(1);
    });

    it("voluntary leave: guest leaves successfully, decrements memberCount, and clears cookie", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Guest Leave Test" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      // Guest joins
      const guestJoinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Leaving Guest" });
      expect(guestJoinRes.status).toBe(200);
      const guestCookie =
        (guestJoinRes.headers["set-cookie"] as string[] | undefined)?.[0] || "";
      expect(guestCookie).toBeTruthy();

      const updatedRoomAfterJoin = await roomRepo.findById(roomId);
      expect(updatedRoomAfterJoin?.memberCount).toBe(2);

      // Guest leaves
      const guestLeaveRes = await request(app)
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep")
        .set("Cookie", guestCookie);
      expect(guestLeaveRes.status).toBe(200);
      expect(guestLeaveRes.body.status).toBe("ok");

      // Verify guest cookie is cleared (set-cookie has maxAge 0 or expires in past)
      const clearCookieHeader = guestLeaveRes.headers["set-cookie"];
      expect(clearCookieHeader).toBeDefined();

      // Verify memberCount decremented
      const updatedRoomAfterLeave = await roomRepo.findById(roomId);
      expect(updatedRoomAfterLeave?.memberCount).toBe(1);
    });

    it("voluntary leave: owner cannot leave (400 CANNOT_LEAVE_AS_OWNER)", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Owner Leave Guard Room" });
      const slug = roomRes.body.room.slug;

      const leaveRes = await ownerAgent
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep");
      expect(leaveRes.status).toBe(400);
      expect(leaveRes.body.error.code).toBe("CANNOT_LEAVE_AS_OWNER");
    });

    it("voluntary leave: non-member cannot leave (403 FORBIDDEN)", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Non-Member Leave Room" });
      const slug = roomRes.body.room.slug;

      const { agent: nonMemberAgent } = await getAuthenticatedAgent({
        displayName: "Stranger",
      });
      const leaveRes = await nonMemberAgent
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep");
      expect(leaveRes.status).toBe(403);
    });

    it("voluntary leave: excludes departing member from outstanding message receipts", async () => {
      const { agent: ownerAgent, user: ownerUser } = await getAuthenticatedAgent({
        displayName: "Owner",
      });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Receipt Exclusion on Leave" });
      const slug = roomRes.body.room.slug;
      const roomId = roomRes.body.room.id;

      const { agent: memberAgent, user: memberUser } = await getAuthenticatedAgent({
        displayName: "Departing Reader",
      });
      await memberAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Departing Reader" });

      // Owner creates a chat message with recipientIds = [memberUser.id]
      const seq = await roomRepo.allocateMessageSeq(roomId);
      const msg = await messageRepo.createMessage({
        roomId,
        seq,
        authorId: ownerUser.id,
        authorName: "Owner",
        text: "Are you there?",
        kind: "user",
        recipientIds: [memberUser.id],
      });
      expect(msg.recipientIds).toContain(memberUser.id);

      // Member voluntarily leaves
      const leaveRes = await memberAgent
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep");
      expect(leaveRes.status).toBe(200);

      // Verify that message excludes memberUser.id
      const updatedMsg = await MessageModel.findById(msg._id);
      expect(updatedMsg?.excludedRecipientIds).toContain(memberUser.id);
    });

    it("re-entry prevention: kicked authenticated member is rejected on POST /join with 403 MEMBER_BANNED", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Banned User Room" });
      const slug = roomRes.body.room.slug;

      const { agent: badUserAgent } = await getAuthenticatedAgent({
        displayName: "Bad User",
      });
      const joinRes = await badUserAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Bad User" });
      expect(joinRes.status).toBe(200);
      const memberDocId = joinRes.body.currentMember.id;

      // Owner kicks bad user
      const kickRes = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${memberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(kickRes.status).toBe(200);

      // Bad user attempts to rejoin with same authenticated account
      const rejoinRes = await badUserAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Bad User Returns" });
      expect(rejoinRes.status).toBe(403);
      expect(rejoinRes.body.error.code).toBe("MEMBER_BANNED");
    });

    it("re-entry prevention: kicked guest is rejected on POST /join with 403 MEMBER_BANNED", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Banned Guest Room" });
      const slug = roomRes.body.room.slug;

      // Guest joins
      const guestJoin = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Disruptive Guest" });
      expect(guestJoin.status).toBe(200);
      const guestCookie = (guestJoin.headers["set-cookie"] as unknown as string[])[0];
      const guestMemberDocId = guestJoin.body.currentMember.id;

      // Owner kicks guest
      const kickRes = await ownerAgent
        .delete(`/api/v1/rooms/${slug}/members/${guestMemberDocId}`)
        .set("X-Requested-With", "pairprep");
      expect(kickRes.status).toBe(200);

      // Kicked guest attempts to rejoin using their guest cookie
      const rejoinRes = await request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .set("Cookie", guestCookie!)
        .send({ displayName: "Disruptive Guest Returns" });
      expect(rejoinRes.status).toBe(403);
      expect(rejoinRes.body.error.code).toBe("MEMBER_BANNED");
    });

    it("re-entry prevention: voluntary leaver is NOT banned and can rejoin", async () => {
      const { agent: ownerAgent } = await getAuthenticatedAgent({ displayName: "Owner" });
      const roomRes = await ownerAgent
        .post("/api/v1/rooms")
        .set("X-Requested-With", "pairprep")
        .send({ title: "Friendly Leaver Room" });
      const slug = roomRes.body.room.slug;

      const { agent: friendlyAgent } = await getAuthenticatedAgent({
        displayName: "Friendly User",
      });
      const join1 = await friendlyAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Friendly User" });
      expect(join1.status).toBe(200);

      // Friendly user voluntarily leaves
      const leaveRes = await friendlyAgent
        .post(`/api/v1/rooms/${slug}/leave`)
        .set("X-Requested-With", "pairprep");
      expect(leaveRes.status).toBe(200);

      // Friendly user rejoins later
      const rejoinRes = await friendlyAgent
        .post(`/api/v1/rooms/${slug}/join`)
        .set("X-Requested-With", "pairprep")
        .send({ displayName: "Friendly User Rejoining" });
      expect(rejoinRes.status).toBe(200);
      expect(rejoinRes.body.currentMember).toBeDefined();
    });
  });
});
