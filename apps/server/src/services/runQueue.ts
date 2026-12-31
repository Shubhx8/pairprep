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
  BATCH_WALL_TIME_MS,
  SampleRunServerEventName,
  type JudgeCompareMode,
  type SampleRunCaseResult,
  type SampleRunEnqueueResponse,
  type SampleRunQueuedEventPayload,
  type SampleRunRecordDto,
  type SampleRunStartedEventPayload,
  type SampleRunVerdict,
} from "@pairprep/shared/judge";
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
import {
  recordQueueWaitMs,
  recordRunDurationMs,
  recordSubmitDurationMs,
  recordVerdict,
} from "../observability/runtimeMetrics.js";
import type { RunnerClient } from "./runnerClient.js";
import type { RunStore } from "./runStore.js";
import { sampleRunStore, type SampleRunStore } from "./sampleRunStore.js";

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
  readonly batchMode?: "per_test" | "single_container";
  readonly wrappedSource?: string;
  readonly driverNonce?: string;
  readonly compareMode?: JudgeCompareMode;
  readonly userLineOffset?: number;
  readonly userEndLine?: number;
  readonly batchWallTimeMs?: number;
  readonly submittedBy: RunByDto;
  readonly enqueuedAtMs: number;
  readonly callbacks: SubmitJobCallbacks;
  queueTimer: ReturnType<typeof setTimeout> | null;
}

export interface SampleRunJobCaseMeta {
  readonly caseIndex: number;
  readonly isCustom: boolean;
  readonly input: string;
  readonly expected: string | null;
}

interface QueuedSampleRunJob {
  readonly kind: "sample_run";
  readonly sampleRunId: string;
  readonly roomId: string;
  readonly problemId: string;
  readonly language: ExecutionLanguage;
  readonly source: string;
  readonly wrappedSource: string;
  readonly driverNonce: string;
  readonly compareMode: JudgeCompareMode;
  readonly userLineOffset: number;
  readonly userEndLine: number;
  readonly cases: readonly SampleRunJobCaseMeta[];
  readonly tests: readonly RunnerJudgeTestInput[];
  readonly runBy: RunByDto;
  readonly enqueuedAtMs: number;
  queueTimer: ReturnType<typeof setTimeout> | null;
}

type QueuedJob = QueuedRunJob | QueuedSubmitJob | QueuedSampleRunJob;

function getJobId(job: QueuedJob): string {
  if (job.kind === "run") return job.runId;
  if (job.kind === "sample_run") return job.sampleRunId;
  return job.submissionId;
}

function getJobOwnerId(job: QueuedJob): string {
  return job.kind === "submit" ? job.submittedBy.id : job.runBy.id;
}

export interface RunQueueOptions {
  readonly maxActive?: number;
  readonly maxWaiting?: number;
  readonly queueTimeoutMs?: number;
  readonly sampleRunStore?: SampleRunStore;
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
  private readonly sampleStore: SampleRunStore;

  constructor(
    private runnerClient: RunnerClient | null,
    private readonly runStore: RunStore,
    private readonly getBroadcaster: () => SocketBroadcaster | undefined,
    options: RunQueueOptions = {}
  ) {
    this.maxActive = options.maxActive ?? RUN_QUEUE_ACTIVE_CAP;
    this.maxWaiting = options.maxWaiting ?? RUN_QUEUE_WAIT_CAP;
    this.queueTimeoutMs = options.queueTimeoutMs ?? RUN_QUEUE_TIMEOUT_MS;
    this.sampleStore = options.sampleRunStore ?? sampleRunStore;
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
    batchMode?: "per_test" | "single_container";
    wrappedSource?: string;
    driverNonce?: string;
    compareMode?: JudgeCompareMode;
    userLineOffset?: number;
    userEndLine?: number;
    batchWallTimeMs?: number;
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
      ...(input.batchMode !== undefined ? { batchMode: input.batchMode } : {}),
      ...(input.wrappedSource !== undefined
        ? { wrappedSource: input.wrappedSource }
        : {}),
      ...(input.driverNonce !== undefined ? { driverNonce: input.driverNonce } : {}),
      ...(input.compareMode !== undefined ? { compareMode: input.compareMode } : {}),
      ...(input.userLineOffset !== undefined
        ? { userLineOffset: input.userLineOffset }
        : {}),
      ...(input.userEndLine !== undefined ? { userEndLine: input.userEndLine } : {}),
      ...(input.batchWallTimeMs !== undefined
        ? { batchWallTimeMs: input.batchWallTimeMs }
        : {}),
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

  /**
   * Enqueues a visible sample-run batch onto the SAME single FIFO slot as Run and Submit.
   * Zero DB writes, zero hidden tests, zero Streak impact (T22a Rev 2).
   */
  enqueueSampleRun(input: {
    sampleRunId?: string;
    roomId: string;
    problemId: string;
    language: ExecutionLanguage;
    source: string;
    wrappedSource: string;
    driverNonce: string;
    compareMode: JudgeCompareMode;
    userLineOffset: number;
    userEndLine: number;
    cases: readonly SampleRunJobCaseMeta[];
    tests: readonly RunnerJudgeTestInput[];
    runBy: RunByDto;
  }): SampleRunEnqueueResponse {
    this.assertCanEnqueue(input.runBy.id);

    const sampleRunId = input.sampleRunId ?? crypto.randomUUID();
    const activeCount = this.activeJob ? 1 : 0;
    const queuePosition = this.waiting.length + 1;
    const createdAt = new Date();

    const job: QueuedSampleRunJob = {
      kind: "sample_run",
      sampleRunId,
      roomId: input.roomId,
      problemId: input.problemId,
      language: input.language,
      source: input.source,
      wrappedSource: input.wrappedSource,
      driverNonce: input.driverNonce,
      compareMode: input.compareMode,
      userLineOffset: input.userLineOffset,
      userEndLine: input.userEndLine,
      cases: input.cases,
      tests: input.tests,
      runBy: input.runBy,
      enqueuedAtMs: createdAt.getTime(),
      queueTimer: null,
    };

    this.pendingUsers.add(input.runBy.id);
    this.sampleStore.createQueued({
      sampleRunId,
      roomId: input.roomId,
      problemId: input.problemId,
      language: input.language,
      totalCases: input.cases.length,
      queuePosition,
      runBy: input.runBy,
      createdAt,
    });

    if (activeCount >= this.maxActive) {
      job.queueTimer = setTimeout(() => {
        this.handleQueueTimeout(job.sampleRunId);
      }, this.queueTimeoutMs);
    }
    this.waiting.push(job);

    const queuedPayload: SampleRunQueuedEventPayload = {
      sampleRunId,
      roomId: input.roomId,
      language: input.language,
      queuePosition,
      queuedAt: createdAt.toISOString(),
      runBy: input.runBy,
    };
    this.emitToRoom(input.roomId, SampleRunServerEventName.QUEUED, queuedPayload);

    this.dispatchNext();

    return {
      sampleRunId,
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
      } else if (waitingJob.kind === "sample_run") {
        this.sampleStore.updateQueuePosition(waitingJob.sampleRunId, pos);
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
    recordQueueWaitMs(startedAt.getTime() - job.enqueuedAtMs);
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
    } else if (job.kind === "sample_run") {
      this.sampleStore.markStarted(job.sampleRunId, startedAt);
      const startedPayload: SampleRunStartedEventPayload = {
        sampleRunId: job.sampleRunId,
        roomId: job.roomId,
        language: job.language,
        startedAt: startedAt.toISOString(),
        runBy: job.runBy,
      };
      this.emitToRoom(job.roomId, SampleRunServerEventName.STARTED, startedPayload);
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
        : job.kind === "sample_run"
          ? this.executeSampleRunJob(job, this.activeAbortController.signal)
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
      recordRunDurationMs(execResult.durationMs);
      recordVerdict(execResult.verdict);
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
          batchMode: job.batchMode ?? "per_test",
          ...(job.wrappedSource !== undefined
            ? { wrappedSource: job.wrappedSource }
            : {}),
          ...(job.driverNonce !== undefined ? { driverNonce: job.driverNonce } : {}),
          compareMode: job.compareMode ?? "exact",
          ...(job.userLineOffset !== undefined
            ? { userLineOffset: job.userLineOffset }
            : {}),
          ...(job.userEndLine !== undefined ? { userEndLine: job.userEndLine } : {}),
          stopOnFirstFatal: true,
          batchWallTimeMs: job.batchWallTimeMs ?? JUDGE_BATCH_WALL_TIME_MS,
          tests: [...job.tests],
        },
        signal
      );

      await job.callbacks.onResult(judgeResult, new Date());
      recordSubmitDurationMs(judgeResult.totalDurationMs);
      recordVerdict(judgeResult.verdictSummary);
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

  private async executeSampleRunJob(
    job: QueuedSampleRunJob,
    signal: AbortSignal
  ): Promise<void> {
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
          runId: `smp_${job.sampleRunId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`,
          language: job.language,
          source: job.source,
          batchMode: "single_container",
          wrappedSource: job.wrappedSource,
          driverNonce: job.driverNonce,
          compareMode: job.compareMode,
          userLineOffset: job.userLineOffset,
          userEndLine: job.userEndLine,
          stopOnFirstFatal: true,
          batchWallTimeMs: BATCH_WALL_TIME_MS,
          tests: [...job.tests],
        },
        signal
      );

      const caseByIndex = new Map(job.cases.map((c) => [c.caseIndex, c] as const));
      const resultCases: SampleRunCaseResult[] = [];
      let passedCases = 0;
      let comparableCases = 0;

      for (const r of judgeResult.results) {
        const meta = caseByIndex.get(r.index);
        if (!meta) continue;
        const isExecutedOnly =
          r.executedOnly === true || meta.isCustom || meta.expected === null;
        const verdict: SampleRunVerdict =
          isExecutedOnly && r.verdict === "Accepted" ? "Executed" : r.verdict;
        if (!isExecutedOnly) {
          comparableCases++;
          if (verdict === "Accepted") passedCases++;
        }
        resultCases.push({
          caseIndex: meta.caseIndex,
          isCustom: meta.isCustom,
          verdict,
          input: meta.input,
          expected: meta.expected,
          actual: r.actual,
          userStdout: r.userStdout ?? "",
          stdoutTruncated: r.stdoutTruncated === true,
          stderr: r.stderr,
          timeMs: r.timeMs,
        });
      }

      const verdictSummary: SampleRunVerdict =
        comparableCases === 0 && judgeResult.verdictSummary === "Accepted"
          ? "Executed"
          : judgeResult.verdictSummary;

      const finishedAt = new Date();
      const record: SampleRunRecordDto | null = this.sampleStore.markFinished(
        job.sampleRunId,
        {
          verdictSummary,
          passedCases,
          comparableCases,
          totalCases: job.cases.length,
          compileStderr: judgeResult.compileStderr ?? null,
          totalDurationMs: judgeResult.totalDurationMs,
          compileDurationMs: judgeResult.compileDurationMs,
          cases: resultCases,
          finishedAt,
        }
      );

      if (record) {
        this.emitToRoom(job.roomId, SampleRunServerEventName.FINISHED, record);
      }
      recordVerdict(verdictSummary);
    } catch (err) {
      rootLogger.warn(
        {
          sampleRunId: job.sampleRunId,
          roomId: job.roomId,
          language: job.language,
          errorName: err instanceof Error ? err.name : "UnknownError",
        },
        "Sample run failed inside runner dispatch"
      );
      await this.finishWithInternalError(
        job,
        "Sample execution service is temporarily unavailable; please retry.",
        new Date()
      );
    }
  }

  private async finishWithInternalError(
    job: QueuedJob,
    safeMessage: string,
    finishedAt: Date
  ): Promise<void> {
    recordVerdict("Internal Error");
    if (job.kind === "sample_run") {
      const record = this.sampleStore.markFinished(job.sampleRunId, {
        verdictSummary: "Internal Error",
        passedCases: 0,
        comparableCases: 0,
        totalCases: job.cases.length,
        compileStderr: safeMessage,
        totalDurationMs: 0,
        cases: [],
        finishedAt,
      });
      if (record) {
        this.emitToRoom(job.roomId, SampleRunServerEventName.FINISHED, record);
      }
      return;
    }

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
