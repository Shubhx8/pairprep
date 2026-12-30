import crypto from "node:crypto";
import * as Y from "yjs";
import {
  REPLAY_COMPACTION_BATCH_SIZE,
  REPLAY_COMPACTION_BUCKET_MS,
  REPLAY_COMPACTION_DAYS,
  REPLAY_MAX_SNAPSHOT_BYTES,
} from "@pairprep/shared/replay";
import { docUpdateRepo } from "../repos/docUpdateRepo.js";
import { docSnapshotRepo } from "../repos/docSnapshotRepo.js";
import { extractCanonicalDocText } from "../sync/persistence.js";
import { rootLogger } from "../middleware/logger.js";

export interface ReplayCompactionResult {
  roomsInspected: number;
  roomsCompacted: number;
  snapshotsCreated: number;
  updatesDeleted: number;
  skippedOversizeRooms: number;
}

export interface ReplayCompactionHooks {
  /** Optional crash-injection hook for automated RP-6 recovery tests. */
  afterSnapshotVerified?: (info: {
    roomId: string;
    seq: number;
    snapshotId: unknown;
  }) => Promise<void> | void;
}

function getBucketKey(ts: Date): number {
  return Math.floor(ts.getTime() / REPLAY_COMPACTION_BUCKET_MS);
}

/**
 * Crash-safe 30-day compaction for `doc_updates` (PRD RP-6):
 * 1. Processes strictly ONE room at a time with bounded 250-doc update batches.
 * 2. Cleans up any prior crash gap where `latestCompacted` was already written before delete.
 * 3. Flushes 5-minute buckets ONLY when the next update crosses into a new bucket (or EOF).
 * 4. Writes & SHA-256 read-verifies each `kind: "compacted"` snapshot BEFORE deleting updates.
 * 5. Never touches `client_map` so `ATTR-6` authorship survives compacted ranges indefinitely.
 */
export async function runReplayCompactionOnce(
  now: Date = new Date(),
  hooks: ReplayCompactionHooks = {}
): Promise<ReplayCompactionResult> {
  const cutoffDate = new Date(
    now.getTime() - REPLAY_COMPACTION_DAYS * 24 * 60 * 60 * 1000
  );
  const result: ReplayCompactionResult = {
    roomsInspected: 0,
    roomsCompacted: 0,
    snapshotsCreated: 0,
    updatesDeleted: 0,
    skippedOversizeRooms: 0,
  };

  const candidateRoomIds =
    await docUpdateRepo.getDistinctRoomIdsWithUpdatesBefore(cutoffDate);

  for (const roomId of candidateRoomIds) {
    result.roomsInspected++;
    try {
      const roomRes = await compactSingleRoom(roomId, cutoffDate, hooks);
      if (roomRes.skippedOversize) {
        result.skippedOversizeRooms++;
      } else if (roomRes.snapshotsCreated > 0 || roomRes.updatesDeleted > 0) {
        result.roomsCompacted++;
        result.snapshotsCreated += roomRes.snapshotsCreated;
        result.updatesDeleted += roomRes.updatesDeleted;
      }
    } catch (err) {
      rootLogger.warn(
        {
          roomId,
          errorName: err instanceof Error ? err.name : "Error",
        },
        "[ReplayCompaction] Room compaction failed safely without deleting unverified updates"
      );
    }
  }

  return result;
}

async function compactSingleRoom(
  roomId: string,
  cutoffDate: Date,
  hooks: ReplayCompactionHooks
): Promise<{
  snapshotsCreated: number;
  updatesDeleted: number;
  skippedOversize: boolean;
}> {
  let snapshotsCreated = 0;
  let updatesDeleted = 0;

  // Step 1: If a prior run crashed after writing/verifying a compacted snapshot and before
  // deleting its covered updates, clean those up FIRST before advancing `afterSeq`.
  const latestCompacted = await docSnapshotRepo.getLatestCompactedSnapshot(roomId);
  let afterSeq = 0;

  const ydoc = new Y.Doc();
  try {
    if (latestCompacted?.state && latestCompacted.state.length > 0) {
      const buf = Buffer.isBuffer(latestCompacted.state)
        ? latestCompacted.state
        : Buffer.from(latestCompacted.state);
      Y.applyUpdate(ydoc, buf);
      afterSeq = latestCompacted.seq;
      const cleaned = await docUpdateRepo.compactUpdatesBefore(
        roomId,
        latestCompacted.seq,
        cutoffDate
      );
      updatesDeleted += cleaned;
    } else {
      // Seed from initial seq:0 starter snapshot (if any) so compacted snapshots preserve
      // roomConfig.activeProblemId and SYSTEM_ACTOR_ID starter buffers.
      const initialSnap = await docSnapshotRepo.getInitialSnapshot(roomId);
      if (initialSnap?.state && initialSnap.state.length > 0) {
        const buf = Buffer.isBuffer(initialSnap.state)
          ? initialSnap.state
          : Buffer.from(initialSnap.state);
        Y.applyUpdate(ydoc, buf);
      }
    }

    // Track active 5-minute bucket across 250-doc batches (never flush mid-bucket!)
    let activeBucketKey: number | null = null;
    let activeBucketMaxSeq = afterSeq;
    let activeBucketTs: Date | null = null;

    const flushActiveBucket = async (): Promise<boolean> => {
      if (activeBucketKey === null || activeBucketTs === null) return true;
      const encoded = Y.encodeStateAsUpdate(ydoc);
      if (encoded.byteLength > REPLAY_MAX_SNAPSHOT_BYTES) {
        rootLogger.warn(
          {
            roomId,
            seq: activeBucketMaxSeq,
            bytes: encoded.byteLength,
            maxBytes: REPLAY_MAX_SNAPSHOT_BYTES,
          },
          "[ReplayCompaction] Snapshot exceeded 8 MiB safety guard; skipping deletion"
        );
        return false;
      }

      const stateBuf = Buffer.from(encoded);
      const expectedSha256 = crypto.createHash("sha256").update(stateBuf).digest("hex");

      // Idempotency: reuse an existing verified compacted snapshot at the exact same seq
      const existing = await docSnapshotRepo.getCompactedSnapshotBySeq(
        roomId,
        activeBucketMaxSeq
      );
      let snapshotId: unknown;
      let alreadyExisted = false;
      if (
        existing &&
        (await docSnapshotRepo.verifySnapshotById(
          existing._id,
          roomId,
          activeBucketMaxSeq,
          stateBuf.length,
          expectedSha256
        ))
      ) {
        snapshotId = existing._id;
        alreadyExisted = true;
      } else {
        const text = extractCanonicalDocText(ydoc);
        const saved = await docSnapshotRepo.createSnapshot({
          roomId,
          seq: activeBucketMaxSeq,
          state: stateBuf,
          text,
          kind: "compacted",
          ts: activeBucketTs,
        });
        snapshotId = saved._id;
        const verified = await docSnapshotRepo.verifySnapshotById(
          snapshotId,
          roomId,
          activeBucketMaxSeq,
          stateBuf.length,
          expectedSha256
        );
        if (!verified) {
          rootLogger.error(
            { roomId, seq: activeBucketMaxSeq },
            "[ReplayCompaction] Read-back SHA-256 verification failed; aborting deletion"
          );
          return false;
        }
        snapshotsCreated++;
      }

      if (hooks.afterSnapshotVerified) {
        await hooks.afterSnapshotVerified({
          roomId,
          seq: activeBucketMaxSeq,
          snapshotId,
        });
      }

      // Delete covered updates ONLY after write + SHA-256 read verification succeeds
      const deleted = await docUpdateRepo.compactUpdatesBefore(
        roomId,
        activeBucketMaxSeq,
        cutoffDate
      );
      updatesDeleted += deleted;

      if (!alreadyExisted || deleted > 0) {
        rootLogger.info(
          { roomId, seq: activeBucketMaxSeq, deleted, bytes: stateBuf.length },
          "[ReplayCompaction] Compacted 5-minute bucket safely"
        );
      }

      activeBucketKey = null;
      activeBucketTs = null;
      return true;
    };

    while (true) {
      const batch = await docUpdateRepo.getUpdatesBatchBefore(
        roomId,
        afterSeq,
        cutoffDate,
        REPLAY_COMPACTION_BATCH_SIZE
      );
      if (batch.length === 0) break;

      for (const row of batch) {
        const rowTs = row.ts instanceof Date ? row.ts : new Date(row.ts);
        const bucketKey = getBucketKey(rowTs);

        if (activeBucketKey !== null && bucketKey !== activeBucketKey) {
          const ok = await flushActiveBucket();
          if (!ok) {
            return { snapshotsCreated, updatesDeleted, skippedOversize: true };
          }
        }

        if (row.update && row.update.length > 0) {
          const buf = Buffer.isBuffer(row.update) ? row.update : Buffer.from(row.update);
          Y.applyUpdate(ydoc, buf);
        }
        activeBucketKey = bucketKey;
        activeBucketMaxSeq = row.seq;
        activeBucketTs = rowTs;
        afterSeq = row.seq;
      }

      if (batch.length < REPLAY_COMPACTION_BATCH_SIZE) break;
    }

    // Flush the final open bucket at EOF for `ts < cutoffDate`
    if (activeBucketKey !== null) {
      const ok = await flushActiveBucket();
      if (!ok) {
        return { snapshotsCreated, updatesDeleted, skippedOversize: true };
      }
    }

    return { snapshotsCreated, updatesDeleted, skippedOversize: false };
  } finally {
    ydoc.destroy();
  }
}
