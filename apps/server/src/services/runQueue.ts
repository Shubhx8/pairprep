import crypto from "node:crypto";
import {
  ExecutionLanguage,
  RUN_QUEUE_ACTIVE_CAP,
  RUN_QUEUE_TIMEOUT_MS,
  RUN_QUEUE_WAIT_CAP,
  RUN_RETAIN_STREAM_BYTES,
  RunByDto,
  RunEnqueueResponse,
  RunFinishedPayload,
  RunQueuedPayload,
  RunStartedPayload,
  ServerEventName,
  stripAnsiAndControl,
  truncateUtf8ToBytes,
} from "@pairprep/shared";
import { AppError } from "../errors/AppError.js";
import { roomMutationBarrier } from "../events/roomMutationBarrier.js";
import { rootLogger } from "../middleware/logger.js";
import type { RunnerClient } from "./runnerClient.js";
import type { RunStore } from "./runStore.js";

export interface SocketBroadcaster {
  to(room: string): {
    emit(event: string, payload: unknown): unknown;
  };
}

interface QueuedRunJob {
  readonly runId: string;
  readonly roomId: string;
  readonly language: ExecutionLanguage;
  readonly source: string;
  readonly stdin: string;
  readonly runBy: RunByDto;
  readonly enqueuedAtMs: number;
  queueTimer: ReturnType<typeof setTimeout> | null;
}

export interface RunQueueOptions {
  readonly maxActive?: number;
  readonly maxWaiting?: number;
  readonly queueTimeoutMs?: number;
}

export class RunQueue {
  private readonly waiting: QueuedRunJob[] = [];
  private readonly pendingUsers = new Set<string>();
  private activeJob: QueuedRunJob | null = null;
  private activePromise: Promise<void> | null = null;
  private activeAbortController: AbortController | null = null;
  private shuttingDown = false;

  private readonly maxActive: number;
  private readonly maxWaiting: number;
  private readonly queueTimeoutMs: number;

  constructor(
    private runnerClient: RunnerClient | null,
    private readonly runStore: RunStore,
    private readonly getBroadcaster: () => SocketBroadcaster | undefined,
    options: RunQueueOptions = {}
  ) {
    this.maxActive = options.maxActive ?? RUN_QUEUE_ACTIVE_CAP;
    this.maxWaiting = options.maxWaiting ?? RUN_QUEUE_WAIT_CAP;
    this.queueTimeoutMs = options.queueTimeoutMs ?? RUN_QUEUE_TIMEOUT_MS;
  }

  setRunnerClient(client: RunnerClient | null): void {
    this.runnerClient = client;
  }

  getStats(): { active: number; waiting: number } {
    return {
      active: this.activeJob ? 1 : 0,
      waiting: this.waiting.length,
    };
  }

  enqueue(input: {
    runId?: string;
    roomId: string;
    language: ExecutionLanguage;
    source: string;
    stdin: string;
    runBy: RunByDto;
  }): RunEnqueueResponse {
    if (this.shuttingDown) {
      throw new AppError(
        "Code execution service is shutting down",
        503,
        "SERVICE_UNAVAILABLE"
      );
    }

    if (!this.runnerClient) {
      throw new AppError(
        "Code execution service is unavailable",
        503,
        "SANDBOX_UNAVAILABLE"
      );
    }

    if (this.pendingUsers.has(input.runBy.id)) {
      throw new AppError(
        "You already have a code run queued or in progress",
        409,
        "RUN_ALREADY_PENDING"
      );
    }

    const activeCount = this.activeJob ? 1 : 0;
    if (activeCount >= this.maxActive && this.waiting.length >= this.maxWaiting) {
      throw new AppError(
        "Execution queue is full; please try again shortly",
        503,
        "RUN_QUEUE_FULL"
      );
    }

    const runId = input.runId ?? crypto.randomUUID();
    const queuePosition = this.waiting.length + 1;
    const createdAt = new Date();

    const job: QueuedRunJob = {
      runId,
      roomId: input.roomId,
      language: input.language,
      source: input.source,
      stdin: input.stdin,
      runBy: input.runBy,
      enqueuedAtMs: createdAt.getTime(),
      queueTimer: null,
    };

    this.pendingUsers.add(input.runBy.id);
    this.runStore.createQueued({
      runId,
      roomId: input.roomId,
      language: input.language,
      queuePosition,
      runBy: input.runBy,
      createdAt,
    });

    if (activeCount >= this.maxActive) {
      job.queueTimer = setTimeout(() => {
        this.handleQueueTimeout(job.runId);
      }, this.queueTimeoutMs);
      this.waiting.push(job);
    } else {
      this.waiting.push(job);
    }

    const queuedPayload: RunQueuedPayload = {
      runId,
      roomId: input.roomId,
      language: input.language,
      queuePosition,
      queuedAt: createdAt.toISOString(),
      runBy: input.runBy,
    };
    this.emitToRoom(input.roomId, ServerEventName.RUN_QUEUED, queuedPayload);

    this.dispatchNext();

    return {
      runId,
      status: "queued",
      queuePosition,
    };
  }

  private handleQueueTimeout(runId: string): void {
    const idx = this.waiting.findIndex((j) => j.runId === runId);
    if (idx === -1) return;

    const [job] = this.waiting.splice(idx, 1);
    if (!job) return;

    if (job.queueTimer) {
      clearTimeout(job.queueTimer);
      job.queueTimer = null;
    }

    this.pendingUsers.delete(job.runBy.id);
    this.refreshQueuePositions();

    const finishedAt = new Date();
    this.finishWithInternalError(
      job,
      "Run timed out waiting in execution queue; please retry.",
      finishedAt
    );
  }

  private refreshQueuePositions(): void {
    this.waiting.forEach((waitingJob, idx) => {
      this.runStore.updateQueuePosition(waitingJob.runId, idx + 1);
    });
  }

  private dispatchNext(): void {
    if (this.shuttingDown) return;
    if (this.activeJob !== null) return;

    let job: QueuedRunJob | undefined;
    while (this.waiting.length > 0) {
      const candidate = this.waiting.shift();
      if (!candidate) continue;

      if (candidate.queueTimer) {
        clearTimeout(candidate.queueTimer);
        candidate.queueTimer = null;
      }

      if (!roomMutationBarrier.isRoomOpen(candidate.roomId)) {
        this.pendingUsers.delete(candidate.runBy.id);
        this.finishWithInternalError(
          candidate,
          "Room is no longer available; run cancelled.",
          new Date()
        );
        continue;
      }

      job = candidate;
      break;
    }

    this.refreshQueuePositions();
    if (!job) return;

    this.activeJob = job;
    this.activeAbortController = new AbortController();

    const startedAt = new Date();
    this.runStore.markStarted(job.runId, startedAt);

    const startedPayload: RunStartedPayload = {
      runId: job.runId,
      roomId: job.roomId,
      language: job.language,
      startedAt: startedAt.toISOString(),
      runBy: job.runBy,
    };
    this.emitToRoom(job.roomId, ServerEventName.RUN_STARTED, startedPayload);

    this.activePromise = this.executeJob(job, this.activeAbortController.signal).finally(
      () => {
        this.activeJob = null;
        this.activeAbortController = null;
        this.activePromise = null;
        this.pendingUsers.delete(job.runBy.id);
        this.dispatchNext();
      }
    );
  }

  private async executeJob(job: QueuedRunJob, signal: AbortSignal): Promise<void> {
    if (!this.runnerClient) {
      this.finishWithInternalError(
        job,
        "Code execution service is temporarily unavailable; please retry.",
        new Date()
      );
      return;
    }

    try {
      const execResult = await this.runnerClient.execute(
        {
          runId: job.runId,
          language: job.language,
          source: job.source,
          stdin: job.stdin,
        },
        signal
      );

      const safeStdout = truncateUtf8ToBytes(
        stripAnsiAndControl(execResult.stdout),
        RUN_RETAIN_STREAM_BYTES
      );
      const safeStderr = truncateUtf8ToBytes(
        stripAnsiAndControl(execResult.stderr),
        RUN_RETAIN_STREAM_BYTES
      );
      const stdoutTruncated = execResult.stdoutTruncated || safeStdout.truncated;
      const stderrTruncated = execResult.stderrTruncated || safeStderr.truncated;
      const truncated = execResult.truncated || stdoutTruncated || stderrTruncated;
      const finishedAt = new Date();

      this.runStore.markFinished(job.runId, {
        verdict: execResult.verdict,
        exitCode: execResult.exitCode,
        signal: execResult.signal,
        stdout: safeStdout.text,
        stderr: safeStderr.text,
        truncated,
        stdoutTruncated,
        stderrTruncated,
        durationMs: execResult.durationMs,
        ...(execResult.compileDurationMs !== undefined
          ? { compileDurationMs: execResult.compileDurationMs }
          : {}),
        finishedAt,
      });

      const finishedPayload: RunFinishedPayload = {
        runId: job.runId,
        roomId: job.roomId,
        language: job.language,
        verdict: execResult.verdict,
        exitCode: execResult.exitCode,
        signal: execResult.signal,
        stdout: safeStdout.text,
        stderr: safeStderr.text,
        truncated,
        stdoutTruncated,
        stderrTruncated,
        durationMs: execResult.durationMs,
        ...(execResult.compileDurationMs !== undefined
          ? { compileDurationMs: execResult.compileDurationMs }
          : {}),
        finishedAt: finishedAt.toISOString(),
        runBy: job.runBy,
      };
      this.emitToRoom(job.roomId, ServerEventName.RUN_FINISHED, finishedPayload);
    } catch (err) {
      rootLogger.warn(
        {
          runId: job.runId,
          roomId: job.roomId,
          language: job.language,
          errorName: err instanceof Error ? err.name : "UnknownError",
        },
        "Code execution failed inside runner dispatch"
      );

      this.finishWithInternalError(
        job,
        "Code execution service is temporarily unavailable; please retry.",
        new Date()
      );
    }
  }

  private finishWithInternalError(
    job: QueuedRunJob,
    safeMessage: string,
    finishedAt: Date
  ): void {
    this.runStore.markFinished(job.runId, {
      verdict: "Internal Error",
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: safeMessage,
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 0,
      finishedAt,
    });

    const finishedPayload: RunFinishedPayload = {
      runId: job.runId,
      roomId: job.roomId,
      language: job.language,
      verdict: "Internal Error",
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: safeMessage,
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 0,
      finishedAt: finishedAt.toISOString(),
      runBy: job.runBy,
    };

    this.emitToRoom(job.roomId, ServerEventName.RUN_FINISHED, finishedPayload);
  }

  private emitToRoom(roomId: string, event: string, payload: unknown): void {
    try {
      const broadcaster = this.getBroadcaster();
      broadcaster?.to(`room:${roomId}`).emit(event, payload);
    } catch {
      // Non-fatal if socket server is closing
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;

    while (this.waiting.length > 0) {
      const job = this.waiting.shift();
      if (!job) continue;
      if (job.queueTimer) {
        clearTimeout(job.queueTimer);
        job.queueTimer = null;
      }
      this.pendingUsers.delete(job.runBy.id);
      this.finishWithInternalError(
        job,
        "Execution cancelled because server is shutting down; please retry.",
        new Date()
      );
    }

    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }

    if (this.activePromise) {
      await Promise.allSettled([this.activePromise]);
    }
  }
}
