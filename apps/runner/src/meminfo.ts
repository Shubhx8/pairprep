import { readFile } from "node:fs/promises";
import { RUN_BUSY_HEADROOM_MB } from "@pairprep/shared";

export interface MemoryAdmissionResult {
  allowed: boolean;
  memAvailableMb: number | null;
  requiredMb: number;
}

/**
 * Parses MemAvailable (in MiB) directly from Linux /proc/meminfo contents.
 */
export function parseProcMemAvailableMb(contents: string): number | null {
  const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(contents);
  if (!match || !match[1]) {
    return null;
  }
  const kb = Number.parseInt(match[1], 10);
  if (!Number.isFinite(kb)) {
    return null;
  }
  return Math.floor(kb / 1024);
}

/**
 * Reads host MemAvailable strictly from /proc/meminfo (never os.freemem()) and
 * rejects when available memory is below runMemoryMb + 120 MiB.
 */
export async function checkMemoryAdmission(
  runMemoryMb: number,
  options: {
    meminfoPath?: string;
    platform?: NodeJS.Platform;
  } = {}
): Promise<MemoryAdmissionResult> {
  const requiredMb = runMemoryMb + RUN_BUSY_HEADROOM_MB;
  const meminfoPath = options.meminfoPath ?? "/proc/meminfo";
  const platform = options.platform ?? process.platform;

  try {
    const raw = await readFile(meminfoPath, "utf8");
    const memAvailableMb = parseProcMemAvailableMb(raw);
    if (memAvailableMb === null) {
      return { allowed: false, memAvailableMb: null, requiredMb };
    }
    return {
      allowed: memAvailableMb >= requiredMb,
      memAvailableMb,
      requiredMb,
    };
  } catch (err) {
    // Only on non-Linux local Docker Desktop hosts where /proc/meminfo does not exist,
    // allow local dev execution without falling back to os.freemem().
    const code = (err as NodeJS.ErrnoException).code;
    if (platform !== "linux" && code === "ENOENT" && meminfoPath === "/proc/meminfo") {
      return { allowed: true, memAvailableMb: null, requiredMb };
    }
    // Fail closed on Linux or when an explicit PROC_MEMINFO_PATH is unreadable.
    return { allowed: false, memAvailableMb: null, requiredMb };
  }
}
