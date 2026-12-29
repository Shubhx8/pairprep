import mongoose, { Schema, Document, Model } from "mongoose";
import type { ScorecardScores } from "@pairprep/shared/scorecard";

export interface IScorecard extends Document {
  roomId: string;
  interviewerId: string;
  candidateId?: string | null;
  scores: ScorecardScores;
  comments: string;
  version: number;
  shareTokenHash?: string | null;
  shareCreatedAt?: Date | null;
  shareRevokedAt?: Date | null;
  submittedAt?: Date | null;
  updatedAt: Date;
}

const ScorecardScoresSubSchema = new Schema<ScorecardScores>(
  {
    problemSolving: { type: Number, min: 1, max: 5 },
    codeQuality: { type: Number, min: 1, max: 5 },
    communication: { type: Number, min: 1, max: 5 },
    edgeCases: { type: Number, min: 1, max: 5 },
  },
  { _id: false }
);

const ScorecardSchema = new Schema<IScorecard>(
  {
    roomId: { type: String, required: true },
    interviewerId: { type: String, required: true },
    candidateId: { type: String, default: null },
    scores: { type: ScorecardScoresSubSchema, default: () => ({}) },
    comments: { type: String, default: "", maxlength: 8000 },
    version: { type: Number, default: 1, min: 1 },
    shareTokenHash: { type: String, default: null },
    shareCreatedAt: { type: Date, default: null },
    shareRevokedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "scorecards" }
);

ScorecardSchema.index({ roomId: 1 }, { unique: true });
ScorecardSchema.index(
  { shareTokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { shareTokenHash: { $type: "string" } },
  }
);

export const ScorecardModel: Model<IScorecard> =
  (mongoose.models.Scorecard as Model<IScorecard>) ||
  mongoose.model<IScorecard>("Scorecard", ScorecardSchema);
