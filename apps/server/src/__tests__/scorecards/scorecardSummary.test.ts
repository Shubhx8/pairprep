import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import * as Y from "yjs";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { SYSTEM_ACTOR_ID } from "@pairprep/shared/authorship";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { ScorecardModel } from "../../models/scorecards.js";
import { CandidateReflectionModel } from "../../models/candidate_reflections.js";
import { SubmissionModel } from "../../models/submissions.js";
import { DocUpdateModel } from "../../models/doc_updates.js";
import { DocSnapshotModel } from "../../models/doc_snapshots.js";
import { ClientMapModel } from "../../models/client_map.js";
import { IdempotencyKeyModel } from "../../models/idempotency_keys.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { docUpdateRepo } from "../../repos/docUpdateRepo.js";
import { clientMapRepo } from "../../repos/clientMapRepo.js";
import { submissionRepo } from "../../repos/submissionRepo.js";
import { resolveShareBaseOrigin, scorecardsRouter } from "../../routes/scorecards.js";
import { config } from "../../config.js";
import { roomsRouter, setAuthorshipShareTokenVerifier } from "../../routes/rooms.js";
import { replayRouter, setReplayShareTokenVerifier } from "../../routes/replay.js";
import {
  hashShareToken,
  verifySummaryShareToken,
} from "../../services/summaryShareService.js";
import { errorHandler } from "../../middleware/errorHandler.js";

const MONGO_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/pairprep_t25_scorecard_test";

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const uid = req.headers["x-test-user-id"];
    if (typeof uid === "string" && uid.trim()) {
      req.principal = {
        type: "user",
        id: uid.trim(),
        displayName: `User ${uid.trim().slice(-4)}`,
      } as Express.Request["principal"];
    }
    next();
  });
  setAuthorshipShareTokenVerifier(verifySummaryShareToken);
  setReplayShareTokenVerifier(verifySummaryShareToken);
  app.use("/api/v1/rooms", roomsRouter);
  app.use("/api/v1/rooms", replayRouter);
  app.use("/api/v1", scorecardsRouter);
  app.use(errorHandler);
  return app;
}

describe("T25 Scorecard, Summary, Share Links, CONC-3, INT-5 & SC-5", () => {
  const app = buildTestApp();
  const interviewerId = new mongoose.Types.ObjectId().toHexString();
  const candidateId = new mongoose.Types.ObjectId().toHexString();
  const outsiderId = new mongoose.Types.ObjectId().toHexString();

  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
  });

  afterAll(async () => {
    setAuthorshipShareTokenVerifier(null);
    setReplayShareTokenVerifier(null);
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      RoomModel.deleteMany({}),
      RoomMemberModel.deleteMany({}),
      ScorecardModel.deleteMany({}),
      CandidateReflectionModel.deleteMany({}),
      SubmissionModel.deleteMany({}),
      DocUpdateModel.deleteMany({}),
      DocSnapshotModel.deleteMany({}),
      ClientMapModel.deleteMany({}),
      IdempotencyKeyModel.deleteMany({}),
    ]);
  });

  async function seedInterviewRoom(status: "live" | "ended" = "live") {
    const room = await roomRepo.createRoom({
      title: "T25 Mock Interview",
      ownerId: interviewerId,
      type: "interview",
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: interviewerId,
      displayName: "Alice Interviewer",
      role: "interviewer",
      isGuest: false,
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: candidateId,
      displayName: "Bob Candidate",
      role: "candidate",
      isGuest: false,
    });
    if (status === "live") {
      await roomRepo.startInterview(room.id, new Date(Date.now() - 60_000), 1800);
    } else {
      await roomRepo.startInterview(room.id, new Date(Date.now() - 120_000), 1800);
      await RoomModel.updateOne(
        { _id: room.id },
        { $set: { status: "ended", endedAt: new Date() } }
      ).exec();
    }
    return (await roomRepo.findById(room.id))!;
  }

  it("enforces CONC-3 idempotency, expectedVersion 409 conflict, role guards & INTERVIEW_ONLY", async () => {
    const room = await seedInterviewRoom("live");
    const practiceRoom = await roomRepo.createRoom({
      title: "Practice Only",
      ownerId: interviewerId,
      type: "practice",
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: practiceRoom.id,
      memberId: interviewerId,
      displayName: "Alice",
      role: "owner",
      isGuest: false,
    });

    // Practice room allows summary (scorecard: null) but blocks writes with 400 INTERVIEW_ONLY
    const pSum = await request(app)
      .get(`/api/v1/rooms/${practiceRoom.slug}/summary`)
      .set("x-test-user-id", interviewerId)
      .expect(200);
    expect(pSum.body.scorecard).toBeNull();
    expect(pSum.body.myReflection).toBeUndefined();

    const pWrite = await request(app)
      .put(`/api/v1/rooms/${practiceRoom.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .send({ comments: "nope" })
      .expect(400);
    expect(pWrite.body.error.code).toBe("INTERVIEW_ONLY");

    // Candidate cannot write scorecard; interviewer cannot write reflection
    await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", candidateId)
      .send({ scores: { problemSolving: 5 } })
      .expect(403);
    await request(app)
      .put(`/api/v1/rooms/${room.slug}/reflection`)
      .set("x-test-user-id", interviewerId)
      .send({ notes: "intrude" })
      .expect(403);

    // CONC-3: idempotent replay never bumps version; reused key with changed payload -> 422
    const key = crypto.randomUUID();
    const first = await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .set("Idempotency-Key", key)
      .send({ scores: { problemSolving: 4 }, comments: "Good start", expectedVersion: 0 })
      .expect(200);
    expect(first.body.scorecard.version).toBe(1);

    const replay = await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .set("Idempotency-Key", key)
      .send({ scores: { problemSolving: 4 }, comments: "Good start", expectedVersion: 0 })
      .expect(200);
    expect(replay.body.scorecard.version).toBe(1);

    const mismatch = await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .set("Idempotency-Key", key)
      .send({ scores: { problemSolving: 2 }, comments: "Changed", expectedVersion: 0 })
      .expect(422);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");

    // Stale expectedVersion -> 409 SCORECARD_VERSION_CONFLICT with currentVersion
    const conflict = await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .send({ comments: "Stale write", expectedVersion: 0 })
      .expect(409);
    expect(conflict.body.error.code).toBe("SCORECARD_VERSION_CONFLICT");
    expect(conflict.body.currentVersion).toBe(1);

    // Candidate cannot peek scorecard while room is live (C-6)
    const liveCandSum = await request(app)
      .get(`/api/v1/rooms/${room.slug}/summary`)
      .set("x-test-user-id", candidateId)
      .expect(200);
    expect(liveCandSum.body.scorecard).toBeNull();
  });

  it("hashes share tokens, protects INT-5 & SC-5, aliases share authors, returns 404 on revoke/delete across all 4 endpoints", async () => {
    const room = await seedInterviewRoom("ended");
    const HIDDEN_CANARY = "T25_HIDDEN_TEST_CANARY_999";
    const REFLECTION_CANARY = "T25_PRIVATE_REFLECTION_CANARY_777";

    // Seed Starter + Candidate authored code
    const sysDoc = new Y.Doc();
    const candDoc = new Y.Doc();
    await clientMapRepo.registerClient(room.id, sysDoc.clientID, SYSTEM_ACTOR_ID);
    await clientMapRepo.registerClient(room.id, candDoc.clientID, candidateId);

    const capture = (doc: Y.Doc, fn: () => void) => {
      const ups: Uint8Array[] = [];
      const h = (u: Uint8Array) => ups.push(u);
      doc.on("update", h);
      fn();
      doc.off("update", h);
      const merged = Y.mergeUpdates(ups);
      Y.applyUpdate(sysDoc, merged);
      Y.applyUpdate(candDoc, merged);
      return Buffer.from(merged);
    };

    await docUpdateRepo.appendUpdate({
      roomId: room.id,
      seq: 1,
      authorId: "system",
      update: capture(sysDoc, () => {
        sysDoc.getText("code:freeform:python").insert(0, "def solve():\n");
      }),
      ts: new Date(Date.now() - 30_000),
    });
    await docUpdateRepo.appendUpdate({
      roomId: room.id,
      seq: 2,
      authorId: candidateId,
      update: capture(candDoc, () => {
        const y = candDoc.getText("code:freeform:python");
        y.insert(y.length, "    return 42\n");
      }),
      ts: new Date(Date.now() - 20_000),
    });

    // Seed submission with hidden canary
    const sub = await submissionRepo.createQueued({
      roomId: room.id,
      problemId: new mongoose.Types.ObjectId().toHexString(),
      userId: candidateId,
      submittedBy: { id: candidateId, displayName: "Bob Candidate", type: "user" },
      language: "python",
      codeHash: "abc123",
      totalTests: 2,
      queuePosition: 1,
    });
    await submissionRepo.markFinished(String(sub._id), {
      verdictSummary: "Wrong Answer",
      passedTests: 1,
      totalTests: 2,
      totalDurationMs: 120,
      perTest: [
        { index: 0, isHidden: false, verdict: "Accepted", timeMs: 50 },
        { index: 1, isHidden: true, verdict: "Wrong Answer", timeMs: 70 },
      ],
      sampleDetails: [{ index: 0, input: "1", expected: "1", actual: "1", stderr: "" }],
      hiddenDetails: [
        {
          index: 1,
          input: HIDDEN_CANARY,
          expected: `${HIDDEN_CANARY}_EXP`,
          actual: `${HIDDEN_CANARY}_ACT`,
          stderr: `${HIDDEN_CANARY}_ERR`,
        },
      ],
      persistHiddenDetails: true,
      finishedAt: new Date(),
    });

    // Interviewer saves scorecard; candidate saves private reflection
    await request(app)
      .put(`/api/v1/rooms/${room.slug}/scorecard`)
      .set("x-test-user-id", interviewerId)
      .send({
        scores: { problemSolving: 4, codeQuality: 5 },
        comments: "Clear approach",
      })
      .expect(200);
    await request(app)
      .put(`/api/v1/rooms/${room.slug}/reflection`)
      .set("x-test-user-id", candidateId)
      .send({ notes: REFLECTION_CANARY })
      .expect(200);

    // Interviewer summary sees hidden details, NEVER sees reflection
    const intSum = await request(app)
      .get(`/api/v1/rooms/${room.slug}/summary`)
      .set("x-test-user-id", interviewerId)
      .expect(200);
    expect(intSum.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(intSum.body)).toContain(HIDDEN_CANARY);
    expect(JSON.stringify(intSum.body)).not.toContain(REFLECTION_CANARY);

    // Candidate ended summary sees scorecard + own reflection, NEVER sees hidden canary
    const candSum = await request(app)
      .get(`/api/v1/rooms/${room.slug}/summary`)
      .set("x-test-user-id", candidateId)
      .expect(200);
    expect(candSum.body.scorecard.scores.problemSolving).toBe(4);
    expect(JSON.stringify(candSum.body)).toContain(REFLECTION_CANARY);
    expect(JSON.stringify(candSum.body)).not.toContain(HIDDEN_CANARY);

    // Create share link -> DB stores SHA-256 hash only (never plaintext token)
    const shareRes = await request(app)
      .post(`/api/v1/rooms/${room.slug}/share`)
      .set("x-test-user-id", interviewerId)
      .expect(201);
    const shareToken = shareRes.body.shareToken as string;
    const stored = await ScorecardModel.findOne({ roomId: room.id }).lean().exec();
    expect(stored?.shareTokenHash).toBe(hashShareToken(shareToken));
    expect(JSON.stringify(stored)).not.toContain(shareToken);

    // Public share response: zero hidden canary, zero reflection, zero ObjectId author IDs
    const pubRes = await request(app).get(`/api/v1/share/${shareToken}`).expect(200);
    expect(pubRes.headers["cache-control"]).toBe("no-store");
    const pubText = JSON.stringify(pubRes.body);
    expect(pubText).not.toContain(HIDDEN_CANARY);
    expect(pubText).not.toContain(REFLECTION_CANARY);
    expect(pubText).not.toContain(interviewerId);
    expect(pubText).not.toContain(candidateId);
    expect(pubRes.body.room.slug).toBe(room.slug);
    expect(pubRes.body.room.filename).toBe("main.py");
    expect(pubRes.body.breakdown.entries[0].actorId).toMatch(/^author-\d+$/);

    // ?share= grants read-only access to replay & authorship while active with ZERO raw ObjectId leaks
    const replayShareRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?share=${shareToken}`)
      .expect(200);
    const replayShareText = JSON.stringify(replayShareRes.body);
    expect(replayShareText).not.toContain(interviewerId);
    expect(replayShareText).not.toContain(candidateId);
    for (const a of replayShareRes.body.authors as Array<{ actorId: string }>) {
      expect(a.actorId).toMatch(/^author-\d+$/);
    }
    for (const v of Object.values(replayShareRes.body.clientMap) as string[]) {
      expect(v).toMatch(
        /^(author-\d+|__system__|system:problem_change|__unknown__|unknown)$/
      );
    }

    const authShareRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/authorship?share=${shareToken}`)
      .expect(200);
    const authShareText = JSON.stringify(authShareRes.body);
    expect(authShareText).not.toContain(interviewerId);
    expect(authShareText).not.toContain(candidateId);
    for (const a of authShareRes.body.authors as Array<{ actorId: string }>) {
      expect(a.actorId).toMatch(/^author-\d+$/);
    }
    for (const v of Object.values(authShareRes.body.clientMap) as string[]) {
      expect(v).toMatch(
        /^(author-\d+|__system__|system:problem_change|__unknown__|unknown)$/
      );
    }

    // Invalid ?share= returns 404 immediately (never 401/403)
    const badToken = "a".repeat(43);
    await request(app)
      .get(`/api/v1/share/${badToken}`)
      .set("x-test-user-id", outsiderId)
      .expect(404);
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?share=${badToken}`)
      .set("x-test-user-id", outsiderId)
      .expect(404);
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/authorship?share=${badToken}`)
      .set("x-test-user-id", outsiderId)
      .expect(404);

    // Revoke -> immediate 404 across all 4 endpoints
    await request(app)
      .delete(`/api/v1/rooms/${room.slug}/share`)
      .set("x-test-user-id", interviewerId)
      .expect(204);
    await request(app).get(`/api/v1/share/${shareToken}`).expect(404);
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?share=${shareToken}`)
      .expect(404);
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/authorship?share=${shareToken}`)
      .expect(404);

    // Re-create share link, then delete room -> cascade wipes scorecard & reflection -> 404
    const shareRes2 = await request(app)
      .post(`/api/v1/rooms/${room.slug}/share`)
      .set("x-test-user-id", interviewerId)
      .expect(201);
    const shareToken2 = shareRes2.body.shareToken as string;
    expect(await roomRepo.deleteRoom(room.id)).toBe(true);
    expect(await ScorecardModel.countDocuments({ roomId: room.id })).toBe(0);
    expect(await CandidateReflectionModel.countDocuments({ roomId: room.id })).toBe(0);
    await request(app).get(`/api/v1/share/${shareToken2}`).expect(404);

    sysDoc.destroy();
    candDoc.destroy();
  });

  it("resolveShareBaseOrigin (CO-2): ignores spoofed headers in production and allowlists localhost dev origins", () => {
    const prevEnv = config.NODE_ENV;
    const prevOrigin = config.SITE_ORIGIN;
    const makeReq = (headers: Record<string, string>) =>
      ({ headers }) as unknown as Parameters<typeof resolveShareBaseOrigin>[0];

    try {
      config.SITE_ORIGIN = "https://pairprep.example.com";
      config.NODE_ENV = "production";
      expect(
        resolveShareBaseOrigin(
          makeReq({
            origin: "https://evil.example.com",
            referer: "http://localhost:5174/r/abc/summary",
            host: "evil.example.com",
          })
        )
      ).toBe("https://pairprep.example.com");

      config.SITE_ORIGIN = "http://localhost:3000";
      config.NODE_ENV = "development";
      expect(resolveShareBaseOrigin(makeReq({ origin: "http://localhost:5174" }))).toBe(
        "http://localhost:5174"
      );
      expect(
        resolveShareBaseOrigin(makeReq({ referer: "http://127.0.0.1:5173/r/abc" }))
      ).toBe("http://127.0.0.1:5173");
      expect(
        resolveShareBaseOrigin(
          makeReq({ origin: "not-a-valid-url", referer: "https://evil.example.com/x" })
        )
      ).toBe("http://localhost:3000");
    } finally {
      config.NODE_ENV = prevEnv;
      config.SITE_ORIGIN = prevOrigin;
    }
  });
});
