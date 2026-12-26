import {
  SUBMIT_EVENT_NAMES,
  toSubmissionCandidateDto,
  toSubmissionInterviewerDto,
  type JudgeTestVerdict,
  type SubmissionDocLike,
} from "@pairprep/shared/submissions";
import { getSocketServer } from "../events/socketServer.js";
import type { Principal } from "../middleware/identity.js";
import { rootLogger } from "../middleware/logger.js";
import { eventRepo } from "../repos/eventRepo.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomRepo } from "../repos/roomRepo.js";

export interface TargetableSocket {
  data?: {
    principal?: Principal;
  };
  emit(event: string, payload: unknown): unknown;
}

export interface SubmissionSocketServer {
  in(room: string): {
    fetchSockets(): Promise<TargetableSocket[]>;
  };
}

/**
 * STRICT INT-5 per-socket targeted fanout for `submit:result`.
 *
 * SECURITY INVARIANTS:
 * - NEVER calls `io.to(room).emit(...)`.
 * - Fetches live sockets in `room:<roomId>` and re-checks authoritative DB room type,
 *   ban status, kick status, membership, and live role at emission time (closing any
 *   mid-judge demotion, kick, or ban race).
 * - Sends `SubmissionInterviewerDto` ONLY when `room.type === "interview"` AND live DB
 *   `member.role === "interviewer"`; everyone else receives `SubmissionCandidateDto`.
 */
export async function emitSubmissionResultPerSocket(
  roomId: string,
  submissionDoc: SubmissionDocLike,
  socketServerOverride?: SubmissionSocketServer
): Promise<{ interviewerCount: number; candidateCount: number; skippedCount: number }> {
  const io =
    socketServerOverride ??
    (getSocketServer() as unknown as SubmissionSocketServer | undefined);

  if (!io || typeof io.in !== "function") {
    return { interviewerCount: 0, candidateCount: 0, skippedCount: 0 };
  }

  const room = await roomRepo.findById(roomId);
  if (!room || room.status === "deleted") {
    return { interviewerCount: 0, candidateCount: 0, skippedCount: 0 };
  }

  const sockets = await io.in(`room:${roomId}`).fetchSockets();
  if (sockets.length === 0) {
    return { interviewerCount: 0, candidateCount: 0, skippedCount: 0 };
  }

  const candidatePayload = toSubmissionCandidateDto(submissionDoc);
  const interviewerPayload =
    room.type === "interview" ? toSubmissionInterviewerDto(submissionDoc) : null;

  let interviewerCount = 0;
  let candidateCount = 0;
  let skippedCount = 0;

  for (const sock of sockets) {
    const principal = sock.data?.principal;
    if (!principal || !principal.id || !principal.type) {
      skippedCount++;
      continue;
    }

    try {
      const [isBanned, isKicked, member] = await Promise.all([
        roomBanRepo.isBanned(roomId, principal.type, principal.id),
        roomKickRepo.isKicked(roomId, principal.type, principal.id),
        roomMemberRepo.findMember(roomId, principal.id),
      ]);

      if (isBanned || isKicked || !member) {
        skippedCount++;
        continue;
      }

      if (
        room.type === "interview" &&
        member.role === "interviewer" &&
        interviewerPayload !== null
      ) {
        sock.emit(SUBMIT_EVENT_NAMES.RESULT, interviewerPayload);
        interviewerCount++;
      } else {
        sock.emit(SUBMIT_EVENT_NAMES.RESULT, candidatePayload);
        candidateCount++;
      }
    } catch (err) {
      rootLogger.warn(
        {
          roomId,
          errorName: err instanceof Error ? err.name : "UnknownError",
        },
        "Failed per-socket submit:result authorization check; skipping socket"
      );
      skippedCount++;
    }
  }

  return { interviewerCount, candidateCount, skippedCount };
}

/**
 * Appends safe summary metadata to the `events` log (zero code, zero hidden I/O).
 */
export async function appendSubmitEvent(input: {
  roomId: string;
  userId: string;
  submissionId: string;
  verdictSummary: JudgeTestVerdict;
  passedTests: number;
  totalTests: number;
}): Promise<void> {
  try {
    await eventRepo.appendEvent({
      roomId: input.roomId,
      userId: input.userId,
      type: "submit",
      payload: {
        submissionId: input.submissionId,
        verdictSummary: input.verdictSummary,
        passedTests: input.passedTests,
        totalTests: input.totalTests,
      },
    });
  } catch (err) {
    rootLogger.warn(
      {
        roomId: input.roomId,
        submissionId: input.submissionId,
        errorName: err instanceof Error ? err.name : "UnknownError",
      },
      "Failed to append submit event log entry"
    );
  }
}
