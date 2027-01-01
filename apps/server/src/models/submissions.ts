import mongoose, { Schema, Document, Model } from "mongoose";
import {
  JUDGED_BY_VERSION,
  type JudgeTestVerdict,
  type SubmissionStatus,
} from "@pairprep/shared/submissions";

export interface ISubmissionPerTest {
  index: number;
  isHidden: boolean;
  verdict: JudgeTestVerdict;
  timeMs: number;
  memKb?: number;
}

export interface ISubmissionDetail {
  index: number;
  input: string;
  expected: string;
  actual: string;
  stderr: string;
}

export interface ISubmissionSnapshotRef {
  snapshotId?: string;
  docSeq?: number;
}

export interface ISubmission extends Document {
  roomId: string;
  problemId: string;
  userId: string;
  submittedBy: {
    id: string;
    displayName: string;
    type: "user" | "guest";
  };
  language: "python" | "cpp" | "javascript";
  codeHash: string;
  snapshotRef?: ISubmissionSnapshotRef;
  idempotencyKey?: string;
  idempotencyStartedAt?: Date;
  status: SubmissionStatus;
  queuePosition?: number | null;
  totalTests: number;
  passedTests: number;
  verdictSummary?: JudgeTestVerdict | null;
  compileStderr?: string | null;
  totalDurationMs?: number | null;
  compileDurationMs?: number;
  perTest: ISubmissionPerTest[];
  sampleDetails?: ISubmissionDetail[];
  hiddenDetails?: ISubmissionDetail[];
  judgedBy: string;
  ts: Date;
  finishedAt?: Date | null;
}

const SubmissionDetailSubSchema = new Schema<ISubmissionDetail>(
  {
    index: { type: Number, required: true, min: 0 },
    input: { type: String, default: "" },
    expected: { type: String, default: "" },
    actual: { type: String, default: "" },
    stderr: { type: String, default: "" },
  },
  { _id: false }
);

const SubmissionPerTestSubSchema = new Schema<ISubmissionPerTest>(
  {
    index: { type: Number, required: true, min: 0 },
    isHidden: { type: Boolean, required: true },
    verdict: {
      type: String,
      enum: [
        "Accepted",
        "Wrong Answer",
        "Compile Error",
        "Runtime Error",
        "Time Limit",
        "Memory Limit",
        "Output Limit",
        "Internal Error",
      ],
      required: true,
    },
    timeMs: { type: Number, required: true, min: 0 },
    memKb: { type: Number, min: 0 },
  },
  { _id: false }
);

const SubmissionSubmittedBySubSchema = new Schema<ISubmission["submittedBy"]>(
  {
    id: { type: String, required: true },
    displayName: { type: String, required: true },
    type: { type: String, enum: ["user", "guest"], required: true },
  },
  { _id: false }
);

const SubmissionSchema = new Schema<ISubmission>(
  {
    roomId: { type: String, required: true },
    problemId: { type: String, required: true },
    userId: { type: String, required: true },
    submittedBy: {
      type: SubmissionSubmittedBySubSchema,
      required: true,
    },
    language: {
      type: String,
      enum: ["python", "cpp", "javascript"],
      required: true,
    },
    // SHA-256 hex only — full submitted source is never duplicated here (PRD §12).
    codeHash: { type: String, required: true },
    snapshotRef: {
      type: {
        snapshotId: { type: String },
        docSeq: { type: Number },
      },
      _id: false,
    },
    idempotencyKey: { type: String },
    idempotencyStartedAt: { type: Date },
    status: {
      type: String,
      enum: ["queued", "running", "finished"],
      default: "queued",
      required: true,
    },
    queuePosition: { type: Number, default: null },
    totalTests: { type: Number, required: true, min: 0 },
    passedTests: { type: Number, required: true, default: 0, min: 0 },
    verdictSummary: {
      type: String,
      enum: [
        "Accepted",
        "Wrong Answer",
        "Compile Error",
        "Runtime Error",
        "Time Limit",
        "Memory Limit",
        "Output Limit",
        "Internal Error",
      ],
      default: null,
    },
    compileStderr: { type: String, default: null },
    totalDurationMs: { type: Number, default: null },
    compileDurationMs: { type: Number },
    perTest: { type: [SubmissionPerTestSubSchema], default: [] },
    // Visible sample test details only (isHidden === false); safe for candidates & practice rooms.
    sampleDetails: { type: [SubmissionDetailSubSchema], default: [] },
    // Hidden test details (isHidden === true) — persisted ONLY for interview rooms.
    // Excluded by default via `select: false` so accidental queries can never load hidden I/O.
    hiddenDetails: {
      type: [SubmissionDetailSubSchema],
      default: undefined,
      select: false,
    },
    judgedBy: { type: String, required: true, default: JUDGED_BY_VERSION },
    ts: { type: Date, default: Date.now, required: true },
    finishedAt: { type: Date, default: null },
  },
  { collection: "submissions" }
);

// PRD §12: timeline listing, _id-based cursor pagination & user activity/streak lookup
SubmissionSchema.index({ roomId: 1, ts: -1 });
SubmissionSchema.index({ roomId: 1, _id: -1 });
SubmissionSchema.index({ userId: 1, ts: -1 });
// MET-1 (T31): Global 7d/30d verdict distribution & duration p95
SubmissionSchema.index({ ts: -1, status: 1 });

// Lease-scoped uniqueness prevents duplicate writes inside one idempotency lease without
// colliding when a UUID key is reused after idempotency_keys' 24-hour TTL expires.
SubmissionSchema.index(
  { roomId: 1, userId: 1, idempotencyKey: 1, idempotencyStartedAt: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: "string" },
      idempotencyStartedAt: { $type: "date" },
    },
  }
);

export const SubmissionModel: Model<ISubmission> =
  (mongoose.models.Submission as Model<ISubmission>) ||
  mongoose.model<ISubmission>("Submission", SubmissionSchema);
