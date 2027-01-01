import mongoose, { Schema, Document, Model } from "mongoose";

export type RoomTimerState = "idle" | "running" | "paused" | "expired" | "stopped";

export interface IRoomSettings {
  autocompleteEnabled?: boolean;
  candidateCanEdit?: boolean;
  candidateReady?: boolean;
  [key: string]: unknown;
}

const RoomSettingsSchema = new Schema<IRoomSettings>(
  {
    autocompleteEnabled: { type: Boolean, default: true },
    candidateCanEdit: { type: Boolean, default: true },
    candidateReady: { type: Boolean, default: false },
  },
  { _id: false, strict: false }
);

export interface IRoom extends Document {
  id: string;
  slug: string;
  title: string;
  type: "practice" | "interview";
  ownerId: string;
  language: "python" | "cpp" | "javascript";
  status: "open" | "live" | "ended" | "archived" | "deleted";
  settings: IRoomSettings;
  problemId?: string;
  timeLimitSec?: number;
  timerState?: RoomTimerState;
  timerEndsAt?: Date | null;
  timerRemainingMs?: number;
  timerPausedAt?: Date | null;
  memberCount: number;
  memberCountUpdatedAt: Date;
  lastActivityAt: Date;
  messageSeq?: number;
  idempotencyKey?: string;
  statusOpId?: string;
  deletionOpId?: string;
  deletedAt?: Date;
  lastRemovedMember?: { memberDocId: string; opId: string };
  removedMembers?: { memberDocId: string; opId: string; removedAt: Date }[];
  bannedMemberIds?: string[];
  appliedOpIds?: string[];
  version?: number;
  startedAt?: Date;
  endedAt?: Date;
  createdAt: Date;
}

const RoomSchema = new Schema<IRoom>(
  {
    slug: { type: String, required: true },
    title: { type: String, required: true, trim: true },
    type: { type: String, enum: ["practice", "interview"], default: "practice" },
    ownerId: { type: String, required: true },
    language: {
      type: String,
      enum: ["python", "cpp", "javascript"],
      default: "python",
    },
    status: {
      type: String,
      enum: ["open", "live", "ended", "archived", "deleted"],
      default: "open",
    },
    settings: { type: RoomSettingsSchema, default: () => ({}) },
    problemId: { type: String },
    timeLimitSec: { type: Number },
    timerState: {
      type: String,
      enum: ["idle", "running", "paused", "expired", "stopped"],
    },
    timerEndsAt: { type: Date, default: null },
    timerRemainingMs: { type: Number, min: 0 },
    timerPausedAt: { type: Date, default: null },
    memberCount: { type: Number, default: 1, min: 1, max: 6 },
    memberCountUpdatedAt: { type: Date, default: Date.now },
    lastActivityAt: { type: Date, default: Date.now },
    messageSeq: { type: Number, default: 0, min: 0 },
    idempotencyKey: { type: String },
    statusOpId: { type: String },
    deletionOpId: { type: String },
    deletedAt: { type: Date },
    lastRemovedMember: { type: Schema.Types.Mixed },
    removedMembers: {
      type: [
        {
          memberDocId: { type: String, required: true },
          opId: { type: String, required: true },
          removedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    bannedMemberIds: { type: [String], default: [] },
    appliedOpIds: { type: [String], default: [] },
    version: { type: Number, default: 0 },
    startedAt: { type: Date },
    endedAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: "rooms" }
);

// PRD Section 12 & T05: Indexes
RoomSchema.index({ slug: 1 }, { unique: true });
RoomSchema.index({ ownerId: 1, createdAt: -1 });
RoomSchema.index({ lastActivityAt: 1 });
// MET-1 (T31): Indexed 7d/30d daily room buckets & completed interview duration queries
RoomSchema.index({ createdAt: 1, type: 1 });
RoomSchema.index({ type: 1, status: 1, endedAt: 1 });
RoomSchema.index(
  { type: 1, status: 1, timerState: 1, timerEndsAt: 1 },
  {
    partialFilterExpression: {
      type: "interview",
      status: "live",
      timerState: "running",
    },
  }
);
RoomSchema.index(
  { ownerId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export const RoomModel: Model<IRoom> =
  (mongoose.models.Room as Model<IRoom>) || mongoose.model<IRoom>("Room", RoomSchema);
