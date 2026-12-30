import crypto from "node:crypto";
import {
  DocSnapshotModel,
  type DocSnapshotKind,
  type IDocSnapshot,
} from "../models/doc_snapshots.js";

export interface CompactedSnapshotMeta {
  seq: number;
  ts: Date;
  sizeBytes: number;
}

export class DocSnapshotRepo {
  public async createSnapshot(data: {
    roomId: string;
    seq: number;
    state?: Buffer;
    text?: string;
    kind?: DocSnapshotKind;
    ts?: Date;
  }): Promise<IDocSnapshot> {
    const snapshot = new DocSnapshotModel({
      roomId: data.roomId,
      seq: data.seq,
      state: data.state,
      text: data.text,
      kind: data.kind ?? "periodic",
      ts: data.ts ?? new Date(),
    });

    return snapshot.save();
  }

  /** Returns the latest snapshot across ALL kinds (including `compacted`). */
  public async getLatestSnapshot(roomId: string): Promise<IDocSnapshot | null> {
    return DocSnapshotModel.findOne({ roomId }).sort({ seq: -1, ts: -1, _id: -1 }).exec();
  }

  /** Returns the initial `seq: 0` starter snapshot if one exists for the room. */
  public async getInitialSnapshot(roomId: string): Promise<IDocSnapshot | null> {
    return DocSnapshotModel.findOne({ roomId, seq: 0 }).sort({ ts: -1, _id: -1 }).exec();
  }

  public async getLatestCompactedSnapshot(roomId: string): Promise<IDocSnapshot | null> {
    return DocSnapshotModel.findOne({ roomId, kind: "compacted" })
      .sort({ seq: -1, ts: -1, _id: -1 })
      .exec();
  }

  public async getCompactedSnapshotBySeq(
    roomId: string,
    seq: number
  ): Promise<IDocSnapshot | null> {
    return DocSnapshotModel.findOne({ roomId, kind: "compacted", seq })
      .sort({ ts: -1, _id: -1 })
      .exec();
  }

  public async getCompactedSnapshotsMeta(
    roomId: string
  ): Promise<CompactedSnapshotMeta[]> {
    const rows = await DocSnapshotModel.find({ roomId, kind: "compacted" })
      .sort({ seq: 1, ts: 1, _id: 1 })
      .select("seq ts state")
      .lean()
      .exec();

    const bySeq = new Map<number, CompactedSnapshotMeta>();
    for (const row of rows) {
      const sizeBytes =
        row.state instanceof Buffer
          ? row.state.length
          : row.state && "buffer" in row.state
            ? (row.state as { buffer: ArrayBuffer }).buffer.byteLength
            : 0;
      bySeq.set(row.seq, {
        seq: row.seq,
        ts: row.ts instanceof Date ? row.ts : new Date(row.ts),
        sizeBytes,
      });
    }
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  }

  /** Read-back integrity verification used before deleting superseded updates (RP-6). */
  public async verifySnapshotById(
    snapshotId: unknown,
    expectedRoomId: string,
    expectedSeq: number,
    expectedBytes: number,
    expectedSha256: string
  ): Promise<boolean> {
    const doc = await DocSnapshotModel.findById(snapshotId).exec();
    if (!doc) return false;
    if (doc.roomId !== expectedRoomId || doc.seq !== expectedSeq) return false;
    if (doc.kind !== "compacted" || !doc.state) return false;
    const buf = Buffer.isBuffer(doc.state) ? doc.state : Buffer.from(doc.state);
    if (buf.length !== expectedBytes) return false;
    const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
    return actualSha === expectedSha256;
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const result = await DocSnapshotModel.deleteMany({ roomId }).exec();
    return result.deletedCount || 0;
  }
}

export const docSnapshotRepo = new DocSnapshotRepo();
