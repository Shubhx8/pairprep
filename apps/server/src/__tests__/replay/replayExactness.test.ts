import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import * as Y from "yjs";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { SYSTEM_ACTOR_ID } from "@pairprep/shared/authorship";
import { REPLAY_MAX_PAGE_BYTES } from "@pairprep/shared/replay";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { DocUpdateModel } from "../../models/doc_updates.js";
import { DocSnapshotModel } from "../../models/doc_snapshots.js";
import { EventModel } from "../../models/events.js";
import { ClientMapModel } from "../../models/client_map.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { docUpdateRepo } from "../../repos/docUpdateRepo.js";
import { docSnapshotRepo } from "../../repos/docSnapshotRepo.js";
import { eventRepo } from "../../repos/eventRepo.js";
import { clientMapRepo } from "../../repos/clientMapRepo.js";
import { replayRouter, setReplayShareTokenVerifier } from "../../routes/replay.js";
import { runReplayCompactionOnce } from "../../services/replayCompactionService.js";
import { saveSnapshot } from "../../sync/persistence.js";
import {
  buildCodeFieldName,
  seedAllProblemStarterBuffers,
} from "../../sync/codeFields.js";
import { errorHandler } from "../../middleware/errorHandler.js";

const MONGO_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/pairprep_t24_replay_test";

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
  app.use("/api/v1/rooms", replayRouter);
  app.use(errorHandler);
  return app;
}

describe("T24 Session Replay & Crash-Safe Compaction (RP-1, RP-4, RP-5, RP-6, INT-5)", () => {
  const app = buildTestApp();
  const aliceId = new mongoose.Types.ObjectId().toHexString();
  const bobId = new mongoose.Types.ObjectId().toHexString();
  const outsiderId = new mongoose.Types.ObjectId().toHexString();

  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
  });

  afterAll(async () => {
    setReplayShareTokenVerifier(null);
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    setReplayShareTokenVerifier(null);
    await Promise.all([
      RoomModel.deleteMany({}),
      RoomMemberModel.deleteMany({}),
      DocUpdateModel.deleteMany({}),
      DocSnapshotModel.deleteMany({}),
      EventModel.deleteMany({}),
      ClientMapModel.deleteMany({}),
    ]);
  });

  it("RP-4: replays UTF-8 emojis, CRLF/LF, trailing newline, deletions, and PR #42 multi-language buffers byte-for-byte", async () => {
    const room = await roomRepo.createRoom({
      title: "Multi-Lang Replay Room",
      ownerId: aliceId,
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: aliceId,
      displayName: "Alice",
      role: "owner",
      isGuest: false,
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: bobId,
      displayName: "Bob",
      role: "editor",
      isGuest: false,
    });

    const serverDoc = new Y.Doc();
    const aliceDoc = new Y.Doc();
    const bobDoc = new Y.Doc();
    await clientMapRepo.registerClient(room.id, serverDoc.clientID, SYSTEM_ACTOR_ID);
    await clientMapRepo.registerClient(room.id, aliceDoc.clientID, aliceId);
    await clientMapRepo.registerClient(room.id, bobDoc.clientID, bobId);

    const t0 = new Date("2026-12-20T10:00:00Z");
    let seq = 1;
    const captureStep = async (
      authorId: string,
      doc: Y.Doc,
      fn: () => void,
      offsetSec: number
    ) => {
      const updates: Uint8Array[] = [];
      const onUpd = (u: Uint8Array) => updates.push(u);
      doc.on("update", onUpd);
      try {
        fn();
      } finally {
        doc.off("update", onUpd);
      }
      const merged = Y.mergeUpdates(updates);
      Y.applyUpdate(serverDoc, merged);
      Y.applyUpdate(aliceDoc, merged);
      Y.applyUpdate(bobDoc, merged);
      await docUpdateRepo.appendUpdate({
        roomId: room.id,
        seq: seq++,
        authorId,
        update: Buffer.from(merged),
        ts: new Date(t0.getTime() + offsetSec * 1000),
      });
    };

    const starter = {
      python: "class Solution:\n    pass\n",
      cpp: "class Solution {\n};\n",
      javascript: "function solve() {}\n",
    };

    await captureStep(
      "system:problem_change",
      serverDoc,
      () => seedAllProblemStarterBuffers(serverDoc, "p1", starter, "python"),
      0
    );
    await captureStep(
      aliceId,
      aliceDoc,
      () => {
        const y = aliceDoc.getText(buildCodeFieldName("p1", "python"));
        y.insert(y.length, "# Alice 🚀\r\nval = 1\n");
      },
      5
    );
    await captureStep(
      aliceId,
      aliceDoc,
      () => {
        aliceDoc.getMap("roomConfig").set("language", "cpp");
      },
      10
    );
    await captureStep(
      bobId,
      bobDoc,
      () => {
        const y = bobDoc.getText(buildCodeFieldName("p1", "cpp"));
        y.insert(y.length, "// Bob edited C++\n");
      },
      15
    );
    await captureStep(
      bobId,
      bobDoc,
      () => {
        bobDoc.getMap("roomConfig").set("language", "python");
      },
      20
    );
    await captureStep(
      aliceId,
      aliceDoc,
      () => {
        const y = aliceDoc.getText(buildCodeFieldName("p1", "python"));
        y.delete(y.length - 2, 1); // deletion + trailing newline preserved
      },
      25
    );

    const expectedFinal = serverDoc
      .getText(buildCodeFieldName("p1", "python"))
      .toString();
    const expectedSha = crypto
      .createHash("sha256")
      .update(expectedFinal, "utf8")
      .digest("hex");

    const res = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?afterSeq=0&limit=50`)
      .set("x-test-user-id", aliceId)
      .expect(200);

    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.mode).toBe("raw");
    expect(res.body.hasMore).toBe(false);
    expect(res.body.finalTextSha256).toBe(expectedSha);
    expect(res.body.clientMap[String(serverDoc.clientID)]).toBe(SYSTEM_ACTOR_ID);

    // Replay client-side and verify byte-for-byte equality
    const replayDoc = new Y.Doc();
    for (const u of res.body.updates as Array<{ updateB64: string }>) {
      Y.applyUpdate(replayDoc, Buffer.from(u.updateB64, "base64"));
    }
    const replayedFinal = replayDoc
      .getText(buildCodeFieldName("p1", "python"))
      .toString();
    expect(
      Buffer.compare(
        Buffer.from(replayedFinal, "utf8"),
        Buffer.from(expectedFinal, "utf8")
      )
    ).toBe(0);

    serverDoc.destroy();
    aliceDoc.destroy();
    bobDoc.destroy();
    replayDoc.destroy();
  });

  it("RP-5 & INT-5: enforces 401/403/404 (deleted room even with share token) and redacts all hidden/chat canaries", async () => {
    const room = await roomRepo.createRoom({
      title: "Private Interview",
      ownerId: aliceId,
      type: "interview",
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: aliceId,
      displayName: "Alice",
      role: "interviewer",
      isGuest: false,
    });

    // Inject hostile/secret canary fields in DB events + clientMap + doc_updates
    await clientMapRepo.registerClient(room.id, 777, aliceId);
    const sampleDoc = new Y.Doc();
    sampleDoc.getText("code:freeform:python").insert(0, "x = 1\n");
    await docUpdateRepo.appendUpdate({
      roomId: room.id,
      seq: 1,
      authorId: aliceId,
      update: Buffer.from(Y.encodeStateAsUpdate(sampleDoc)),
      ts: new Date(),
    });
    await docUpdateRepo.appendUpdate({
      roomId: room.id,
      seq: 2,
      authorId: "507f1f77bcf86cd799439099", // unmapped raw ObjectId -> must fall back to "unknown"
      update: Buffer.from(Y.encodeStateAsUpdate(sampleDoc)),
      ts: new Date(),
    });
    sampleDoc.destroy();
    await eventRepo.appendEvent({
      roomId: room.id,
      userId: aliceId,
      type: "chat",
      payload: { memberName: "Alice", text: "CHAT_SECRET_CANARY_99" },
    });
    await eventRepo.appendEvent({
      roomId: room.id,
      userId: aliceId,
      type: "submit",
      payload: {
        verdictSummary: "HIDDEN_DETAIL_CANARY_42",
        passedTests: 4,
        totalTests: 5,
        hiddenInput: "SECRET_INPUT_77",
        expected: "SECRET_EXPECTED_88",
      },
    });
    await eventRepo.appendEvent({
      roomId: room.id,
      userId: aliceId,
      type: "unknown_future_type",
      payload: { secret: "UNKNOWN_CANARY_11" },
    });

    // Unauthenticated -> 401
    await request(app).get(`/api/v1/rooms/${room.slug}/replay`).expect(401);
    // Non-member -> 403
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay`)
      .set("x-test-user-id", outsiderId)
      .expect(403);
    // Unset share verifier -> 404
    await request(app).get(`/api/v1/rooms/${room.slug}/replay?share=abc`).expect(404);

    // Valid share verifier -> 200 and ZERO canary leaks
    setReplayShareTokenVerifier(
      async (token, rid) => token === "valid" && rid === room.id
    );
    const okRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?share=valid`)
      .expect(200);
    const serialized = JSON.stringify(okRes.body);
    expect(serialized).not.toContain("CHAT_SECRET_CANARY_99");
    expect(serialized).not.toContain("HIDDEN_DETAIL_CANARY_42");
    expect(serialized).not.toContain("SECRET_INPUT_77");
    expect(serialized).not.toContain("SECRET_EXPECTED_88");
    expect(serialized).not.toContain("UNKNOWN_CANARY_11");
    expect(serialized).not.toContain(aliceId);
    expect(serialized).not.toContain("507f1f77bcf86cd799439099");
    expect(okRes.body.authors[0].actorId).toMatch(/^author-\d+$/);
    expect(okRes.body.clientMap["777"]).toBe(okRes.body.authors[0].actorId);
    expect(okRes.body.updates[0].authorId).toBe(okRes.body.authors[0].actorId);
    expect(okRes.body.updates[1].authorId).toBe("unknown");
    // Paginated ?share= page (afterSeq > 0) uses identical deterministic aliases
    const page2Res = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?afterSeq=1&limit=50&share=valid`)
      .expect(200);
    expect(JSON.stringify(page2Res.body)).not.toContain(aliceId);
    expect(JSON.stringify(page2Res.body)).not.toContain("507f1f77bcf86cd799439099");
    expect(page2Res.body.updates[0].authorId).toBe("unknown");
    // Malformed verdict collapsed strictly onto allowlist
    expect(
      okRes.body.markers.find((m: { type: string }) => m.type === "submit").meta
        .verdictSummary
    ).toBe("Judge Error");

    // Deleted room -> 404 EVEN WITH valid share token
    await roomRepo.deleteRoom(room.id);
    await request(app).get(`/api/v1/rooms/${room.slug}/replay?share=valid`).expect(404);
    await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay/snapshots/1?share=valid`)
      .expect(404);
  });

  it("RP-6: compacts >30d updates crash-safely, survives live pruning, recovers from injected crash, and serves compacted snapshots", async () => {
    const room = await roomRepo.createRoom({
      title: "Compaction Room",
      ownerId: aliceId,
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: aliceId,
      displayName: "Alice",
      role: "owner",
      isGuest: false,
    });

    const doc = new Y.Doc();
    await clientMapRepo.registerClient(room.id, doc.clientID, aliceId);
    const now = new Date("2026-12-29T12:00:00Z");
    const oldBucket1 = new Date("2026-11-10T10:00:00Z"); // 49d ago
    const oldBucket2 = new Date("2026-11-10T10:12:00Z"); // 49d ago, next 5-min bucket
    const recentTs = new Date("2026-12-25T10:00:00Z"); // 4d ago (kept raw!)

    const push = async (seq: number, str: string, ts: Date) => {
      const ups: Uint8Array[] = [];
      const h = (u: Uint8Array) => ups.push(u);
      doc.on("update", h);
      doc
        .getText("code:freeform:python")
        .insert(doc.getText("code:freeform:python").length, str);
      doc.off("update", h);
      await docUpdateRepo.appendUpdate({
        roomId: room.id,
        seq,
        authorId: aliceId,
        update: Buffer.from(Y.mergeUpdates(ups)),
        ts,
      });
    };

    await push(1, "line1\n", oldBucket1);
    await push(2, "line2\n", oldBucket1);
    await push(3, "line3\n", oldBucket2);
    await push(4, "recent\n", recentTs);

    // Inject simulated crash AFTER snapshot write/verify and BEFORE deletion
    let crashedOnce = false;
    await runReplayCompactionOnce(now, {
      afterSnapshotVerified: () => {
        if (!crashedOnce) {
          crashedOnce = true;
          throw new Error("SIMULATED_CRASH_BEFORE_DELETE");
        }
      },
    });
    // Zero data loss on crash!
    expect((await docUpdateRepo.getUpdatesSince(room.id, 0)).length).toBe(4);
    expect((await docSnapshotRepo.getCompactedSnapshotsMeta(room.id)).length).toBe(1);

    // Second run recovers cleanly, finishes bucket 1 & 2, and leaves seq=4 raw
    const res2 = await runReplayCompactionOnce(now);
    expect(res2.roomsCompacted).toBe(1);
    const remaining = await docUpdateRepo.getUpdatesSince(room.id, 0);
    expect(remaining.map((r) => r.seq)).toEqual([4]);

    // Live periodic snapshot pruning (MAX_SNAPSHOTS_TO_KEEP=3) MUST preserve compacted checkpoints
    for (let i = 5; i <= 9; i++) {
      await saveSnapshot(room.id, i, Y.encodeStateAsUpdate(doc), doc, "periodic");
    }
    const compactedMeta = await docSnapshotRepo.getCompactedSnapshotsMeta(room.id);
    expect(compactedMeta.length).toBe(2);

    // Replay API returns mode="mixed", clientMap intact, and compacted snapshot endpoint works
    const apiRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?afterSeq=0&limit=50`)
      .set("x-test-user-id", aliceId)
      .expect(200);
    expect(apiRes.body.mode).toBe("mixed");
    expect(apiRes.body.compactedSnapshots).toHaveLength(2);
    expect(apiRes.body.updates.map((u: { seq: number }) => u.seq)).toEqual([4]);
    expect(apiRes.body.clientMap[String(doc.clientID)]).toBe(aliceId);
    expect(Buffer.byteLength(JSON.stringify(apiRes.body), "utf8")).toBeLessThanOrEqual(
      REPLAY_MAX_PAGE_BYTES
    );

    const firstCompactedSeq = compactedMeta[0]!.seq;
    const snapRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay/snapshots/${firstCompactedSeq}`)
      .set("x-test-user-id", aliceId)
      .expect(200);
    expect(snapRes.body.seq).toBe(firstCompactedSeq);
    expect(typeof snapRes.body.stateB64).toBe("string");

    // Replaying baseSnapshot + raw update matches final document byte-for-byte
    const rdoc = new Y.Doc();
    Y.applyUpdate(rdoc, Buffer.from(apiRes.body.baseSnapshot.stateB64, "base64"));
    for (const u of apiRes.body.updates as Array<{ updateB64: string }>) {
      Y.applyUpdate(rdoc, Buffer.from(u.updateB64, "base64"));
    }
    expect(rdoc.getText("code:freeform:python").toString()).toBe(
      doc.getText("code:freeform:python").toString()
    );

    doc.destroy();
    rdoc.destroy();
  });

  it("T27 gate regression: preserves seq:0 starter snapshot across pruning, raw replay, and fresh compaction", async () => {
    const problemId = "prob_gate_seq0";
    const room = await roomRepo.createRoom({
      title: "Seq0 Starter Replay Room",
      ownerId: aliceId,
      type: "interview",
      language: "python",
      problemId,
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: aliceId,
      displayName: "Alice",
      role: "interviewer",
      isGuest: false,
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: bobId,
      displayName: "Bob",
      role: "candidate",
      isGuest: false,
    });

    // Server creates initial seq:0 snapshot with seedAllProblemStarterBuffers (NOT in doc_updates)
    const serverInitDoc = new Y.Doc();
    const bobDoc = new Y.Doc();
    const aliceDoc = new Y.Doc();
    await clientMapRepo.registerClient(room.id, serverInitDoc.clientID, SYSTEM_ACTOR_ID);
    await clientMapRepo.registerClient(room.id, bobDoc.clientID, bobId);
    await clientMapRepo.registerClient(room.id, aliceDoc.clientID, aliceId);

    const starter = {
      python: "# solve here\n",
      cpp: "// solve here\n",
      javascript: "// solve here\n",
    };
    serverInitDoc.transact(() => {
      seedAllProblemStarterBuffers(serverInitDoc, problemId, starter, "python");
    }, "server:problem_change");
    const initState = Y.encodeStateAsUpdate(serverInitDoc);
    const t0 = new Date("2026-11-10T10:00:00Z"); // >30d ago for compaction test
    await docSnapshotRepo.createSnapshot({
      roomId: room.id,
      seq: 0,
      state: Buffer.from(initState),
      text: starter.python,
      kind: "periodic",
      ts: t0,
    });

    // Clients sync from seq:0 and author seq 1..2
    Y.applyUpdate(bobDoc, initState);
    Y.applyUpdate(aliceDoc, initState);

    const fieldName = buildCodeFieldName(problemId, "python");
    const appendEdit = async (
      seq: number,
      authorId: string,
      writerDoc: Y.Doc,
      snippet: string,
      ts: Date
    ) => {
      const ups: Uint8Array[] = [];
      const handler = (u: Uint8Array) => ups.push(u);
      writerDoc.on("update", handler);
      const ytext = writerDoc.getText(fieldName);
      ytext.insert(ytext.length, snippet);
      writerDoc.off("update", handler);
      const merged = Y.mergeUpdates(ups);
      Y.applyUpdate(serverInitDoc, merged);
      Y.applyUpdate(bobDoc, merged);
      Y.applyUpdate(aliceDoc, merged);
      await docUpdateRepo.appendUpdate({
        roomId: room.id,
        seq,
        authorId,
        update: Buffer.from(merged),
        ts,
      });
    };

    await appendEdit(
      1,
      bobId,
      bobDoc,
      "def solve(): return 42\n",
      new Date(t0.getTime() + 5_000)
    );
    await appendEdit(
      2,
      aliceId,
      aliceDoc,
      "# interviewer_gate_block\n",
      new Date(t0.getTime() + 10_000)
    );

    // Save 4 later periodic/final snapshots (exceeds MAX_SNAPSHOTS_TO_KEEP=3)
    const fullState = Y.encodeStateAsUpdate(serverInitDoc);
    await saveSnapshot(room.id, 1, fullState, serverInitDoc, "periodic");
    await saveSnapshot(room.id, 2, fullState, serverInitDoc, "periodic");
    await saveSnapshot(room.id, 3, fullState, serverInitDoc, "periodic");
    await saveSnapshot(room.id, 4, fullState, serverInitDoc, "final");

    // 1) seq:0 snapshot MUST survive pruning alongside the 3 latest non-zero snapshots
    const seq0AfterPrune = await docSnapshotRepo.getInitialSnapshot(room.id);
    expect(seq0AfterPrune).not.toBeNull();
    expect(seq0AfterPrune?.seq).toBe(0);
    const nonCompacted = await DocSnapshotModel.find({
      roomId: room.id,
      kind: { $ne: "compacted" },
    }).exec();
    expect(nonCompacted.map((s) => s.seq).sort((a, b) => a - b)).toEqual([0, 2, 3, 4]);

    // 2) Raw replay returns baseSnapshot seq:0 and reconstructs activeProblemId + starter + edits
    const expectedText = serverInitDoc.getText(fieldName).toString();
    const expectedSha = crypto
      .createHash("sha256")
      .update(expectedText, "utf8")
      .digest("hex");
    const rawRes = await request(app)
      .get(`/api/v1/rooms/${room.slug}/replay?afterSeq=0&limit=50`)
      .set("x-test-user-id", aliceId)
      .expect(200);

    expect(rawRes.body.mode).toBe("raw");
    expect(rawRes.body.baseSnapshot).not.toBeNull();
    expect(rawRes.body.baseSnapshot.seq).toBe(0);
    expect(rawRes.body.finalTextSha256).toBe(expectedSha);

    const rawReplayDoc = new Y.Doc();
    Y.applyUpdate(rawReplayDoc, Buffer.from(rawRes.body.baseSnapshot.stateB64, "base64"));
    for (const u of rawRes.body.updates as Array<{ updateB64: string }>) {
      Y.applyUpdate(rawReplayDoc, Buffer.from(u.updateB64, "base64"));
    }
    expect(rawReplayDoc.getMap("roomConfig").get("activeProblemId")).toBe(problemId);
    expect(rawReplayDoc.getText(fieldName).toString()).toBe(expectedText);
    expect(rawReplayDoc.getText(fieldName).toString()).toContain("# solve here");
    expect(rawReplayDoc.getText(fieldName).toString()).toContain(
      "# interviewer_gate_block"
    );

    // 3) Compaction starting from latestCompacted === null MUST include seq:0 starter snapshot
    const now = new Date("2026-12-30T12:00:00Z");
    const compactRes = await runReplayCompactionOnce(now);
    expect(compactRes.roomsCompacted).toBe(1);
    const compactedMeta = await docSnapshotRepo.getCompactedSnapshotsMeta(room.id);
    expect(compactedMeta.length).toBeGreaterThanOrEqual(1);

    const compactedSnap = await docSnapshotRepo.getLatestCompactedSnapshot(room.id);
    expect(compactedSnap?.state).toBeDefined();
    const compactedDoc = new Y.Doc();
    Y.applyUpdate(compactedDoc, compactedSnap!.state!);
    expect(compactedDoc.getMap("roomConfig").get("activeProblemId")).toBe(problemId);
    expect(compactedDoc.getText(fieldName).toString()).toBe(expectedText);
    expect(compactedDoc.getText(fieldName).toString()).toContain("# solve here");
    expect(compactedDoc.getText(fieldName).toString()).toContain(
      "# interviewer_gate_block"
    );

    // Delete cascade removes seq:0 AND compacted snapshots
    await roomRepo.deleteRoom(room.id);
    expect(await DocSnapshotModel.countDocuments({ roomId: room.id })).toBe(0);

    serverInitDoc.destroy();
    bobDoc.destroy();
    aliceDoc.destroy();
    rawReplayDoc.destroy();
    compactedDoc.destroy();
  });
});
