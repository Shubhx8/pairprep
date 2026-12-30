import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import app from "../../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "../db/testDb.js";
import { userRepo } from "../../repos/userRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { guestRepo } from "../../repos/guestRepo.js";
import { clientMapRepo } from "../../repos/clientMapRepo.js";
import { passport } from "../../auth/passport.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { ProblemModel } from "../../models/problems.js";
import { ProblemTestModel } from "../../models/problem_tests.js";
import { CandidateReflectionModel } from "../../models/candidate_reflections.js";
import { MessageModel } from "../../models/messages.js";
import { SubmissionModel } from "../../models/submissions.js";
import { EventModel } from "../../models/events.js";
import { ClientMapModel } from "../../models/client_map.js";
import { UserModel } from "../../models/users.js";
import { buildRoomAuthorshipData } from "../../services/authorshipService.js";
import { GUEST_COOKIE_NAME, signGuestCookie } from "../../middleware/identity.js";

describe("T26 Account Deletion (DELETE /api/v1/me)", () => {
  beforeAll(async () => {
    await setupTestDb("account_deletion_t26");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
  });

  async function loginAs(displayName: string, email: string) {
    const user = await userRepo.upsertUser({
      provider: "google",
      providerId: `sub_${displayName}_${Date.now()}_${Math.random()}`,
      displayName,
      email,
    });

    vi.spyOn(passport, "authenticate").mockImplementation(
      (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
        const cb =
          typeof optionsOrCallback === "function"
            ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
            : (callback as ((err: unknown, user?: unknown) => void) | undefined);
        return ((_req: Request, res: Response) => {
          if (cb) cb(null, user);
          else res.redirect("https://accounts.google.com/o/oauth2/v2/auth?state=mock");
        }) as unknown as ReturnType<typeof passport.authenticate>;
      }
    );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent.get("/api/v1/auth/callback/google?code=mock&state=mock");
    return { agent, user };
  }

  it("enforces guest 403, missing CSRF 403, and confirm=DELETE 400", async () => {
    const { agent: ownerAgent } = await loginAs("Host User", "host-del@pairprep.test");
    const roomRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Guest Room" });
    const roomId = roomRes.body.room.id as string;

    const guest = await guestRepo.createGuest("Temp Guest", roomId);
    const guestToken = signGuestCookie(guest.id);

    const guestRes = await request(app)
      .delete("/api/v1/me")
      .set("Cookie", `${GUEST_COOKIE_NAME}=${guestToken}`)
      .set("X-Requested-With", "pairprep")
      .send({ confirm: "DELETE" });
    expect(guestRes.status).toBe(403);

    const { agent: userAgent } = await loginAs("User Guard", "ug-del@pairprep.test");

    // Missing CSRF header
    const noCsrfRes = await userAgent.delete("/api/v1/me").send({ confirm: "DELETE" });
    expect(noCsrfRes.status).toBe(403);

    // Wrong confirmation string
    const badConfirm = await userAgent
      .delete("/api/v1/me")
      .set("X-Requested-With", "pairprep")
      .send({ confirm: "delete" });
    expect(badConfirm.status).toBe(400);
  });

  it("cascades owned rooms/problems/reflections/sessions, preserves other owners rooms with anonymized PII, and invalidates cookie", async () => {
    const { agent: victimAgent, user: victim } = await loginAs(
      "Victim User",
      "victim@pairprep.test"
    );
    const { agent: otherOwnerAgent, user: otherOwner } = await loginAs(
      "Other Owner",
      "other-owner@pairprep.test"
    );

    // 1. Owned room + client map
    const ownedRoomRes = await victimAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Victim Owned Room", type: "practice" });
    const ownedRoomId = ownedRoomRes.body.room.id as string;
    await clientMapRepo.registerClient(ownedRoomId, 11111, victim.id);

    // 2. Private custom problem + test
    const customProb = await ProblemModel.create({
      slug: `custom-victim-${Date.now()}`,
      title: "Victim Custom Problem",
      statementMd: "Test statement",
      constraintsMd: "n >= 1",
      difficulty: "easy",
      topics: ["arrays"],
      samples: [{ input: "1", expected: "1" }],
      starterCode: { python: "pass", cpp: "// starter", javascript: "// starter" },
      executionMode: "stdio",
      source: "custom",
      license: "private",
      ownerId: victim.id,
      visibility: "private",
      testCount: 1,
      hiddenTestCount: 0,
    });
    await ProblemTestModel.create({
      problemId: String(customProb._id),
      order: 0,
      input: "1",
      expected: "1",
      isHidden: false,
    });

    // 3. Other owner's room with victim as participant + message + submission + event + reflection + client_map
    const otherRoomRes = await otherOwnerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Surviving Room", type: "practice" });
    const otherRoomId = otherRoomRes.body.room.id as string;
    const otherSlug = otherRoomRes.body.room.slug as string;

    await victimAgent
      .post(`/api/v1/rooms/${otherSlug}/join`)
      .set("X-Requested-With", "pairprep")
      .send({});

    await CandidateReflectionModel.create({
      roomId: otherRoomId,
      candidateMemberId: victim.id,
      notes: "Private candidate note",
    });

    await MessageModel.create({
      roomId: otherRoomId,
      seq: 99,
      authorId: victim.id,
      authorName: "Victim User",
      text: "Hello world",
      kind: "user",
    });

    await SubmissionModel.create({
      roomId: otherRoomId,
      problemId: String(customProb._id),
      userId: victim.id,
      submittedBy: { id: victim.id, displayName: "Victim User", type: "user" },
      language: "python",
      codeHash: "abc123",
      status: "finished",
      totalTests: 1,
      passedTests: 1,
      verdictSummary: "Accepted",
      perTest: [],
      judgedBy: "test-v1",
    });

    await EventModel.create({
      roomId: otherRoomId,
      userId: victim.id,
      type: "join",
      payload: { memberName: "Victim User" },
    });

    await clientMapRepo.registerClient(otherRoomId, 22222, victim.id);

    // Seed an extra session document for victim to verify regex purge
    const sessionColl = mongoose.connection.collection("sessions");
    await sessionColl.insertOne({
      _id: `extra_sess_${victim.id}` as unknown as mongoose.Types.ObjectId,
      session: JSON.stringify({ passport: { user: victim.id } }),
      expires: new Date(Date.now() + 60_000),
    });

    // Execute deletion
    const delRes = await victimAgent
      .delete("/api/v1/me")
      .set("X-Requested-With", "pairprep")
      .send({ confirm: "DELETE" });
    expect(delRes.status).toBe(204);

    // Old cookie is invalidated immediately
    const meAfter = await victimAgent.get("/api/v1/me");
    expect(meAfter.status).toBe(401);

    // User, owned room, custom problem, tests, reflections, victim client_map, extra session all gone
    expect(await UserModel.findById(victim.id).exec()).toBeNull();
    const ownedRoomAfter = await RoomModel.findById(ownedRoomId).exec();
    expect(ownedRoomAfter === null || ownedRoomAfter.status === "deleted").toBe(true);
    expect(await ClientMapModel.countDocuments({ roomId: ownedRoomId }).exec()).toBe(0);
    expect(await ProblemModel.findById(customProb._id).exec()).toBeNull();
    expect(
      await ProblemTestModel.countDocuments({ problemId: String(customProb._id) }).exec()
    ).toBe(0);
    expect(
      await CandidateReflectionModel.countDocuments({
        candidateMemberId: victim.id,
      }).exec()
    ).toBe(0);
    expect(
      await sessionColl.countDocuments({
        session: { $regex: `"passport":\\{"user":"${victim.id}"\\}` },
      })
    ).toBe(0);

    // Other owner's room survives intact with memberCount decremented back to 1
    const otherRoomAfter = await RoomModel.findById(otherRoomId).exec();
    expect(otherRoomAfter).not.toBeNull();
    expect(otherRoomAfter?.status).not.toBe("deleted");
    expect(otherRoomAfter?.ownerId).toBe(otherOwner.id);
    expect(otherRoomAfter?.memberCount).toBe(1);
    expect(
      await RoomMemberModel.countDocuments({
        roomId: otherRoomId,
        memberId: victim.id,
      }).exec()
    ).toBe(0);

    // Denormalized PII anonymized to "Deleted User"
    const msg = await MessageModel.findOne({ roomId: otherRoomId, seq: 99 }).exec();
    expect(msg?.authorName).toBe("Deleted User");

    const sub = await SubmissionModel.findOne({
      roomId: otherRoomId,
      userId: victim.id,
    }).exec();
    expect(sub?.submittedBy.displayName).toBe("Deleted User");

    const evt = await EventModel.findOne({
      roomId: otherRoomId,
      userId: victim.id,
    }).exec();
    expect((evt?.payload as { memberName?: string })?.memberName).toBe("Deleted User");

    // Authorship service renders deleted user as "Former Participant"
    const authorship = await buildRoomAuthorshipData(otherRoomId);
    const deletedAuthor = authorship.authors.find((a) => a.actorId === victim.id);
    expect(deletedAuthor?.displayName).toBe("Former Participant");
    expect(await roomMemberRepo.findMember(otherRoomId, otherOwner.id)).not.toBeNull();
  });
});
