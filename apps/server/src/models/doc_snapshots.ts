import mongoose, { Schema, Document, Model } from "mongoose";

export type DocSnapshotKind = "periodic" | "final" | "compacted";

export interface IDocSnapshot extends Document {
  roomId: string;
  seq: number;
  ts: Date;
  state?: Buffer;
  text?: string;
  kind?: DocSnapshotKind;
}

const DocSnapshotSchema = new Schema<IDocSnapshot>(
  {
    roomId: { type: String, required: true },
    seq: { type: Number, required: true },
    ts: { type: Date, default: Date.now },
    state: { type: Buffer },
    text: { type: String },
    kind: {
      type: String,
      enum: ["periodic", "final", "compacted"],
      default: "periodic",
    },
  },
  { collection: "doc_snapshots" }
);

// PRD Section 12: Index on roomId plus seq descending for fast latest snapshot retrieval
DocSnapshotSchema.index({ roomId: 1, seq: -1 });
// T24 RP-6: Index on roomId, kind, seq for compacted checkpoint listing & lookup
DocSnapshotSchema.index({ roomId: 1, kind: 1, seq: 1 });

export const DocSnapshotModel: Model<IDocSnapshot> =
  (mongoose.models.DocSnapshot as Model<IDocSnapshot>) ||
  mongoose.model<IDocSnapshot>("DocSnapshot", DocSnapshotSchema);
