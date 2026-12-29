import {
  CandidateReflectionModel,
  type ICandidateReflection,
} from "../models/candidate_reflections.js";
import type { ReflectionDto } from "@pairprep/shared/scorecard";

export function toReflectionDto(doc: ICandidateReflection): ReflectionDto {
  return {
    notes: typeof doc.notes === "string" ? doc.notes : "",
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  };
}

export class CandidateReflectionRepo {
  public async findByRoomAndCandidate(
    roomId: string,
    candidateMemberId: string
  ): Promise<ICandidateReflection | null> {
    return CandidateReflectionModel.findOne({ roomId, candidateMemberId })
      .lean<ICandidateReflection | null>()
      .exec();
  }

  public async upsert(
    roomId: string,
    candidateMemberId: string,
    notes: string,
    now = new Date()
  ): Promise<ICandidateReflection> {
    return CandidateReflectionModel.findOneAndUpdate(
      { roomId, candidateMemberId },
      {
        $set: { notes, updatedAt: now },
        $setOnInsert: { roomId, candidateMemberId },
      },
      { upsert: true, returnDocument: "after" }
    )
      .lean<ICandidateReflection>()
      .exec();
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const res = await CandidateReflectionModel.deleteMany({ roomId }).exec();
    return res.deletedCount ?? 0;
  }
}

export const candidateReflectionRepo = new CandidateReflectionRepo();
