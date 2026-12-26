import mongoose from "mongoose";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import {
  JUDGED_BY_VERSION,
  SUBMIT_EVENT_NAMES,
  type SubmissionDocLike,
} from "@pairprep/shared/submissions";
import { RoomModel } from "../../models/rooms.js";
import { RoomMemberModel } from "../../models/room_members.js";
import { roomBanRepo } from "../../repos/roomBanRepo.js";
import { roomKickRepo } from "../../repos/roomKickRepo.js";
import { roomMemberRepo } from "../../repos/roomMemberRepo.js";
import { roomRepo } from "../../repos/roomRepo.js";
import {
  emitSubmissionResultPerSocket,
  type SubmissionSocketServer,
  type TargetableSocket,
} from "../../services/submitNotifier.js";

const MONGO_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/pairprep_t19_sock_test";

const CANARY_INPUT = "SOCK_CANARY_INPUT_42";
const CANARY_EXPECTED = "SOCK_CANARY_EXPECTED_42";

function makeSocket(userId: string) {
  const received: Array<{ event: string; payload: unknown }> = [];
  const socket: TargetableSocket = {
    data: {
      principal: {
        type: "user",
        id: userId,
        displayName: userId,
        role: "user",
        user: {} as never,
      },
    },
    emit: (event, payload) => {
      received.push({ event, payload });
    },
  };
  return { socket, received };
}

function makeFinishedDoc(roomId: string): SubmissionDocLike {
  return {
    id: "65f1a2b3c4d5e6f7a8b9c099",
    roomId,
    problemId: "65f1a2b3c4d5e6f7a8b9c088",
    userId: "candidate-1",
    submittedBy: { id: "candidate-1", displayName: "Candidate", type: "user" },
    language: "python",
    codeHash: "b".repeat(64),
    status: "finished",
    queuePosition: null,
    totalTests: 2,
    passedTests: 1,
    verdictSummary: "Wrong Answer",
    compileStderr: null,
    totalDurationMs: 120,
    perTest: [
      { index: 0, isHidden: false, verdict: "Accepted", timeMs: 40 },
      { index: 1, isHidden: true, verdict: "Wrong Answer", timeMs: 80 },
    ],
    sampleDetails: [{ index: 0, input: "1", expected: "1", actual: "1", stderr: "" }],
    hiddenDetails: [
      {
        index: 1,
        input: CANARY_INPUT,
        expected: CANARY_EXPECTED,
        actual: CANARY_INPUT,
        stderr: `ERR:${CANARY_INPUT}`,
      },
    ],
    judgedBy: JUDGED_BY_VERSION,
    ts: new Date(),
    finishedAt: new Date(),
  };
}

describe("T19 per-socket submit:result INT-5 isolation", () => {
  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
    await Promise.all([RoomModel.init(), RoomMemberModel.init()]);
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([RoomModel.deleteMany({}), RoomMemberModel.deleteMany({})]);
  });

  it("delivers hidden I/O only to live interviewer socket and strips from candidate", async () => {
    const room = await roomRepo.createRoom({
      title: "Socket Isolation Room",
      ownerId: "interviewer-1",
      type: "interview",
      language: "python",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "interviewer-1",
      displayName: "Interviewer",
      role: "interviewer",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "candidate-1",
      displayName: "Candidate",
      role: "candidate",
    });

    const intSock = makeSocket("interviewer-1");
    const candSock = makeSocket("candidate-1");
    const io: SubmissionSocketServer = {
      in: () => ({ fetchSockets: async () => [intSock.socket, candSock.socket] }),
    };

    const stats = await emitSubmissionResultPerSocket(
      room.id,
      makeFinishedDoc(room.id),
      io
    );
    expect(stats).toEqual({ interviewerCount: 1, candidateCount: 1, skippedCount: 0 });

    expect(intSock.received).toHaveLength(1);
    expect(intSock.received[0]!.event).toBe(SUBMIT_EVENT_NAMES.RESULT);
    expect(JSON.stringify(intSock.received[0]!.payload)).toContain(CANARY_INPUT);
    expect(JSON.stringify(intSock.received[0]!.payload)).toContain(CANARY_EXPECTED);

    expect(candSock.received).toHaveLength(1);
    expect(candSock.received[0]!.event).toBe(SUBMIT_EVENT_NAMES.RESULT);
    expect(JSON.stringify(candSock.received[0]!.payload)).not.toContain(CANARY_INPUT);
    expect(JSON.stringify(candSock.received[0]!.payload)).not.toContain(CANARY_EXPECTED);
  });

  it("respects mid-judge demotion, kick, and ban at emission time", async () => {
    const room = await roomRepo.createRoom({
      title: "Mid-Judge Race Room",
      ownerId: "interviewer-1",
      type: "interview",
      language: "python",
    });
    const mInt = await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "demoted-user",
      displayName: "Demoted",
      role: "interviewer",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "kicked-user",
      displayName: "Kicked",
      role: "candidate",
    });
    await roomMemberRepo.addMember({
      roomId: room.id,
      memberId: "banned-user",
      displayName: "Banned",
      role: "interviewer",
    });

    // Mid-judge role demotion + kick + ban before submit:result fires
    await roomMemberRepo.updateRole(room.id, mInt.id, "candidate");
    await roomKickRepo.recordKick(
      room.id,
      { id: "kicked-user", type: "user" },
      "interviewer-1"
    );
    await roomBanRepo.banPrincipal(
      room.id,
      { id: "banned-user", type: "user" },
      "interviewer-1"
    );

    const demotedSock = makeSocket("demoted-user");
    const kickedSock = makeSocket("kicked-user");
    const bannedSock = makeSocket("banned-user");
    const io: SubmissionSocketServer = {
      in: () => ({
        fetchSockets: async () => [
          demotedSock.socket,
          kickedSock.socket,
          bannedSock.socket,
        ],
      }),
    };

    const stats = await emitSubmissionResultPerSocket(
      room.id,
      makeFinishedDoc(room.id),
      io
    );
    expect(stats).toEqual({ interviewerCount: 0, candidateCount: 1, skippedCount: 2 });
    expect(JSON.stringify(demotedSock.received[0]!.payload)).not.toContain(CANARY_INPUT);
    expect(kickedSock.received).toHaveLength(0);
    expect(bannedSock.received).toHaveLength(0);
  });
});
