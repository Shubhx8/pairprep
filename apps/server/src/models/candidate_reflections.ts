import mongoose, { Schema, Document, Model } from "mongoose";

export interface ICandidateReflection extends Document {
  roomId: string;
  candidateMemberId: string;
  notes: string;
  updatedAt: Date;
}

const CandidateReflectionSchema = new Schema<ICandidateReflection>(
  {
    roomId: { type: String, required: true },
    candidateMemberId: { type: String, required: true },
    notes: { type: String, default: "", maxlength: 8000 },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "candidate_reflections" }
);

CandidateReflectionSchema.index({ roomId: 1, candidateMemberId: 1 }, { unique: true });

export const CandidateReflectionModel: Model<ICandidateReflection> =
  (mongoose.models.CandidateReflection as Model<ICandidateReflection>) ||
  mongoose.model<ICandidateReflection>("CandidateReflection", CandidateReflectionSchema);
