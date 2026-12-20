import {
  ExecutionLanguage,
  RUN_RETAIN_STREAM_BYTES,
  RunByDto,
  RunRecordDto,
  RunVerdict,
  stripAnsiAndControl,
  truncateUtf8ToBytes,
} from "@pairprep/shared";

export const RUN_STORE_MAX_ENTRIES = 200;
export const RUN_STORE_TTL_MS = 60 * 60 * 1000; // 1 hour

interface StoredRunEntry {
  record: RunRecordDto;
  expiresAtMs: number;
}

export class RunStore {
  private readonly entries = new Map<string, StoredRunEntry>();

  constructor(
    private readonly maxEntries: number = RUN_STORE_MAX_ENTRIES,
    private readonly ttlMs: number = RUN_STORE_TTL_MS
  ) {}

  pruneExpired(nowMs: number = Date.now()): void {
    for (const [id, entry] of this.entries) {
      if (nowMs >= entry.expiresAtMs) {
        this.entries.delete(id);
      }
    }
  }

  createQueued(params: {
    runId: string;
    roomId: string;
    language: ExecutionLanguage;
    queuePosition: number;
    runBy: RunByDto;
    createdAt?: Date;
  }): RunRecordDto {
    const now = params.createdAt ?? new Date();
    const nowMs = now.getTime();
    this.pruneExpired(nowMs);

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }

    const record: RunRecordDto = {
      runId: params.runId,
      roomId: params.roomId,
      status: "queued",
      language: params.language,
      verdict: null,
      queuePosition: params.queuePosition,
      runBy: params.runBy,
      stdout: null,
      stderr: null,
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      exitCode: null,
      signal: null,
      durationMs: null,
      createdAt: now.toISOString(),
      startedAt: null,
      finishedAt: null,
    };

    this.entries.set(params.runId, {
      record,
      expiresAtMs: nowMs + this.ttlMs,
    });
    return record;
  }

  updateQueuePosition(runId: string, queuePosition: number): RunRecordDto | null {
    const existing = this.entries.get(runId);
    if (!existing || existing.record.status !== "queued") return null;

    const updated: RunRecordDto = {
      ...existing.record,
      queuePosition,
    };
    existing.record = updated;
    return updated;
  }

  markStarted(runId: string, startedAt: Date = new Date()): RunRecordDto | null {
    const existing = this.entries.get(runId);
    if (!existing) return null;

    const updated: RunRecordDto = {
      ...existing.record,
      status: "running",
      queuePosition: null,
      startedAt: startedAt.toISOString(),
    };
    existing.record = updated;
    return updated;
  }

  markFinished(
    runId: string,
    result: {
      verdict: RunVerdict;
      exitCode: number | null;
      signal: string | null;
      stdout: string;
      stderr: string;
      truncated: boolean;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
      durationMs: number;
      compileDurationMs?: number;
      finishedAt?: Date;
    }
  ): RunRecordDto | null {
    const existing = this.entries.get(runId);
    if (!existing) return null;

    const safeStdout = truncateUtf8ToBytes(
      stripAnsiAndControl(result.stdout),
      RUN_RETAIN_STREAM_BYTES
    );
    const safeStderr = truncateUtf8ToBytes(
      stripAnsiAndControl(result.stderr),
      RUN_RETAIN_STREAM_BYTES
    );
    const stdoutTruncated = result.stdoutTruncated || safeStdout.truncated;
    const stderrTruncated = result.stderrTruncated || safeStderr.truncated;
    const truncated = result.truncated || stdoutTruncated || stderrTruncated;

    const updated: RunRecordDto = {
      ...existing.record,
      status: "finished",
      verdict: result.verdict,
      queuePosition: null,
      stdout: safeStdout.text,
      stderr: safeStderr.text,
      stdoutTruncated,
      stderrTruncated,
      truncated,
      exitCode: result.exitCode,
      signal: result.signal,
      durationMs: result.durationMs,
      ...(result.compileDurationMs !== undefined
        ? { compileDurationMs: result.compileDurationMs }
        : {}),
      finishedAt: (result.finishedAt ?? new Date()).toISOString(),
    };

    existing.record = updated;
    return updated;
  }

  get(runId: string, nowMs: number = Date.now()): RunRecordDto | null {
    this.pruneExpired(nowMs);
    const entry = this.entries.get(runId);
    if (!entry) return null;
    if (nowMs >= entry.expiresAtMs) {
      this.entries.delete(runId);
      return null;
    }
    return entry.record;
  }

  getLatestForRoom(roomId: string, nowMs: number = Date.now()): RunRecordDto | null {
    this.pruneExpired(nowMs);
    let latest: RunRecordDto | null = null;
    for (const entry of this.entries.values()) {
      if (entry.record.roomId === roomId) {
        latest = entry.record;
      }
    }
    return latest;
  }

  get size(): number {
    this.pruneExpired();
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

export const runStore = new RunStore();
