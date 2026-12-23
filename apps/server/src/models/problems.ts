import mongoose, { Schema, Document, Model } from "mongoose";
import type {
  ProblemDifficulty,
  ProblemSample,
  ProblemStarterCode,
  ProblemVisibility,
} from "@pairprep/shared/problems";

/**
 * PRD §12 & T18: Candidate-safe problem metadata, statement, visible samples, and starter code.
 * Hidden test inputs/expected outputs and reference solutions are NEVER stored in this collection.
 */
export interface IProblem extends Document {
  id: string;
  slug: string;
  title: string;
  statementMd: string;
  constraintsMd: string;
  difficulty: ProblemDifficulty;
  topics: string[];
  samples: ProblemSample[];
  starterCode: ProblemStarterCode;
  source: string;
  license: string;
  ownerId: string | null;
  visibility: ProblemVisibility;
  testCount: number;
  hiddenTestCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const SampleSubSchema = new Schema<ProblemSample>(
  {
    input: { type: String, required: true },
    expected: { type: String, required: true },
    explanation: { type: String },
  },
  { _id: false }
);

const StarterCodeSubSchema = new Schema<ProblemStarterCode>(
  {
    python: { type: String, required: true },
    cpp: { type: String, required: true },
    javascript: { type: String, required: true },
  },
  { _id: false }
);

const ProblemSchema = new Schema<IProblem>(
  {
    slug: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    statementMd: { type: String, required: true },
    constraintsMd: { type: String, required: true },
    difficulty: {
      type: String,
      enum: ["easy", "medium", "hard"],
      required: true,
    },
    topics: { type: [String], required: true, default: [] },
    samples: { type: [SampleSubSchema], required: true, default: [] },
    starterCode: { type: StarterCodeSubSchema, required: true },
    source: { type: String, required: true, trim: true },
    license: { type: String, required: true, trim: true },
    ownerId: { type: String, default: null },
    visibility: {
      type: String,
      enum: ["bank", "private"],
      required: true,
      default: "bank",
    },
    testCount: { type: Number, required: true, min: 0, default: 0 },
    hiddenTestCount: { type: Number, required: true, min: 0, default: 0 },
  },
  { collection: "problems", timestamps: true }
);

// PRD §12 & T18: Indexes for unique slugs, filtered bank listing, topics, and private ownership
ProblemSchema.index({ slug: 1 }, { unique: true });
ProblemSchema.index({ visibility: 1, difficulty: 1, _id: 1 });
ProblemSchema.index({ topics: 1 });
ProblemSchema.index({ ownerId: 1, createdAt: -1 });

export const ProblemModel: Model<IProblem> =
  (mongoose.models.Problem as Model<IProblem>) ||
  mongoose.model<IProblem>("Problem", ProblemSchema);
