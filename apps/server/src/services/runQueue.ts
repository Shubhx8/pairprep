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
import {
  JUDGE_BATCH_WALL_TIME_MS,
  SUBMIT_EVENT_NAMES,
  type RunnerJudgeResponse,
  type RunnerJudgeTestInput,
  type SubmitQueuedEventPayload,
  type SubmitStartedEventPayload,
} from "@pairprep/shared/submissions";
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
  readonly kind: "run";
  readonly runId: string;
  readonly roomId: string;
  readonly language: ExecutionLanguage;
  readonly source: string;
  readonly stdin: string;
  readonly runBy: RunByDto;
  readonly enqueuedAtMs: number;
  queueTimer: ReturnType<typeof setTimeout> | null;
}

export interface SubmitJobCallbacks {
  readonly onQueuePosition?: (queuePosition: number) => Promise<void> | void;
  readonly onStarted?: (startedAt: Date) => Promise<void> | void;
  readonly onResult: (result: RunnerJudgeResponse, finishedAt: Date) => Promise<void>;
  readonly onInternalError: (safeMessage: string, finishedAt: Date) => Promise<void>;
}

interface QueuedSubmitJob {
  readonly kind: "submit";
  readonly submissionId: string;
  readonly roomId: string;
  readonly language: ExecutionLanguage;
  readonly source: string;
  readonly tests: readonly RunnerJudgeTestInput[];
  readonly submittedBy: RunByDto;
  readonly enqueuedAtMs: number;
  readonly callbacks: SubmitJobCallbacks;
  queueTimer: ReturnType<typeof setTimeout> | null;
}

type QueuedJob = QueuedRunJob | QueuedSubmitJob;

function getJobId(job: QueuedJob): string {
  return job.kind === "run" ? job.runId : job.submissionId;
}

function getJobOwnerId(job: QueuedJob): string {
  return job.kind === "run" ? job.runBy.id : job.submittedBy.id;
}

export interface RunQueueOptions {
  readonly maxActive?: number;
  readonly maxWaiting?: number;
  readonly queueTimeoutMs?: number;
}

export class RunQueue {
  private readonly waiting: QueuedJob[] = [];
  private readonly pendingUsers = new Set<string>();
  private activeJob: QueuedJob | null = null;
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

  private assertCanEnqueue(ownerId: string): void {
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

    if (this.pendingUsers.has(ownerId)) {
      throw new AppError(
        "You already have a code run or submission queued or in progress",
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
  }

  enqueue(input: {
    runId?: string;
    roomId: string;
    language: ExecutionLanguage;
    source: string;
    stdin: string;
    runBy: RunByDto;
  }): RunEnqueueResponse {
    this.assertCanEnqueue(input.runBy.id);

    const runId = input.runId ?? crypto.randomUUID();
    const activeCount = this.activeJob ? 1 : 0;
    const queuePosition = this.waiting.length + 1;
    const createdAt = new Date();

    const job: QueuedRunJob = {
      kind: "run",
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
    }
    this.waiting.push(job);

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

  /**
   * Enqueues a Submit judge batch onto the SAME single FIFO queue as Run
   * (1 active + 5 waiting, 1 pending job per user) so Run and Submit never execute
   * concurrently on the 1 GiB VM.
   */
  enqueueSubmit(input: {
    submissionId: string;
    roomId: string;
    language: ExecutionLanguage;
    source: string;
    tests: readonly RunnerJudgeTestInput[];
    submittedBy: RunByDto;
    callbacks: SubmitJobCallbacks;
  }): { submissionId: string; status: "queued"; queuePosition: number } {
    this.assertCanEnqueue(input.submittedBy.id);

    const activeCount = this.activeJob ? 1 : 0;
    const queuePosition = this.waiting.length + 1;
    const createdAt = new Date();

    const job: QueuedSubmitJob = {
      kind: "submit",
      submissionId: input.submissionId,
      roomId: input.roomId,
      language: input.language,
      source: input.source,
      tests: input.tests,
      submittedBy: input.submittedBy,
      enqueuedAtMs: createdAt.getTime(),
      callbacks: input.callbacks,
      queueTimer: null,
    };

    this.pendingUsers.add(input.submittedBy.id);

    if (activeCount >= this.maxActive) {
      job.queueTimer = setTimeout(() => {
        this.handleQueueTimeout(job.submissionId);
      }, this.queueTimeoutMs);
    }
    this.waiting.push(job);

    // Safe metadata only — zero test inputs or outputs ever emitted via room broadcast.
    const queuedPayload: SubmitQueuedEventPayload = {
      submissionId: input.submissionId,
      roomId: input.roomId,
      language: input.language,
      queuePosition,
      queuedAt: createdAt.toISOString(),
      submittedBy: input.submittedBy,
    };
    this.emitToRoom(input.roomId, SUBMIT_EVENT_NAMES.QUEUED, queuedPayload);

    this.dispatchNext();

    return {
      submissionId: input.submissionId,
      status: "queued",
      queuePosition,
    };
  }

  private handleQueueTimeout(jobId: string): void {
    const idx = this.waiting.findIndex((j) => getJobId(j) === jobId);
    if (idx === -1) return;

    const [job] = this.waiting.splice(idx, 1);
    if (!job) return;

    if (job.queueTimer) {
      clearTimeout(job.queueTimer);
      job.queueTimer = null;
    }

    this.pendingUsers.delete(getJobOwnerId(job));
    this.refreshQueuePositions();

    const finishedAt = new Date();
    void this.finishWithInternalError(
      job,
      "Execution timed out waiting in queue; please retry.",
      finishedAt
    );
  }

  private refreshQueuePositions(): void {
    this.waiting.forEach((waitingJob, idx) => {
      const pos = idx + 1;
      if (waitingJob.kind === "run") {
        this.runStore.updateQueuePosition(waitingJob.runId, pos);
      } else if (waitingJob.callbacks.onQueuePosition) {
        Promise.resolve(waitingJob.callbacks.onQueuePosition(pos)).catch(() => {});
      }
    });
  }

  private dispatchNext(): void {
    if (this.shuttingDown) return;
    if (this.activeJob !== null) return;

    let job: QueuedJob | undefined;
    while (this.waiting.length > 0) {
      const candidate = this.waiting.shift();
      if (!candidate) continue;

      if (candidate.queueTimer) {
        clearTimeout(candidate.queueTimer);
        candidate.queueTimer = null;
      }

      if (!roomMutationBarrier.isRoomOpen(candidate.roomId)) {
        this.pendingUsers.delete(getJobOwnerId(candidate));
        void this.finishWithInternalError(
          candidate,
          "Room is no longer available; execution cancelled.",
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
    if (job.kind === "run") {
      this.runStore.markStarted(job.runId, startedAt);
      const startedPayload: RunStartedPayload = {
        runId: job.runId,
        roomId: job.roomId,
        language: job.language,
        startedAt: startedAt.toISOString(),
        runBy: job.runBy,
      };
      this.emitToRoom(job.roomId, ServerEventName.RUN_STARTED, startedPayload);
    } else {
      const startedPayload: SubmitStartedEventPayload = {
        submissionId: job.submissionId,
        roomId: job.roomId,
        language: job.language,
        startedAt: startedAt.toISOString(),
        submittedBy: job.submittedBy,
      };
      this.emitToRoom(job.roomId, SUBMIT_EVENT_NAMES.STARTED, startedPayload);
    }

    this.activePromise = (
      job.kind === "run"
        ? this.executeRunJob(job, this.activeAbortController.signal)
        : this.executeSubmitJob(job, startedAt, this.activeAbortController.signal)
    ).finally(() => {
      this.activeJob = null;
      this.activeAbortController = null;
      this.activePromise = null;
      this.pendingUsers.delete(getJobOwnerId(job));
      this.dispatchNext();
    });
  }

  private async executeRunJob(job: QueuedRunJob, signal: AbortSignal): Promise<void> {
    if (!this.runnerClient) {
      await this.finishWithInternalError(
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

      await this.finishWithInternalError(
        job,
        "Code execution service is temporarily unavailable; please retry.",
        new Date()
      );
    }
  }

  private async executeSubmitJob(
    job: QueuedSubmitJob,
    startedAt: Date,
    signal: AbortSignal
  ): Promise<void> {
    if (job.callbacks.onStarted) {
      await Promise.resolve(job.callbacks.onStarted(startedAt)).catch(() => {});
    }

    if (!this.runnerClient || typeof this.runnerClient.judgeBatch !== "function") {
      await this.finishWithInternalError(
        job,
        "Judge service is temporarily unavailable; please retry.",
        new Date()
      );
      return;
    }

    try {
      const judgeResult = await this.runnerClient.judgeBatch(
        {
          runId: `sub_${job.submissionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`,
          language: job.language,
          source: job.source,
          stopOnFirstFatal: true,
          batchWallTimeMs: JUDGE_BATCH_WALL_TIME_MS,
          tests: [...job.tests],
        },
        signal
      );

      await job.callbacks.onResult(judgeResult, new Date());
    } catch (err) {
      rootLogger.warn(
        {
          submissionId: job.submissionId,
          roomId: job.roomId,
          language: job.language,
          errorName: err instanceof Error ? err.name : "UnknownError",
        },
        "Submission judging failed inside runner dispatch"
      );

      await this.finishWithInternalError(
        job,
        "Judge service is temporarily unavailable; please retry.",
        new Date()
      );
    }
  }

  private async finishWithInternalError(
    job: QueuedJob,
    safeMessage: string,
    finishedAt: Date
  ): Promise<void> {
    if (job.kind === "run") {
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
      return;
    }

    try {
      await job.callbacks.onInternalError(safeMessage, finishedAt);
    } catch (err) {
      rootLogger.warn(
        {
          submissionId: job.submissionId,
          roomId: job.roomId,
          errorName: err instanceof Error ? err.name : "UnknownError",
        },
        "Failed to finalize submission internal error state"
      );
    }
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

    const pendingCleanups: Promise<void>[] = [];
    while (this.waiting.length > 0) {
      const job = this.waiting.shift();
      if (!job) continue;
      if (job.queueTimer) {
        clearTimeout(job.queueTimer);
        job.queueTimer = null;
      }
      this.pendingUsers.delete(getJobOwnerId(job));
      pendingCleanups.push(
        this.finishWithInternalError(
          job,
          "Execution cancelled because server is shutting down; please retry.",
          new Date()
        )
      );
    }

    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }

    await Promise.allSettled(
      this.activePromise ? [...pendingCleanups, this.activePromise] : pendingCleanups
    );
  }
}
