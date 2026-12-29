import {
  computeAverageScore,
  type ScorecardDto,
  type ScorecardScores,
} from "@pairprep/shared/scorecard";
import { ScorecardModel, type IScorecard } from "../models/scorecards.js";

export interface UpsertScorecardInput {
  roomId: string;
  interviewerId: string;
  candidateId?: string | null;
  scores?: ScorecardScores;
  comments?: string;
  expectedVersion?: number;
}

export type UpsertScorecardResult =
  { status: "ok"; doc: IScorecard } | { status: "conflict"; currentVersion: number };

export function toScorecardDto(doc: IScorecard): ScorecardDto {
  const scores: ScorecardScores = {
    ...(typeof doc.scores?.problemSolving === "number"
      ? { problemSolving: doc.scores.problemSolving }
      : {}),
    ...(typeof doc.scores?.codeQuality === "number"
      ? { codeQuality: doc.scores.codeQuality }
      : {}),
    ...(typeof doc.scores?.communication === "number"
      ? { communication: doc.scores.communication }
      : {}),
    ...(typeof doc.scores?.edgeCases === "number"
      ? { edgeCases: doc.scores.edgeCases }
      : {}),
  };
  const { averageScore, ratedCount } = computeAverageScore(scores);
  return {
    scores,
    comments: typeof doc.comments === "string" ? doc.comments : "",
    version: typeof doc.version === "number" ? doc.version : 1,
    averageScore,
    ratedCount,
    submittedAt: doc.submittedAt ? doc.submittedAt.toISOString() : null,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  };
}

function buildSetFields(input: UpsertScorecardInput, now: Date): Record<string, unknown> {
  const setFields: Record<string, unknown> = { updatedAt: now };
  if (input.candidateId !== undefined) {
    setFields["candidateId"] = input.candidateId;
  }
  if (input.comments !== undefined) {
    setFields["comments"] = input.comments;
  }
  if (input.scores) {
    if (input.scores.problemSolving !== undefined) {
      setFields["scores.problemSolving"] = input.scores.problemSolving;
    }
    if (input.scores.codeQuality !== undefined) {
      setFields["scores.codeQuality"] = input.scores.codeQuality;
    }
    if (input.scores.communication !== undefined) {
      setFields["scores.communication"] = input.scores.communication;
    }
    if (input.scores.edgeCases !== undefined) {
      setFields["scores.edgeCases"] = input.scores.edgeCases;
    }
  }
  return setFields;
}

export class ScorecardRepo {
  public async findByRoomId(roomId: string): Promise<IScorecard | null> {
    return ScorecardModel.findOne({ roomId }).lean<IScorecard | null>().exec();
  }

  public async findActiveByShareTokenHash(
    shareTokenHash: string
  ): Promise<IScorecard | null> {
    return ScorecardModel.findOne({
      shareTokenHash,
      shareRevokedAt: null,
    })
      .lean<IScorecard | null>()
      .exec();
  }

  public async hasActiveShareTokenForRoom(
    roomId: string,
    shareTokenHash: string
  ): Promise<boolean> {
    const found = await ScorecardModel.findOne({
      roomId,
      shareTokenHash,
      shareRevokedAt: null,
    })
      .select("_id")
      .lean()
      .exec();
    return found !== null;
  }

  public async upsertScorecard(
    input: UpsertScorecardInput
  ): Promise<UpsertScorecardResult> {
    const now = new Date();
    const setFields = buildSetFields(input, now);

    if (input.expectedVersion !== undefined) {
      if (input.expectedVersion === 0) {
        try {
          const created = await ScorecardModel.create({
            roomId: input.roomId,
            interviewerId: input.interviewerId,
            candidateId: input.candidateId ?? null,
            scores: input.scores ?? {},
            comments: input.comments ?? "",
            version: 1,
            updatedAt: now,
          });
          return { status: "ok", doc: created };
        } catch (err: unknown) {
          const code =
            err && typeof err === "object" && "code" in err
              ? (err as { code?: number }).code
              : undefined;
          if (code === 11000) {
            const existing = await this.findByRoomId(input.roomId);
            return {
              status: "conflict",
              currentVersion: existing?.version ?? 1,
            };
          }
          throw err;
        }
      }

      const updated = await ScorecardModel.findOneAndUpdate(
        { roomId: input.roomId, version: input.expectedVersion },
        { $set: setFields, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
        .lean<IScorecard | null>()
        .exec();

      if (updated) {
        return { status: "ok", doc: updated };
      }

      const existing = await this.findByRoomId(input.roomId);
      return {
        status: "conflict",
        currentVersion: existing?.version ?? 0,
      };
    }

    const doc = await ScorecardModel.findOneAndUpdate(
      { roomId: input.roomId },
      {
        $set: setFields,
        $setOnInsert: {
          roomId: input.roomId,
          interviewerId: input.interviewerId,
        },
        $inc: { version: 1 },
      },
      { upsert: true, returnDocument: "after" }
    )
      .lean<IScorecard>()
      .exec();

    return { status: "ok", doc };
  }

  public async setShareTokenHash(
    roomId: string,
    interviewerId: string,
    shareTokenHash: string,
    now = new Date()
  ): Promise<IScorecard> {
    return ScorecardModel.findOneAndUpdate(
      { roomId },
      {
        $set: {
          shareTokenHash,
          shareCreatedAt: now,
          shareRevokedAt: null,
          updatedAt: now,
        },
        $setOnInsert: {
          roomId,
          interviewerId,
          comments: "",
          scores: {},
          version: 1,
        },
      },
      { upsert: true, returnDocument: "after" }
    )
      .lean<IScorecard>()
      .exec();
  }

  public async revokeShareToken(roomId: string, now = new Date()): Promise<boolean> {
    const res = await ScorecardModel.updateOne(
      { roomId },
      {
        $set: {
          shareTokenHash: null,
          shareRevokedAt: now,
          updatedAt: now,
        },
      }
    ).exec();
    return (res.matchedCount ?? 0) > 0;
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const res = await ScorecardModel.deleteMany({ roomId }).exec();
    return res.deletedCount ?? 0;
  }
}

export const scorecardRepo = new ScorecardRepo();
