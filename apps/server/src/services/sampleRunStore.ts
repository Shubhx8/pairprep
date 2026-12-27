import {
  SAMPLE_RUN_STORE_MAX_ENTRIES,
  SAMPLE_RUN_STORE_TTL_MS,
  type SampleRunCaseResult,
  type SampleRunRecordDto,
  type SampleRunVerdict,
} from "@pairprep/shared/judge";
import type { ExecutionLanguage, RunByDto } from "@pairprep/shared";

interface StoredSampleRun {
  record: SampleRunRecordDto;
  expiresAtMs: number;
}

/**
 * Bounded in-memory TTL store for visible sample-run results (T22a Rev 2).
 * Max 200 entries, 5-minute TTL, zero MongoDB writes, zero Streak impact.
 * Used as a reconnect fallback via GET /api/v1/rooms/:slug/run-samples/:sampleRunId.
 */
export class SampleRunStore {
  private readonly entries = new Map<string, StoredSampleRun>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = options.maxEntries ?? SAMPLE_RUN_STORE_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? SAMPLE_RUN_STORE_TTL_MS;
  }

  private pruneExpired(nowMs: number = Date.now()): void {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(id);
      }
    }
  }

  private evictIfFull(): void {
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  public createQueued(input: {
    sampleRunId: string;
    roomId: string;
    problemId: string;
    language: ExecutionLanguage;
    totalCases: number;
    queuePosition: number;
    runBy: RunByDto;
    createdAt: Date;
  }): SampleRunRecordDto {
    const nowMs = input.createdAt.getTime();
    this.pruneExpired(nowMs);
    this.evictIfFull();

    const record: SampleRunRecordDto = {
      sampleRunId: input.sampleRunId,
      roomId: input.roomId,
      problemId: input.problemId,
      status: "queued",
      queuePosition: input.queuePosition,
      language: input.language,
      verdictSummary: null,
      passedCases: 0,
      comparableCases: 0,
      totalCases: input.totalCases,
      compileStderr: null,
      totalDurationMs: null,
      runBy: input.runBy,
      cases: [],
      createdAt: input.createdAt.toISOString(),
      startedAt: null,
      finishedAt: null,
    };

    this.entries.set(input.sampleRunId, {
      record,
      expiresAtMs: nowMs + this.ttlMs,
    });
    return record;
  }

  public updateQueuePosition(sampleRunId: string, queuePosition: number): void {
    const entry = this.entries.get(sampleRunId);
    if (!entry || entry.record.status !== "queued") return;
    entry.record = { ...entry.record, queuePosition };
  }

  public markStarted(sampleRunId: string, startedAt: Date): SampleRunRecordDto | null {
    const entry = this.entries.get(sampleRunId);
    if (!entry) return null;
    entry.record = {
      ...entry.record,
      status: "running",
      queuePosition: null,
      startedAt: startedAt.toISOString(),
    };
    entry.expiresAtMs = startedAt.getTime() + this.ttlMs;
    return entry.record;
  }

  public markFinished(
    sampleRunId: string,
    input: {
      verdictSummary: SampleRunVerdict;
      passedCases: number;
      comparableCases: number;
      totalCases: number;
      compileStderr: string | null;
      totalDurationMs: number;
      compileDurationMs?: number;
      cases: SampleRunCaseResult[];
      finishedAt: Date;
    }
  ): SampleRunRecordDto | null {
    const entry = this.entries.get(sampleRunId);
    if (!entry) return null;
    entry.record = {
      ...entry.record,
      status: "finished",
      queuePosition: null,
      verdictSummary: input.verdictSummary,
      passedCases: input.passedCases,
      comparableCases: input.comparableCases,
      totalCases: input.totalCases,
      compileStderr: input.compileStderr,
      totalDurationMs: input.totalDurationMs,
      ...(input.compileDurationMs !== undefined
        ? { compileDurationMs: input.compileDurationMs }
        : {}),
      cases: input.cases,
      finishedAt: input.finishedAt.toISOString(),
    };
    entry.expiresAtMs = input.finishedAt.getTime() + this.ttlMs;
    return entry.record;
  }

  public get(sampleRunId: string, nowMs: number = Date.now()): SampleRunRecordDto | null {
    const entry = this.entries.get(sampleRunId);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(sampleRunId);
      return null;
    }
    return entry.record;
  }

  public size(): number {
    return this.entries.size;
  }

  public reset(): void {
    this.entries.clear();
  }
}

export const sampleRunStore = new SampleRunStore();
