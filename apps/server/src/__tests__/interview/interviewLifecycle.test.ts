import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import * as Y from "yjs";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { EventModel } from "../../models/events.js";
import { MessageModel } from "../../models/messages.js";
import { DocSnapshotModel } from "../../models/doc_snapshots.js";
import { ProblemModel } from "../../models/problems.js";
import { GuestModel } from "../../models/guests.js";
import { IdempotencyKeyModel } from "../../models/idempotency_keys.js";
import { DurableOperationModel } from "../../models/durable_operations.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { docSnapshotRepo } from "../../repos/docSnapshotRepo.js";
import { roomsRouter } from "../../routes/rooms.js";
import { interviewsRouter } from "../../routes/interviews.js";
import { createRunsRouter } from "../../routes/runs.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import { setSocketServer } from "../../events/socketServer.js";
import { syncRegistry } from "../../sync/syncRegistry.js";
import { extractCanonicalDocText, loadDocument } from "../../sync/persistence.js";
import {
  endRoomAtomically,
  interviewTimerService,
} from "../../services/interviewTimerService.js";
import { RunQueue } from "../../services/runQueue.js";
import { RunStore } from "../../services/runStore.js";
import { createRunRateLimiters } from "../../middleware/runRateLimiter.js";

const MONGO_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/pairprep_t20_interview_test";

function makeTestApp() {
  const app = express();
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
  const queue = new RunQueue(null, new RunStore(), () => undefined, {
    maxActive: 1,
    maxWaiting: 5,
    queueTimeoutMs: 2_000,
  });
  app.use("/api/v1/rooms", roomsRouter);
  app.use("/api/v1/rooms", interviewsRouter);
  app.use(
    "/api/v1",
    createRunsRouter({
      runQueue: queue,
      isRunnerEnabled: () => false,
      rateLimiters: createRunRateLimiters({
        userLimit: 20,
        ipLimit: 40,
        roomLimit: 40,
        windowMs: 60_000,
      }),
    })
  );
  app.use(errorHandler);
  return app;
}

describe("T20 Interview Mode Lifecycle, Timer, Locking & INT-1 Isolation", () => {
  let app: express.Express;
  let emittedEvents: Array<{ room: string; event: string; payload: unknown }> = [];
  let problemDocId: string;

  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
    await Promise.all([
      RoomModel.init(),
      RoomMemberModel.init(),
      ProblemModel.init(),
      DocSnapshotModel.init(),
      IdempotencyKeyModel.init(),
      DurableOperationModel.init(),
    ]);
    app = makeTestApp();
  });

  afterAll(async () => {
    interviewTimerService.stop();
    setSocketServer(undefined);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    interviewTimerService.stop();
    syncRegistry.resetAll();
    emittedEvents = [];
    setSocketServer({
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => {
          emittedEvents.push({ room, event, payload });
          return true;
        },
      }),
    } as never);

    await Promise.all([
      RoomModel.deleteMany({}),
      RoomMemberModel.deleteMany({}),
      EventModel.deleteMany({}),
      MessageModel.deleteMany({}),
      DocSnapshotModel.deleteMany({}),
      ProblemModel.deleteMany({}),
      GuestModel.deleteMany({}),
      IdempotencyKeyModel.deleteMany({}),
      DurableOperationModel.deleteMany({}),
    ]);

    const problem = await ProblemModel.create({
      slug: "t20-sample-problem",
      title: "T20 Sample Problem",
      statementMd: "Solve it.",
      constraintsMd: "n <= 10",
      difficulty: "easy",
      topics: ["arrays"],
      samples: [{ input: "1", expected: "1" }],
      starterCode: {
        python: "def solve():\n    pass\n",
        cpp: "int main() { return 0; }\n",
        javascript: "function solve() {}\n",
      },
      source: "pairprep-original-mit",
      license: "MIT",
      ownerId: null,
      visibility: "bank",
      testCount: 2,
      hiddenTestCount: 1,
    });
    problemDocId = String(problem._id);
  });

  afterEach(() => {
    interviewTimerService.stop();
    syncRegistry.resetAll();
  });

  it("creates interview room with canonical problemId, atomic seq:0 starterCode, and strict INT-1 max-2 cap", async () => {
    const createRes = await request(app)
      .post("/api/v1/rooms")
      .set("x-test-user", "interviewer-1")
      .send({
        title: "Mock Arrays",
        type: "interview",
        language: "python",
        timeLimitSec: 3600,
        problemId: "t20-sample-problem", // slug passed; canonical _id must be persisted
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.room.type).toBe("interview");
    expect(createRes.body.room.problemId).toBe(problemDocId);
    expect(createRes.body.currentMember.role).toBe("interviewer");
    expect(createRes.body.serverNow).toBeTruthy();
    expect(createRes.body.interview).toMatchObject({
      timerState: "idle",
      timeLimitSec: 3600,
      candidateReady: false,
      candidateCanEdit: true,
      autocompleteEnabled: true,
    });

    const slug = createRes.body.room.slug as string;
    const roomId = createRes.body.room.id as string;

    // Non-member GET /:slug MUST NOT expose interview sub-object
    const pubGet = await request(app).get(`/api/v1/rooms/${slug}`);
    expect(pubGet.status).toBe(200);
    expect(pubGet.body.interview).toBeUndefined();

    // Atomic seq:0 snapshot loaded cleanly by two simultaneous Y.Docs -> single starterCode copy
    const snap = await docSnapshotRepo.getLatestSnapshot(roomId);
    expect(snap?.seq).toBe(0);
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    try {
      await Promise.all([loadDocument(roomId, doc1), loadDocument(roomId, doc2)]);
      expect(extractCanonicalDocText(doc1)).toBe("def solve():\n    pass\n");
      expect(extractCanonicalDocText(doc2)).toBe("def solve():\n    pass\n");
    } finally {
      doc1.destroy();
      doc2.destroy();
    }

    // Two concurrent joiners race for the single candidate slot -> 1 succeeds, 1 gets 409 INTERVIEW_ROOM_FULL
    const [j1, j2] = await Promise.all([
      request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("x-test-user", "candidate-a")
        .send({ displayName: "Candidate A" }),
      request(app)
        .post(`/api/v1/rooms/${slug}/join`)
        .set("x-test-user", "candidate-b")
        .send({ displayName: "Candidate B" }),
    ]);

    const statuses = [j1.status, j2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const winner = j1.status === 200 ? j1 : j2;
    const loser = j1.status === 409 ? j1 : j2;
    expect(winner.body.currentMember.role).toBe("candidate");
    expect(loser.body.error.code).toBe("INTERVIEW_ROOM_FULL");

    expect(await RoomMemberModel.countDocuments({ roomId })).toBe(2);
  });

  it("enforces lobby Ready check, active candidate check, idempotency, pause/resume/extend, and lock toggling", async () => {
    const createRes = await request(app)
      .post("/api/v1/rooms")
      .set("x-test-user", "int-1")
      .send({ title: "Live Lifecycle", type: "interview", timeLimitSec: 2700 });
    const slug = createRes.body.room.slug as string;
    const roomId = createRes.body.room.id as string;

    // Cannot start with no candidate
    const startNoCand = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/start`)
      .set("x-test-user", "int-1")
      .send({});
    expect(startNoCand.status).toBe(409);
    expect(startNoCand.body.error.code).toBe("CANDIDATE_NOT_READY");

    // Candidate joins
    const joinRes = await request(app)
      .post(`/api/v1/rooms/${slug}/join`)
      .set("x-test-user", "cand-1")
      .send({ displayName: "Cand One" });
    expect(joinRes.status).toBe(200);
    const candMemberDocId = joinRes.body.currentMember.id as string;

    // Role changes forbidden in interview rooms
    const rolePatch = await request(app)
      .patch(`/api/v1/rooms/${slug}/members/${candMemberDocId}`)
      .set("x-test-user", "int-1")
      .send({ role: "viewer" });
    expect(rolePatch.status).toBe(400);
    expect(rolePatch.body.error.code).toBe("CANNOT_CHANGE_INTERVIEW_ROLE");

    // Candidate /run blocked in open lobby (409 ROOM_NOT_LIVE)
    const candRunLobby = await request(app)
      .post(`/api/v1/rooms/${slug}/run`)
      .set("x-test-user", "cand-1")
      .send({ language: "python", source: "print(1)" });
    expect(candRunLobby.status).toBe(409);
    expect(candRunLobby.body.error.code).toBe("ROOM_NOT_LIVE");

    // Interviewer /run reaches service check (503 SANDBOX_UNAVAILABLE, NOT 403!)
    const intRunLobby = await request(app)
      .post(`/api/v1/rooms/${slug}/run`)
      .set("x-test-user", "int-1")
      .send({ language: "python", source: "print(1)" });
    expect(intRunLobby.status).toBe(503);

    // Candidate tries interviewer-only endpoints -> 403
    expect(
      (
        await request(app)
          .post(`/api/v1/rooms/${slug}/interview/start`)
          .set("x-test-user", "cand-1")
          .send({})
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/rooms/${slug}/interview/settings`)
          .set("x-test-user", "cand-1")
          .send({ candidateCanEdit: false })
      ).status
    ).toBe(403);

    // Reject empty {} and unknown candidateReady on settings patch
    expect(
      (
        await request(app)
          .patch(`/api/v1/rooms/${slug}/interview/settings`)
          .set("x-test-user", "int-1")
          .send({})
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`/api/v1/rooms/${slug}/interview/settings`)
          .set("x-test-user", "int-1")
          .send({ candidateReady: true })
      ).status
    ).toBe(400);

    // Candidate marks Ready
    const readyRes = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/ready`)
      .set("x-test-user", "cand-1")
      .set("Idempotency-Key", crypto.randomUUID())
      .send({ ready: true });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.interview.candidateReady).toBe(true);

    // Candidate leaves while open -> resets candidateReady=false
    const leaveRes = await request(app)
      .post(`/api/v1/rooms/${slug}/leave`)
      .set("x-test-user", "cand-1");
    expect(leaveRes.status).toBe(200);
    const afterLeave = await RoomModel.findById(roomId).lean();
    expect(afterLeave?.settings?.candidateReady).toBe(false);

    // Rejoin + Ready again
    await request(app)
      .post(`/api/v1/rooms/${slug}/join`)
      .set("x-test-user", "cand-1")
      .send({ displayName: "Cand One" });
    await request(app)
      .post(`/api/v1/rooms/${slug}/interview/ready`)
      .set("x-test-user", "cand-1")
      .send({ ready: true });

    // Start interview with Idempotency-Key (replay returns same 200 without conflict)
    const startKey = crypto.randomUUID();
    const s1 = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/start`)
      .set("x-test-user", "int-1")
      .set("Idempotency-Key", startKey)
      .send({});
    const s2 = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/start`)
      .set("x-test-user", "int-1")
      .set("Idempotency-Key", startKey)
      .send({});
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s1.body.interview.timerState).toBe("running");
    expect(interviewTimerService.hasTrackedRoom(roomId)).toBe(true);

    // Register a mock connected candidate Hocuspocus socket to prove in-place readOnly toggle
    const mockCandConn = { readOnly: false };
    syncRegistry.reserveSlot(roomId, "sock-cand-1");
    syncRegistry.assignMemberToReservation("sock-cand-1", "cand-1", roomId);
    syncRegistry.promoteReservation(
      "sock-cand-1",
      roomId,
      "cand-1",
      { id: "cand-1", type: "user", displayName: "Cand One" },
      mockCandConn,
      "candidate"
    );
    expect(mockCandConn.readOnly).toBe(false);

    // Toggle candidateCanEdit=false & autocompleteEnabled=false -> immediate readOnly=true in place!
    const lockRes = await request(app)
      .patch(`/api/v1/rooms/${slug}/interview/settings`)
      .set("x-test-user", "int-1")
      .send({ candidateCanEdit: false, autocompleteEnabled: false });
    expect(lockRes.status).toBe(200);
    expect(mockCandConn.readOnly).toBe(true);

    // Candidate /run still allowed while live && candidateCanEdit=false (reaches 503 sandbox check, NOT 403!)
    const candRunLocked = await request(app)
      .post(`/api/v1/rooms/${slug}/run`)
      .set("x-test-user", "cand-1")
      .send({ language: "python", source: "print(1)" });
    expect(candRunLocked.status).toBe(503);

    // Unlock candidateCanEdit=true -> immediate readOnly=false in place!
    const unlockRes = await request(app)
      .patch(`/api/v1/rooms/${slug}/interview/settings`)
      .set("x-test-user", "int-1")
      .send({ candidateCanEdit: true });
    expect(unlockRes.status).toBe(200);
    expect(mockCandConn.readOnly).toBe(false);

    // Pause, Extend, Resume
    const pauseRes = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/timer`)
      .set("x-test-user", "int-1")
      .send({ action: "pause" });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.interview.timerState).toBe("paused");
    expect(interviewTimerService.hasTrackedRoom(roomId)).toBe(false);

    const extRes = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/timer`)
      .set("x-test-user", "int-1")
      .send({ action: "extend", extendSec: 300 });
    expect(extRes.status).toBe(200);
    expect(extRes.body.interview.timeLimitSec).toBe(3000);

    const resumeRes = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/timer`)
      .set("x-test-user", "int-1")
      .send({ action: "resume" });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.interview.timerState).toBe("running");

    // End session (interviewer) + concurrent second end -> single session:end emission, socket locked read-only
    const [e1, e2] = await Promise.all([
      request(app).post(`/api/v1/rooms/${slug}/end`).set("x-test-user", "int-1"),
      request(app).post(`/api/v1/rooms/${slug}/end`).set("x-test-user", "int-1"),
    ]);
    expect(e1.status).toBe(200);
    expect(e2.status).toBe(200);
    expect(mockCandConn.readOnly).toBe(true);
    expect(interviewTimerService.hasTrackedRoom(roomId)).toBe(false);

    const sessionEndEvents = emittedEvents.filter((e) => e.event === "session:end");
    expect(sessionEndEvents).toHaveLength(1);

    // Candidate tries /run after End -> 409 ROOM_CLOSED
    const candRunEnded = await request(app)
      .post(`/api/v1/rooms/${slug}/run`)
      .set("x-test-user", "cand-1")
      .send({ language: "python", source: "print(1)" });
    expect(candRunEnded.status).toBe(409);

    // Delete interview room allowed for interviewer creator
    const delRes = await request(app)
      .delete(`/api/v1/rooms/${slug}`)
      .set("x-test-user", "int-1");
    expect(delRes.status).toBe(204);
    expect(await RoomModel.findById(roomId)).toBeNull();
  });

  it("recovers live timers on boot, auto-ends expired rooms atomically, and rejects pause/extend past expiry", async () => {
    const expiredRoom = await roomRepo.createRoom({
      title: "Expired On Boot",
      ownerId: "int-boot",
      type: "interview",
      timeLimitSec: 900,
      timerState: "idle",
      timerRemainingMs: 900_000,
    });
    await roomMemberRepo.addMember({
      roomId: expiredRoom.id,
      memberId: "int-boot",
      displayName: "Host",
      role: "interviewer",
    });
    await RoomModel.updateOne(
      { _id: expiredRoom.id },
      {
        $set: {
          status: "live",
          startedAt: new Date(Date.now() - 1_000_000),
          timerState: "running",
          timerEndsAt: new Date(Date.now() - 5_000),
        },
      }
    );

    const futureRoom = await roomRepo.createRoom({
      title: "Future On Boot",
      ownerId: "int-boot",
      type: "interview",
      timeLimitSec: 900,
      timerState: "idle",
      timerRemainingMs: 900_000,
    });
    await roomMemberRepo.addMember({
      roomId: futureRoom.id,
      memberId: "int-boot",
      displayName: "Host",
      role: "interviewer",
    });
    await RoomModel.updateOne(
      { _id: futureRoom.id },
      {
        $set: {
          status: "live",
          startedAt: new Date(),
          timerState: "running",
          timerEndsAt: new Date(Date.now() + 60_000),
        },
      }
    );

    await interviewTimerService.start();

    const reloadedExpired = await RoomModel.findById(expiredRoom.id).lean();
    expect(reloadedExpired?.status).toBe("ended");
    expect(reloadedExpired?.timerState).toBe("expired");
    expect(interviewTimerService.hasTrackedRoom(futureRoom.id)).toBe(true);

    // Calling pause on an already past-due timer returns 409 TIMER_EXPIRED and auto-ends
    await RoomModel.updateOne(
      { _id: futureRoom.id },
      { $set: { timerEndsAt: new Date(Date.now() - 1_000) } }
    );
    const pauseExpired = await request(app)
      .post(`/api/v1/rooms/${futureRoom.slug}/interview/timer`)
      .set("x-test-user", "int-boot")
      .send({ action: "pause" });
    expect(pauseExpired.status).toBe(409);
    expect(pauseExpired.body.error.code).toBe("TIMER_EXPIRED");
    expect(interviewTimerService.hasTrackedRoom(futureRoom.id)).toBe(false);

    // Concurrent manual end vs timer_expired end -> idempotent, zero duplicate messages
    const raceRoom = await roomRepo.createRoom({
      title: "Race Room",
      ownerId: "int-boot",
      type: "interview",
      timeLimitSec: 900,
      timerState: "running",
    });
    await roomMemberRepo.addMember({
      roomId: raceRoom.id,
      memberId: "int-boot",
      displayName: "Host",
      role: "interviewer",
    });
    const [r1, r2] = await Promise.all([
      endRoomAtomically(raceRoom.id, "manual"),
      endRoomAtomically(raceRoom.id, "timer_expired"),
    ]);
    expect([r1.didEndNow, r2.didEndNow].filter(Boolean)).toHaveLength(1);
    const endMsgs = await MessageModel.find({
      roomId: raceRoom.id,
      kind: "system",
    }).lean();
    expect(endMsgs).toHaveLength(1);

    // deleteRoom cleans up activeTimers map
    interviewTimerService.trackLiveRoom("507f1f77bcf86cd799439011", Date.now() + 60_000);
    await roomRepo.deleteRoom("507f1f77bcf86cd799439011");
    expect(interviewTimerService.hasTrackedRoom("507f1f77bcf86cd799439011")).toBe(false);
  });

  it("preserves exact practice room ended system message copy", async () => {
    const practice = await roomRepo.createRoom({
      title: "Practice Copy Check",
      ownerId: "owner-1",
      type: "practice",
    });
    await roomMemberRepo.addMember({
      roomId: practice.id,
      memberId: "owner-1",
      displayName: "Owner",
      role: "owner",
    });
    const endRes = await request(app)
      .post(`/api/v1/rooms/${practice.slug}/end`)
      .set("x-test-user", "owner-1");
    expect(endRes.status).toBe(200);
    const msg = await MessageModel.findOne({
      roomId: practice.id,
      kind: "system",
    }).lean();
    expect(msg?.text).toBe("The room session was ended by the owner");
  });

  it("allows interviewer to kick candidate in open lobby, freeing slot and resetting candidateReady", async () => {
    const createRes = await request(app)
      .post("/api/v1/rooms")
      .set("x-test-user", "int-kick")
      .send({ title: "Kick Test", type: "interview", timeLimitSec: 1800 });
    const slug = createRes.body.room.slug as string;
    const roomId = createRes.body.room.id as string;

    const joinRes = await request(app)
      .post(`/api/v1/rooms/${slug}/join`)
      .set("x-test-user", "cand-kick")
      .send({ displayName: "Cand Kick" });
    expect(joinRes.status).toBe(200);
    const candMemberDocId = joinRes.body.currentMember.id as string;

    const readyRes = await request(app)
      .post(`/api/v1/rooms/${slug}/interview/ready`)
      .set("x-test-user", "cand-kick")
      .send({ ready: true });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.interview.candidateReady).toBe(true);

    emittedEvents = [];
    const kickRes = await request(app)
      .delete(`/api/v1/rooms/${slug}/members/${candMemberDocId}?action=kick`)
      .set("x-test-user", "int-kick");
    expect(kickRes.status).toBe(200);
    expect(kickRes.body).toMatchObject({ status: "ok", action: "kick" });

    const reloaded = await RoomModel.findById(roomId).lean();
    expect(reloaded?.settings?.candidateReady).toBe(false);
    expect(await RoomMemberModel.countDocuments({ roomId })).toBe(1);

    const stateEvent = emittedEvents.find((e) => e.event === "interview:state");
    expect(stateEvent).toBeDefined();
    expect(
      (stateEvent?.payload as { interview?: { candidateReady?: boolean } })?.interview
        ?.candidateReady
    ).toBe(false);

    // Slot is free for a replacement candidate
    const replacement = await request(app)
      .post(`/api/v1/rooms/${slug}/join`)
      .set("x-test-user", "cand-replacement")
      .send({ displayName: "Replacement" });
    expect(replacement.status).toBe(200);
    expect(replacement.body.currentMember.role).toBe("candidate");
  });

  it("resets candidateReady in open interview Room A when guest switches to Room B", async () => {
    const appWithGuestCookie = express();
    appWithGuestCookie.use(express.json({ limit: "256kb" }));
    appWithGuestCookie.use((req, _res, next) => {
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
    appWithGuestCookie.use(async (req, _res, next) => {
      const guestId = req.header("x-test-guest-id");
      const guestRoomId = req.header("x-test-guest-room-id");
      if (guestId && guestRoomId) {
        const guestDoc = await GuestModel.findById(guestId).exec();
        if (guestDoc) {
          req.principal = {
            type: "guest",
            id: guestDoc.id,
            displayName: guestDoc.displayName,
            roomId: guestRoomId,
            guest: guestDoc,
          };
        }
      }
      next();
    });
    appWithGuestCookie.use("/api/v1/rooms", roomsRouter);
    appWithGuestCookie.use("/api/v1/rooms", interviewsRouter);
    appWithGuestCookie.use(errorHandler);

    const roomA = await request(appWithGuestCookie)
      .post("/api/v1/rooms")
      .set("x-test-user", "host-a")
      .send({ title: "Room A", type: "interview", timeLimitSec: 1800 });
    const roomB = await request(appWithGuestCookie)
      .post("/api/v1/rooms")
      .set("x-test-user", "host-b")
      .send({ title: "Room B", type: "interview", timeLimitSec: 1800 });

    const joinA = await request(appWithGuestCookie)
      .post(`/api/v1/rooms/${roomA.body.room.slug}/join`)
      .send({ displayName: "Guest Mover" });
    expect(joinA.status).toBe(200);
    const guestId = joinA.body.currentMember.memberId as string;
    const roomAId = roomA.body.room.id as string;

    const readyA = await request(appWithGuestCookie)
      .post(`/api/v1/rooms/${roomA.body.room.slug}/interview/ready`)
      .set("x-test-guest-id", guestId)
      .set("x-test-guest-room-id", roomAId)
      .send({ ready: true });
    expect(readyA.status).toBe(200);
    expect(readyA.body.interview.candidateReady).toBe(true);

    emittedEvents = [];
    const joinB = await request(appWithGuestCookie)
      .post(`/api/v1/rooms/${roomB.body.room.slug}/join`)
      .set("x-test-guest-id", guestId)
      .set("x-test-guest-room-id", roomAId)
      .send({ displayName: "Guest Mover" });
    expect(joinB.status).toBe(200);

    const roomAAfter = await RoomModel.findById(roomAId).lean();
    expect(roomAAfter?.settings?.candidateReady).toBe(false);
    expect(await RoomMemberModel.countDocuments({ roomId: roomAId })).toBe(1);
    const resetEmit = emittedEvents.find(
      (e) => e.room === `room:${roomAId}` && e.event === "interview:state"
    );
    expect(resetEmit).toBeDefined();
    expect(
      (resetEmit?.payload as { interview?: { candidateReady?: boolean } })?.interview
        ?.candidateReady
    ).toBe(false);
  });

  it("tick() auto-expires tracked live rooms and untracks archived rooms cleanly", async () => {
    const dueRoom = await roomRepo.createRoom({
      title: "Tick Due",
      ownerId: "int-tick",
      type: "interview",
      timeLimitSec: 900,
      timerState: "idle",
      timerRemainingMs: 900_000,
    });
    await roomMemberRepo.addMember({
      roomId: dueRoom.id,
      memberId: "int-tick",
      displayName: "Host",
      role: "interviewer",
    });
    await RoomModel.updateOne(
      { _id: dueRoom.id },
      {
        $set: {
          status: "live",
          startedAt: new Date(Date.now() - 10_000),
          timerState: "running",
          timerEndsAt: new Date(Date.now() + 1_000),
        },
      }
    );

    const archivedRoom = await roomRepo.createRoom({
      title: "Tick Archived",
      ownerId: "int-tick",
      type: "interview",
      timeLimitSec: 900,
      timerState: "running",
    });
    await RoomModel.updateOne({ _id: archivedRoom.id }, { $set: { status: "archived" } });

    const nowMs = Date.now();
    interviewTimerService.trackLiveRoom(dueRoom.id, nowMs - 100);
    interviewTimerService.trackLiveRoom(archivedRoom.id, nowMs - 100);

    await interviewTimerService.tick(nowMs);

    const reloadedDue = await RoomModel.findById(dueRoom.id).lean();
    expect(reloadedDue?.status).toBe("ended");
    expect(reloadedDue?.timerState).toBe("expired");
    expect(interviewTimerService.hasTrackedRoom(dueRoom.id)).toBe(false);
    expect(interviewTimerService.hasTrackedRoom(archivedRoom.id)).toBe(false);
  });

  it("enforces extend max limit, expired extend rejection, concurrent idempotency replay/reuse, and guest-join rollback", async () => {
    const createRes = await request(app)
      .post("/api/v1/rooms")
      .set("x-test-user", "int-edge")
      .send({ title: "Edge Cases", type: "interview", timeLimitSec: 10800 });
    const slug = createRes.body.room.slug as string;
    const roomId = createRes.body.room.id as string;

    // Concurrent guest joins race for the single candidate slot -> loser's GuestModel doc is rolled back
    const [gj1, gj2] = await Promise.all([
      request(app).post(`/api/v1/rooms/${slug}/join`).send({ displayName: "Guest One" }),
      request(app).post(`/api/v1/rooms/${slug}/join`).send({ displayName: "Guest Two" }),
    ]);
    expect([gj1.status, gj2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const loserGuest = gj1.status === 409 ? gj1 : gj2;
    expect(loserGuest.body.error.code).toBe("INTERVIEW_ROOM_FULL");
    expect(await GuestModel.countDocuments({ roomId })).toBe(1);

    // Concurrent Promise.all Idempotency-Key replay on /interview/ready + 422 on payload mismatch
    const readyKey = crypto.randomUUID();
    const winnerGuestId = (
      gj1.status === 200
        ? gj1.body.currentMember.memberId
        : gj2.body.currentMember.memberId
    ) as string;
    // Update candidateReady using a user-backed room for simpler header auth on idempotency check
    const idempRoom = await request(app)
      .post("/api/v1/rooms")
      .set("x-test-user", "int-idemp")
      .send({ title: "Idemp Room", type: "interview", timeLimitSec: 10800 });
    const iSlug = idempRoom.body.room.slug as string;
    const iRoomId = idempRoom.body.room.id as string;
    await request(app)
      .post(`/api/v1/rooms/${iSlug}/join`)
      .set("x-test-user", "cand-idemp")
      .send({ displayName: "Cand Idemp" });
    expect(winnerGuestId).toBeTruthy();

    const [ir1, ir2] = await Promise.all([
      request(app)
        .post(`/api/v1/rooms/${iSlug}/interview/ready`)
        .set("x-test-user", "cand-idemp")
        .set("Idempotency-Key", readyKey)
        .send({ ready: true }),
      request(app)
        .post(`/api/v1/rooms/${iSlug}/interview/ready`)
        .set("x-test-user", "cand-idemp")
        .set("Idempotency-Key", readyKey)
        .send({ ready: true }),
    ]);
    expect([ir1.status, ir2.status].sort((a, b) => a - b)).toEqual([200, 200]);

    const reusedRes = await request(app)
      .post(`/api/v1/rooms/${iSlug}/interview/ready`)
      .set("x-test-user", "cand-idemp")
      .set("Idempotency-Key", readyKey)
      .send({ ready: false });
    expect(reusedRes.status).toBe(422);
    expect(reusedRes.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");

    // Start interview at 10800s (3h); extend by 3600s succeeds -> 14400s (4h); next extend returns 400 TIMER_MAX_LIMIT_EXCEEDED
    const startRes = await request(app)
      .post(`/api/v1/rooms/${iSlug}/interview/start`)
      .set("x-test-user", "int-idemp")
      .send({});
    expect(startRes.status).toBe(200);

    const extOk = await request(app)
      .post(`/api/v1/rooms/${iSlug}/interview/timer`)
      .set("x-test-user", "int-idemp")
      .send({ action: "extend", extendSec: 3600 });
    expect(extOk.status).toBe(200);
    expect(extOk.body.interview.timeLimitSec).toBe(14400);

    const extCap = await request(app)
      .post(`/api/v1/rooms/${iSlug}/interview/timer`)
      .set("x-test-user", "int-idemp")
      .send({ action: "extend", extendSec: 60 });
    expect(extCap.status).toBe(400);
    expect(extCap.body.error.code).toBe("TIMER_MAX_LIMIT_EXCEEDED");

    // Extend past expiry returns 409 TIMER_EXPIRED and auto-ends
    await RoomModel.updateOne(
      { _id: iRoomId },
      { $set: { timeLimitSec: 900, timerEndsAt: new Date(Date.now() - 1_000) } }
    );
    const extExpired = await request(app)
      .post(`/api/v1/rooms/${iSlug}/interview/timer`)
      .set("x-test-user", "int-idemp")
      .send({ action: "extend", extendSec: 300 });
    expect(extExpired.status).toBe(409);
    expect(extExpired.body.error.code).toBe("TIMER_EXPIRED");
    const endedDoc = await RoomModel.findById(iRoomId).lean();
    expect(endedDoc?.status).toBe("ended");
    expect(endedDoc?.timerState).toBe("expired");
  });
});
