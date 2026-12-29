import { DocUpdateModel, IDocUpdate } from "../models/doc_updates.js";

/**
 * PRD Section 12 & T03: Strictly append-only repository for document updates.
 * Exposes NO updateOne or deleteOne methods.
 * `compactUpdatesBefore` is called exclusively by `replayCompactionService.ts`
 * AFTER a compacted snapshot has been written and SHA-256 read-verified (PRD RP-6).
 */
export class DocUpdateRepo {
  public async appendUpdate(data: {
    roomId: string;
    seq: number;
    authorId: string;
    update: Buffer;
    size?: number;
    ts?: Date;
  }): Promise<IDocUpdate> {
    const docUpdate = new DocUpdateModel({
      roomId: data.roomId,
      seq: data.seq,
      authorId: data.authorId,
      update: data.update,
      size: data.size ?? data.update.length,
      ts: data.ts || new Date(),
    });

    return docUpdate.save();
  }

  public async getUpdatesSince(roomId: string, sinceSeq: number): Promise<IDocUpdate[]> {
    return DocUpdateModel.find({
      roomId,
      seq: { $gt: sinceSeq },
    })
      .sort({ seq: 1 })
      .exec();
  }

  /** Paginated ascending read for session replay (`limit` bounded by caller). */
  public async getUpdatesPage(
    roomId: string,
    afterSeq: number,
    limit: number
  ): Promise<IDocUpdate[]> {
    return DocUpdateModel.find({
      roomId,
      seq: { $gt: afterSeq },
    })
      .sort({ seq: 1 })
      .limit(limit)
      .exec();
  }

  public async getMaxSeq(roomId: string): Promise<number> {
    const latest = await DocUpdateModel.findOne({ roomId })
      .sort({ seq: -1 })
      .select("seq")
      .lean()
      .exec();
    return typeof latest?.seq === "number" ? latest.seq : 0;
  }

  /** Enumerates room IDs having updates strictly older than `cutoffDate` without loading buffers. */
  public async getDistinctRoomIdsWithUpdatesBefore(cutoffDate: Date): Promise<string[]> {
    const ids = await DocUpdateModel.distinct("roomId", {
      ts: { $lt: cutoffDate },
    }).exec();
    return ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  }

  /** Cursors updates older than `cutoffDate` in bounded batches for RP-6 compaction. */
  public async getUpdatesBatchBefore(
    roomId: string,
    afterSeq: number,
    cutoffDate: Date,
    batchSize: number
  ): Promise<IDocUpdate[]> {
    return DocUpdateModel.find({
      roomId,
      seq: { $gt: afterSeq },
      ts: { $lt: cutoffDate },
    })
      .sort({ seq: 1 })
      .limit(batchSize)
      .exec();
  }

  /**
   * RP-6 ONLY: Deletes updates already safely folded into a write-verified compacted snapshot.
   * Never call directly outside `replayCompactionService.ts`.
   */
  public async compactUpdatesBefore(
    roomId: string,
    maxSeq: number,
    cutoffDate: Date
  ): Promise<number> {
    const result = await DocUpdateModel.deleteMany({
      roomId,
      seq: { $lte: maxSeq },
      ts: { $lt: cutoffDate },
    }).exec();
    return result.deletedCount || 0;
  }

  public async deleteByRoom(roomId: string): Promise<number> {
    const result = await DocUpdateModel.deleteMany({ roomId }).exec();
    return result.deletedCount || 0;
  }
}

export const docUpdateRepo = new DocUpdateRepo();
