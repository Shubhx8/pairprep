import mongoose, { Schema, Document, Model } from "mongoose";
import type {
  ExecutionMode,
  JudgeCompareMode,
  JudgeValueType,
  ProblemParamMeta,
} from "@pairprep/shared/judge";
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
  category?: string;
  tracks?: string[];
  roadmapOrder?: number;
  samples: ProblemSample[];
  starterCode: ProblemStarterCode;
  executionMode: ExecutionMode;
  entrypoint?: string;
  paramMeta?: ProblemParamMeta[];
  returnType?: JudgeValueType;
  mutateParamIndex?: number;
  compareMode?: JudgeCompareMode;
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
    input: { type: String, default: "" },
    expected: { type: String, default: "" },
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

const ParamMetaSubSchema = new Schema<ProblemParamMeta>(
  {
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: [
        "int",
        "long",
        "double",
        "bool",
        "string",
        "int[]",
        "string[]",
        "string[][]",
        "int[][]",
        "char[][]",
        "ListNode",
        "TreeNode",
      ],
      required: true,
    },
  },
  { _id: false }
);

const ProblemSchema = new Schema<IProblem>(
  {
    slug: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    statementMd: { type: String, required: true },
    constraintsMd: { type: String, default: "" },
    difficulty: {
      type: String,
      enum: ["easy", "medium", "hard"],
      required: true,
    },
    topics: { type: [String], required: true, default: [] },
    category: { type: String, trim: true, maxlength: 48 },
    tracks: { type: [String], default: undefined },
    roadmapOrder: { type: Number, min: 1, max: 10_000 },
    samples: { type: [SampleSubSchema], required: true, default: [] },
    starterCode: { type: StarterCodeSubSchema, required: true },
    executionMode: {
      type: String,
      enum: ["stdio", "function"],
      default: "stdio",
      required: true,
    },
    entrypoint: { type: String },
    paramMeta: { type: [ParamMetaSubSchema], default: undefined },
    returnType: {
      type: String,
      enum: [
        "int",
        "long",
        "double",
        "bool",
        "string",
        "int[]",
        "string[]",
        "string[][]",
        "int[][]",
        "char[][]",
        "ListNode",
        "TreeNode",
        "void",
      ],
    },
    mutateParamIndex: { type: Number, min: 0 },
    compareMode: {
      type: String,
      enum: [
        "exact",
        "unordered_array",
        "unordered_outer_array",
        "unordered_nested_array",
        "float_1e5",
      ],
      default: "exact",
    },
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
ProblemSchema.index({ tracks: 1, category: 1, roadmapOrder: 1 });
ProblemSchema.index({ ownerId: 1, createdAt: -1 });

export const ProblemModel: Model<IProblem> =
  (mongoose.models.Problem as Model<IProblem>) ||
  mongoose.model<IProblem>("Problem", ProblemSchema);
