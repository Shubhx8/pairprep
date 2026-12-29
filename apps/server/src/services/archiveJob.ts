import { roomRepo } from "../repos/roomRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { runReplayCompactionOnce } from "./replayCompactionService.js";
import { rootLogger } from "../middleware/logger.js";

/**
 * Runs the daily maintenance tasks:
 * 1. Archives rooms idle for >= 30 days.
 * 2. Purges expired guest memberships and conditionally decrements memberCount.
 * 3. Compacts `doc_updates` older than 30 days into crash-safe `kind: "compacted"` snapshots (PRD RP-6).
 */
export async function runArchiveAndPurgeJobOnce(now: Date = new Date()): Promise<{
  archivedCount: number;
  purgedGuestsCount: number;
  compactedRoomsCount: number;
  compactedSnapshotsCount: number;
  compactedUpdatesDeleted: number;
}> {
  try {
    // 1. Rooms idle >= 30 days become archived
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const archivedCount = await roomRepo.archiveInactiveRooms(thirtyDaysAgo);

    // 2. Purge expired guest members using distinct roomId query and atomic per-room decrements
    const purgedGuestsCount = await roomMemberRepo.purgeExpiredGuestMembers(now);

    // 3. Crash-safe 30-day session replay log compaction (one room at a time)
    const compaction = await runReplayCompactionOnce(now);

    rootLogger.info(
      {
        archivedCount,
        purgedGuestsCount,
        compactedRoomsCount: compaction.roomsCompacted,
        compactedSnapshotsCount: compaction.snapshotsCreated,
        compactedUpdatesDeleted: compaction.updatesDeleted,
        skippedOversizeRooms: compaction.skippedOversizeRooms,
      },
      "[ArchiveJob] Inactivity archive, expired guest purge, and replay compaction complete"
    );

    return {
      archivedCount,
      purgedGuestsCount,
      compactedRoomsCount: compaction.roomsCompacted,
      compactedSnapshotsCount: compaction.snapshotsCreated,
      compactedUpdatesDeleted: compaction.updatesDeleted,
    };
  } catch (err) {
    rootLogger.error({ err }, "[ArchiveJob] Error during daily archive and purge run");
    return {
      archivedCount: 0,
      purgedGuestsCount: 0,
      compactedRoomsCount: 0,
      compactedSnapshotsCount: 0,
      compactedUpdatesDeleted: 0,
    };
  }
}

let archiveInterval: NodeJS.Timeout | undefined;

/**
 * Starts the in-process archive and purge schedule (runs on startup and every 24 hours).
 */
export function startArchiveJob(): void {
  // Run on startup
  runArchiveAndPurgeJobOnce().catch((err) => {
    rootLogger.error({ err }, "[ArchiveJob] Startup run failed");
  });

  // Schedule daily interval (24 hours) unreferenced so it does not block process exit
  if (!archiveInterval) {
    archiveInterval = setInterval(
      () => {
        runArchiveAndPurgeJobOnce().catch((err) => {
          rootLogger.error({ err }, "[ArchiveJob] Daily scheduled run failed");
        });
      },
      24 * 60 * 60 * 1000
    );
    archiveInterval.unref();
  }
}

/**
 * Stops the scheduled interval (useful for tests and graceful shutdown).
 */
export function stopArchiveJob(): void {
  if (archiveInterval) {
    clearInterval(archiveInterval);
    archiveInterval = undefined;
  }
}
