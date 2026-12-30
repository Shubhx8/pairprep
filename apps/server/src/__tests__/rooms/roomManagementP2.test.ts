import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import app from "../../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "../db/testDb.js";
import { userRepo } from "../../repos/userRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { guestRepo } from "../../repos/guestRepo.js";
import { passport } from "../../auth/passport.js";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import * as interviewTimerService from "../../services/interviewTimerService.js";

describe("T26 Room Management (rename, rotate-link, transfer ownership)", () => {
  beforeAll(async () => {
    await setupTestDb("room_management_p2");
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

  it("renames room, enforces Cache-Control: no-store, and emits room:updated", async () => {
    const emitted: Array<{ event: string; payload: unknown }> = [];
    vi.spyOn(interviewTimerService, "emitRoomEvent").mockImplementation(
      (_roomId, event, payload) => {
        emitted.push({ event, payload });
        return true;
      }
    );

    const { agent: ownerAgent } = await loginAs("Owner Rename", "owner-r@pairprep.test");
    const createRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Old Title", type: "practice" });
    expect(createRes.status).toBe(201);
    const { id: roomId, slug } = createRes.body.room;

    const patchRes = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ title: "  New\u0007 Clean Title  " });

    expect(patchRes.status).toBe(200);
    expect(patchRes.headers["cache-control"]).toContain("no-store");
    expect(patchRes.body.room.title).toBe("New Clean Title");

    const updatedEvt = emitted.find((e) => e.event === "room:updated");
    expect(updatedEvt).toBeDefined();
    expect(updatedEvt?.payload).toEqual({ roomId, title: "New Clean Title" });
  });

  it("rotates slug immediately so old slug returns 404 and emits room:link_rotated", async () => {
    const emitted: Array<{ event: string; payload: unknown }> = [];
    vi.spyOn(interviewTimerService, "emitRoomEvent").mockImplementation(
      (_roomId, event, payload) => {
        emitted.push({ event, payload });
        return true;
      }
    );

    const { agent: ownerAgent } = await loginAs(
      "Owner Rotate",
      "owner-rot@pairprep.test"
    );
    const createRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Rotate Room", type: "practice" });
    const { id: roomId, slug: oldSlug } = createRes.body.room;

    const rotateRes = await ownerAgent
      .post(`/api/v1/rooms/${oldSlug}/rotate-link`)
      .set("X-Requested-With", "pairprep");

    expect(rotateRes.status).toBe(200);
    expect(rotateRes.headers["cache-control"]).toContain("no-store");
    const newSlug = rotateRes.body.slug as string;
    expect(newSlug).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(newSlug).not.toBe(oldSlug);

    // Old slug returns 404 immediately; new slug works
    expect((await ownerAgent.get(`/api/v1/rooms/${oldSlug}`)).status).toBe(404);
    expect((await ownerAgent.get(`/api/v1/rooms/${newSlug}`)).status).toBe(200);

    const rotEvt = emitted.find((e) => e.event === "room:link_rotated");
    expect(rotEvt?.payload).toEqual({ roomId, oldSlug, newSlug });
  });

  it("rejects non-owner rename/rotate with 403 and deleted room with 404", async () => {
    const { agent: ownerAgent } = await loginAs("Owner Guard", "og@pairprep.test");
    const { agent: editorAgent } = await loginAs("Editor Guard", "eg@pairprep.test");

    const createRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Guarded Room", type: "practice" });
    const { id: roomId, slug } = createRes.body.room;

    await editorAgent
      .post(`/api/v1/rooms/${slug}/join`)
      .set("X-Requested-With", "pairprep")
      .send({});

    expect(
      (
        await editorAgent
          .patch(`/api/v1/rooms/${slug}`)
          .set("X-Requested-With", "pairprep")
          .send({ title: "Nope" })
      ).status
    ).toBe(403);
    expect(
      (
        await editorAgent
          .post(`/api/v1/rooms/${slug}/rotate-link`)
          .set("X-Requested-With", "pairprep")
      ).status
    ).toBe(403);

    await RoomModel.updateOne({ _id: roomId }, { $set: { status: "deleted" } }).exec();

    expect(
      (
        await ownerAgent
          .patch(`/api/v1/rooms/${slug}`)
          .set("X-Requested-With", "pairprep")
          .send({ title: "Ghost" })
      ).status
    ).toBe(404);
    expect(
      (
        await ownerAgent
          .post(`/api/v1/rooms/${slug}/rotate-link`)
          .set("X-Requested-With", "pairprep")
      ).status
    ).toBe(404);
  });

  it("validates ownership transfer edge cases and swaps owner/editor roles cleanly", async () => {
    const emitted: Array<{ event: string; payload: unknown }> = [];
    vi.spyOn(interviewTimerService, "emitRoomEvent").mockImplementation(
      (_roomId, event, payload) => {
        emitted.push({ event, payload });
        return true;
      }
    );

    const { agent: ownerAgent, user: ownerUser } = await loginAs(
      "Owner Transfer",
      "ot@pairprep.test"
    );
    const { agent: peerAgent, user: peerUser } = await loginAs(
      "Peer Transfer",
      "pt@pairprep.test"
    );

    // 1. Interview room transfer rejected
    const ivRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "IV Room", type: "interview" });
    const ivSlug = ivRes.body.room.slug;
    const ivJoin = await peerAgent
      .post(`/api/v1/rooms/${ivSlug}/join`)
      .set("X-Requested-With", "pairprep")
      .send({});
    const ivTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${ivSlug}`)
      .set("X-Requested-With", "pairprep")
      .send({ newOwnerMemberDocId: ivJoin.body.currentMember.id });
    expect(ivTransfer.status).toBe(400);
    expect(ivTransfer.body.error.code).toBe("CANNOT_TRANSFER_INTERVIEW_ROOM");

    // 2. Practice room setup with signed-in peer + guest
    const pracRes = await ownerAgent
      .post("/api/v1/rooms")
      .set("X-Requested-With", "pairprep")
      .send({ title: "Practice Transfer", type: "practice" });
    const { id: roomId, slug } = pracRes.body.room;
    const ownerMemberDocId = pracRes.body.currentMember.id as string;

    const peerJoin = await peerAgent
      .post(`/api/v1/rooms/${slug}/join`)
      .set("X-Requested-With", "pairprep")
      .send({});
    const peerMemberDocId = peerJoin.body.currentMember.id as string;

    const guest = await guestRepo.createGuest("Guest Peer", roomId);
    const guestMember = await roomMemberRepo.addMember({
      roomId,
      memberId: guest.id,
      displayName: "Guest Peer",
      role: "editor",
      isGuest: true,
    });

    // Guest transfer -> 400 CANNOT_TRANSFER_TO_GUEST
    const guestTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ newOwnerMemberDocId: guestMember.id });
    expect(guestTransfer.status).toBe(400);
    expect(guestTransfer.body.error.code).toBe("CANNOT_TRANSFER_TO_GUEST");

    // Self transfer -> 400 ALREADY_OWNER
    const selfTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ newOwnerMemberDocId: ownerMemberDocId });
    expect(selfTransfer.status).toBe(400);
    expect(selfTransfer.body.error.code).toBe("ALREADY_OWNER");

    // Missing member -> 400 MEMBER_NOT_FOUND
    const missingId = new mongoose.Types.ObjectId().toHexString();
    const missingTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ newOwnerMemberDocId: missingId });
    expect(missingTransfer.status).toBe(400);
    expect(missingTransfer.body.error.code).toBe("MEMBER_NOT_FOUND");

    // Valid transfer -> swaps ownerId + roles + emits events
    emitted.length = 0;
    const validTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ newOwnerMemberDocId: peerMemberDocId });
    expect(validTransfer.status).toBe(200);
    expect(validTransfer.body.room.ownerId).toBe(peerUser.id);

    const refreshedRoom = await roomRepo.findById(roomId);
    expect(refreshedRoom?.ownerId).toBe(peerUser.id);

    const [newOwnerDoc, prevOwnerDoc] = await Promise.all([
      RoomMemberModel.findById(peerMemberDocId).exec(),
      RoomMemberModel.findById(ownerMemberDocId).exec(),
    ]);
    expect(newOwnerDoc?.role).toBe("owner");
    expect(prevOwnerDoc?.role).toBe("editor");

    expect(
      emitted.find((e) => e.event === "room:ownership_transferred")?.payload
    ).toEqual({
      roomId,
      previousOwnerId: ownerUser.id,
      newOwnerId: peerUser.id,
      newOwnerMemberDocId: peerMemberDocId,
    });

    // Previous owner can no longer rename
    const afterTransfer = await ownerAgent
      .patch(`/api/v1/rooms/${slug}`)
      .set("X-Requested-With", "pairprep")
      .send({ title: "Should Fail" });
    expect(afterTransfer.status).toBe(403);
  });
});
