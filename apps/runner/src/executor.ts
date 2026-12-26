import {
  RUN_CPP_BINARY_MAX_BYTES,
  RUN_CPP_COMPILE_MEMORY_MB,
  RUN_CPP_COMPILE_TIME_MS,
  RUN_MEMORY_MB,
  RUN_OUTPUT_CAP_BYTES,
  RUN_RETAIN_STREAM_BYTES,
  RUN_WALL_TIME_MS,
  stripAnsiAndControl,
  truncateUtf8ToBytes,
  type RunnerExecuteRequest,
  type RunnerExecuteResponse,
  type RunVerdict,
} from "@pairprep/shared";
import { normalizeJudgeOutput } from "@pairprep/shared/problems";
import {
  FATAL_JUDGE_VERDICTS,
  JUDGE_BATCH_WALL_TIME_MS,
  JUDGE_COMPILE_STDERR_MAX_BYTES,
  JUDGE_DETAIL_FIELD_MAX_BYTES,
  resolveSubmissionSummaryVerdict,
  sanitizeCompileStderr,
  type JudgeTestVerdict,
  type RunnerJudgeRequest,
  type RunnerJudgeResponse,
  type RunnerJudgeTestResult,
} from "@pairprep/shared/submissions";
import type { AttachStreamResult, DockerClient } from "./dockerClient.js";
import { PINNED_SANDBOX_IMAGES, type PinnedSandboxImage } from "./images.js";
import { checkMemoryAdmission } from "./meminfo.js";
import { buildSandboxContainerSpec, type SandboxProfileName } from "./sandboxOptions.js";
import type { TarStreamEntry } from "./tarStream.js";

export class RunnerBusyError extends Error {
  public readonly code = "RUNNER_BUSY";

  constructor(message: string) {
    super(message);
    this.name = "RunnerBusyError";
  }
}

export interface VerdictInput {
  readonly oomKilled: boolean;
  readonly watchdogFired: boolean;
  readonly exitCode: number | null;
  readonly deadlineReached: boolean;
  readonly outputCapExceeded: boolean;
  readonly isCompileStep: boolean;
  readonly stderrRaw?: string;
}

const V8_HEAP_OOM_RE =
  /FATAL ERROR:.*(?:JavaScript heap out of memory|Reached heap limit)/i;

/**
 * Returns true if the step should be classified as a Memory Limit termination
 * across cgroup v2 OOMKilled, PID-1 SIGKILL (137) without watchdog/output-cap,
 * or Node V8 fatal heap abort (134).
 */
export function isStepOomKilled(input: VerdictInput): boolean {
  if (input.oomKilled === true) {
    return true;
  }
  if (
    input.exitCode === 137 &&
    !input.watchdogFired &&
    !input.outputCapExceeded &&
    !input.deadlineReached
  ) {
    return true;
  }
  if (
    !input.isCompileStep &&
    input.exitCode === 134 &&
    typeof input.stderrRaw === "string" &&
    V8_HEAP_OOM_RE.test(input.stderrRaw)
  ) {
    return true;
  }
  return false;
}

/**
 * Enforces strict deterministic verdict precedence (PID-1 runtime, no `timeout` parent):
 * (a) outputCapExceeded -> Output Limit
 * (b) oomKilled || PID-1 exit 137 (!watchdog && !outputCap && !deadline) || V8 fatal heap abort -> Memory Limit
 * (c) watchdogFired || exitCode === 124 || (exitCode === 137 && deadlineReached) -> Time Limit
 * (d) exitCode === 0 -> Completed
 * (e) else -> Compile Error (compile step) or Runtime Error (execution step)
 */
export function resolveStepVerdict(input: VerdictInput): RunVerdict {
  if (input.oomKilled === true) {
    return "Memory Limit";
  }

  if (input.outputCapExceeded) {
    return "Output Limit";
  }

  if (
    input.watchdogFired ||
    input.exitCode === 124 ||
    (input.exitCode === 137 && input.deadlineReached)
  ) {
    return "Time Limit";
  }

  if (isStepOomKilled(input)) {
    return "Memory Limit";
  }

  if (input.exitCode === 0) {
    return "Completed";
  }

  return input.isCompileStep ? "Compile Error" : "Runtime Error";
}

interface StepResult {
  readonly verdict: RunVerdict;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly outputCapExceeded: boolean;
  readonly oomKilled: boolean;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly totalOutputBytes: number;
  readonly binaryStdoutChunks: readonly Buffer[];
  readonly binaryStdoutBytes: number;
}

function exitCodeToSignal(exitCode: number | null): string | null {
  if (exitCode === null || exitCode <= 128) return null;
  const sig = exitCode - 128;
  if (sig === 9) return "SIGKILL";
  if (sig === 15) return "SIGTERM";
  if (sig === 11) return "SIGSEGV";
  if (sig === 6) return "SIGABRT";
  return `SIG(${sig})`;
}

export interface RunnerExecutorOptions {
  readonly meminfoPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly wallTimeMs?: number;
  readonly cppCompileTimeMs?: number;
  readonly maxOutputBytes?: number;
}

export interface JudgeBatchOptions {
  readonly signal?: AbortSignal;
  /** Internal CLI override (e.g. validate-problem-bank.mjs); HTTP route never passes this. */
  readonly overrideBatchWallTimeMs?: number;
}

const MIN_TEST_REMAINING_MS = 250;

export class RunnerExecutor {
  private activeRun: string | null = null;
  public readonly activeContainerIds = new Set<string>();

  private readonly wallTimeMs: number;
  private readonly cppCompileTimeMs: number;
  private readonly maxOutputBytes: number;

  constructor(
    private readonly docker: DockerClient,
    private readonly options: RunnerExecutorOptions = {}
  ) {
    this.wallTimeMs = options.wallTimeMs ?? RUN_WALL_TIME_MS;
    this.cppCompileTimeMs = options.cppCompileTimeMs ?? RUN_CPP_COMPILE_TIME_MS;
    this.maxOutputBytes = options.maxOutputBytes ?? RUN_OUTPUT_CAP_BYTES;
  }

  get activeRunId(): string | null {
    return this.activeRun;
  }

  get isBusy(): boolean {
    return this.activeRun !== null;
  }

  async checkAdmission(runMemoryMb: number = RUN_MEMORY_MB) {
    return checkMemoryAdmission(runMemoryMb, {
      meminfoPath: this.options.meminfoPath,
      platform: this.options.platform,
    });
  }

  async execute(
    request: RunnerExecuteRequest,
    signal?: AbortSignal
  ): Promise<RunnerExecuteResponse> {
    if (this.activeRun !== null) {
      throw new RunnerBusyError(`Runner already executing run ${this.activeRun}`);
    }

    this.activeRun = request.runId;
    const totalStart = Date.now();

    try {
      const initialMemMb =
        request.language === "cpp" ? RUN_CPP_COMPILE_MEMORY_MB : RUN_MEMORY_MB;
      const admission = await this.checkAdmission(initialMemMb);
      if (!admission.allowed) {
        throw new RunnerBusyError(
          `Insufficient host MemAvailable (${admission.memAvailableMb ?? "unknown"} MiB < ${admission.requiredMb} MiB)`
        );
      }

      if (request.language === "python") {
        const present = await this.docker.inspectImage(PINNED_SANDBOX_IMAGES.python);
        if (!present) {
          return this.internalErrorResponse(
            request.runId,
            "Sandbox image python:3.12-slim-bookworm is not pre-pulled",
            Date.now() - totalStart
          );
        }

        const step = await this.runContainerStep({
          profile: "execution",
          image: PINNED_SANDBOX_IMAGES.python,
          cmd: ["sh", "-c", "exec python3 -B /work/main.py < /work/stdin.txt"],
          entries: [
            this.textEntry("main.py", request.source, 0o444),
            this.textEntry("stdin.txt", request.stdin, 0o444),
          ],
          timeLimitMs: this.wallTimeMs,
          collectBinaryStdout: false,
          isCompileStep: false,
          signal,
        });

        return this.toExecuteResponse(request.runId, step, Date.now() - totalStart);
      }

      if (request.language === "javascript") {
        const present = await this.docker.inspectImage(PINNED_SANDBOX_IMAGES.javascript);
        if (!present) {
          return this.internalErrorResponse(
            request.runId,
            "Sandbox image node:22-bookworm-slim is not pre-pulled",
            Date.now() - totalStart
          );
        }

        const step = await this.runContainerStep({
          profile: "execution",
          image: PINNED_SANDBOX_IMAGES.javascript,
          cmd: ["sh", "-c", "exec node /work/main.js < /work/stdin.txt"],
          entries: [
            this.textEntry("main.js", request.source, 0o444),
            this.textEntry("stdin.txt", request.stdin, 0o444),
          ],
          timeLimitMs: this.wallTimeMs,
          collectBinaryStdout: false,
          isCompileStep: false,
          signal,
        });

        return this.toExecuteResponse(request.runId, step, Date.now() - totalStart);
      }

      // C++ two-stage flow: compile in gcc:13-bookworm, execute binary in debian:bookworm-slim
      const [gccPresent, runtimePresent] = await Promise.all([
        this.docker.inspectImage(PINNED_SANDBOX_IMAGES.cppCompile),
        this.docker.inspectImage(PINNED_SANDBOX_IMAGES.cppRun),
      ]);
      if (!gccPresent || !runtimePresent) {
        return this.internalErrorResponse(
          request.runId,
          "Sandbox images for C++ (gcc:13-bookworm / debian:bookworm-slim) are not pre-pulled",
          Date.now() - totalStart
        );
      }

      const compileStep = await this.runContainerStep({
        profile: "cpp_compile",
        image: PINNED_SANDBOX_IMAGES.cppCompile,
        cmd: [
          "sh",
          "-c",
          "g++ -pipe -std=c++20 -O2 -static-libstdc++ -static-libgcc -o /tmp/a.out /work/main.cpp 1>&2 && exec cat /tmp/a.out",
        ],
        // Compile stage receives ONLY main.cpp (never stdin.txt or expected)
        entries: [this.textEntry("main.cpp", request.source, 0o444)],
        timeLimitMs: this.cppCompileTimeMs,
        collectBinaryStdout: true,
        isCompileStep: true,
        signal,
      });

      if (compileStep.verdict !== "Completed") {
        return {
          runId: request.runId,
          verdict: compileStep.verdict,
          exitCode: compileStep.exitCode,
          signal: compileStep.signal,
          stdout: "",
          stderr: compileStep.stderr,
          truncated: compileStep.stderrTruncated || compileStep.outputCapExceeded,
          stdoutTruncated: false,
          stderrTruncated: compileStep.stderrTruncated,
          compileDurationMs: compileStep.durationMs,
          durationMs: Date.now() - totalStart,
          peakOutputBytes: compileStep.totalOutputBytes,
          oomKilled: compileStep.oomKilled,
          timedOut: compileStep.timedOut,
        };
      }

      if (compileStep.binaryStdoutBytes === 0) {
        return this.internalErrorResponse(
          request.runId,
          "C++ compilation succeeded with empty binary",
          Date.now() - totalStart,
          compileStep.durationMs
        );
      }

      const postCompileAdmission = await this.checkAdmission(RUN_MEMORY_MB);
      if (!postCompileAdmission.allowed) {
        throw new RunnerBusyError(
          `Insufficient host MemAvailable before C++ execution (${postCompileAdmission.memAvailableMb ?? "unknown"} MiB < ${postCompileAdmission.requiredMb} MiB)`
        );
      }

      const runStep = await this.runContainerStep({
        profile: "execution",
        image: PINNED_SANDBOX_IMAGES.cppRun,
        cmd: ["sh", "-c", "exec /work/a.out < /work/stdin.txt"],
        entries: [
          {
            name: "a.out",
            mode: 0o555,
            size: compileStep.binaryStdoutBytes,
            chunks: compileStep.binaryStdoutChunks,
          },
          this.textEntry("stdin.txt", request.stdin, 0o444),
        ],
        timeLimitMs: this.wallTimeMs,
        collectBinaryStdout: false,
        isCompileStep: false,
        signal,
      });

      return this.toExecuteResponse(
        request.runId,
        runStep,
        Date.now() - totalStart,
        compileStep.durationMs
      );
    } finally {
      this.activeRun = null;
    }
  }

  /**
   * Compile-once (C++20) + one fresh disposable runtime container per test case (AD-7, PRD §14.3).
   * Expected outputs NEVER enter any container; comparison runs strictly in Node.
   * Logs zero source code, inputs, expected outputs, actual outputs, or stderr.
   */
  async judgeBatch(
    request: RunnerJudgeRequest,
    options: JudgeBatchOptions = {}
  ): Promise<RunnerJudgeResponse> {
    if (this.activeRun !== null) {
      throw new RunnerBusyError(`Runner already executing run ${this.activeRun}`);
    }

    this.activeRun = request.runId;
    const batchStart = Date.now();
    const effectiveBatchWallMs =
      options.overrideBatchWallTimeMs ??
      request.batchWallTimeMs ??
      JUDGE_BATCH_WALL_TIME_MS;
    const batchDeadlineMs = batchStart + effectiveBatchWallMs;
    const signal = options.signal;

    let binaryChunks: readonly Buffer[] | null = null;
    let binaryBytes = 0;
    let compileDurationMs: number | undefined;

    try {
      const initialMemMb =
        request.language === "cpp" ? RUN_CPP_COMPILE_MEMORY_MB : RUN_MEMORY_MB;
      const admission = await this.checkAdmission(initialMemMb);
      if (!admission.allowed) {
        throw new RunnerBusyError(
          `Insufficient host MemAvailable (${admission.memAvailableMb ?? "unknown"} MiB < ${admission.requiredMb} MiB)`
        );
      }

      if (signal?.aborted) {
        return {
          runId: request.runId,
          verdictSummary: "Internal Error",
          passedTests: 0,
          totalTests: request.tests.length,
          totalDurationMs: Date.now() - batchStart,
          hitBatchCeiling: false,
          results: [],
        };
      }

      // 1. Inspect required pinned images up front
      if (request.language === "python") {
        if (!(await this.docker.inspectImage(PINNED_SANDBOX_IMAGES.python))) {
          return this.judgeInternalErrorResponse(
            request.runId,
            request.tests.length,
            Date.now() - batchStart,
            "Sandbox image python:3.12-slim-bookworm is not pre-pulled"
          );
        }
      } else if (request.language === "javascript") {
        if (!(await this.docker.inspectImage(PINNED_SANDBOX_IMAGES.javascript))) {
          return this.judgeInternalErrorResponse(
            request.runId,
            request.tests.length,
            Date.now() - batchStart,
            "Sandbox image node:22-bookworm-slim is not pre-pulled"
          );
        }
      } else {
        const [gccPresent, runtimePresent] = await Promise.all([
          this.docker.inspectImage(PINNED_SANDBOX_IMAGES.cppCompile),
          this.docker.inspectImage(PINNED_SANDBOX_IMAGES.cppRun),
        ]);
        if (!gccPresent || !runtimePresent) {
          return this.judgeInternalErrorResponse(
            request.runId,
            request.tests.length,
            Date.now() - batchStart,
            "Sandbox images for C++ (gcc:13-bookworm / debian:bookworm-slim) are not pre-pulled"
          );
        }

        // 2. Compile C++20 ONCE in cpp_compile container (no stdin.txt, no expected)
        const remainingForCompile = batchDeadlineMs - Date.now();
        if (remainingForCompile < MIN_TEST_REMAINING_MS) {
          return {
            runId: request.runId,
            verdictSummary: "Time Limit",
            passedTests: 0,
            totalTests: request.tests.length,
            totalDurationMs: Date.now() - batchStart,
            hitBatchCeiling: true,
            results: [],
          };
        }

        let compileStep: Awaited<ReturnType<RunnerExecutor["runContainerStep"]>>;
        try {
          compileStep = await this.runContainerStep({
            profile: "cpp_compile",
            image: PINNED_SANDBOX_IMAGES.cppCompile,
            cmd: [
              "sh",
              "-c",
              "g++ -pipe -std=c++20 -O2 -static-libstdc++ -static-libgcc -o /tmp/a.out /work/main.cpp 1>&2 && exec cat /tmp/a.out",
            ],
            entries: [this.textEntry("main.cpp", request.source, 0o444)],
            timeLimitMs: Math.min(this.cppCompileTimeMs, remainingForCompile),
            collectBinaryStdout: true,
            isCompileStep: true,
            signal,
          });
        } catch (err) {
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "judge.cpp_compile_error",
              runId: request.runId,
              errorName: err instanceof Error ? err.name : "Error",
            })
          );
          return this.judgeInternalErrorResponse(
            request.runId,
            request.tests.length,
            Date.now() - batchStart,
            "Sandbox execution failed; please retry."
          );
        }
        compileDurationMs = compileStep.durationMs;

        if (signal?.aborted) {
          return {
            runId: request.runId,
            verdictSummary: "Internal Error",
            passedTests: 0,
            totalTests: request.tests.length,
            compileDurationMs,
            totalDurationMs: Date.now() - batchStart,
            hitBatchCeiling: false,
            results: [],
          };
        }

        if (compileStep.verdict !== "Completed") {
          const safeCompileStderr = sanitizeCompileStderr(compileStep.stderr);
          return {
            runId: request.runId,
            verdictSummary: compileStep.verdict,
            passedTests: 0,
            totalTests: request.tests.length,
            compileDurationMs,
            compileStderr: safeCompileStderr,
            totalDurationMs: Date.now() - batchStart,
            hitBatchCeiling: false,
            results: [],
          };
        }

        if (compileStep.binaryStdoutBytes === 0) {
          return this.judgeInternalErrorResponse(
            request.runId,
            request.tests.length,
            Date.now() - batchStart,
            "C++ compilation succeeded with empty binary",
            compileDurationMs
          );
        }

        // Keep chunk array directly (NEVER Buffer.concat) to stay inside 128 MiB runner RAM.
        binaryChunks = compileStep.binaryStdoutChunks;
        binaryBytes = compileStep.binaryStdoutBytes;
      }

      // 3. Execute tests sequentially in fresh disposable runtime containers
      const results: RunnerJudgeTestResult[] = [];
      let passedTests = 0;
      let hitBatchCeiling = false;
      let aborted = false;

      const sortedTests = [...request.tests].sort((a, b) => a.index - b.index);
      const sourceEntry =
        request.language === "python"
          ? this.textEntry("main.py", request.source, 0o444)
          : request.language === "javascript"
            ? this.textEntry("main.js", request.source, 0o444)
            : null;

      for (const test of sortedTests) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }

        const remainingMs = batchDeadlineMs - Date.now();
        if (remainingMs < MIN_TEST_REMAINING_MS) {
          hitBatchCeiling = true;
          break;
        }

        const stepAdmission = await this.checkAdmission(RUN_MEMORY_MB);
        if (!stepAdmission.allowed) {
          results.push({
            index: test.index,
            verdict: "Internal Error",
            timeMs: 0,
            actual: "",
            stderr: "Insufficient host memory headroom; please retry.",
          });
          break;
        }

        const effectiveTimeLimitMs = Math.min(test.timeLimitMs, remainingMs);
        const stdinEntry = this.textEntry("stdin.txt", test.input, 0o444);

        let step: StepResult;
        try {
          if (request.language === "python") {
            step = await this.runContainerStep({
              profile: "execution",
              image: PINNED_SANDBOX_IMAGES.python,
              cmd: ["sh", "-c", "exec python3 -B /work/main.py < /work/stdin.txt"],
              entries: [sourceEntry!, stdinEntry],
              timeLimitMs: effectiveTimeLimitMs,
              collectBinaryStdout: false,
              isCompileStep: false,
              signal,
            });
          } else if (request.language === "javascript") {
            step = await this.runContainerStep({
              profile: "execution",
              image: PINNED_SANDBOX_IMAGES.javascript,
              cmd: ["sh", "-c", "exec node /work/main.js < /work/stdin.txt"],
              entries: [sourceEntry!, stdinEntry],
              timeLimitMs: effectiveTimeLimitMs,
              collectBinaryStdout: false,
              isCompileStep: false,
              signal,
            });
          } else {
            step = await this.runContainerStep({
              profile: "execution",
              image: PINNED_SANDBOX_IMAGES.cppRun,
              cmd: ["sh", "-c", "exec /work/a.out < /work/stdin.txt"],
              entries: [
                {
                  name: "a.out",
                  mode: 0o555,
                  size: binaryBytes,
                  chunks: binaryChunks!,
                },
                stdinEntry,
              ],
              timeLimitMs: effectiveTimeLimitMs,
              collectBinaryStdout: false,
              isCompileStep: false,
              signal,
            });
          }
        } catch (err) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "judge.test_step_error",
              runId: request.runId,
              testIndex: test.index,
              errorName: err instanceof Error ? err.name : "Error",
            })
          );
          results.push({
            index: test.index,
            verdict: "Internal Error",
            timeMs: 0,
            actual: "",
            stderr: "Sandbox execution failed; please retry.",
          });
          break;
        }

        if (signal?.aborted) {
          aborted = true;
          break;
        }

        // Strict Node-side comparison; expected outputs NEVER enter any container
        let verdict: JudgeTestVerdict;
        if (step.verdict === "Completed") {
          const actualNorm = normalizeJudgeOutput(step.stdout);
          const expectedNorm = normalizeJudgeOutput(test.expected);
          verdict = actualNorm === expectedNorm ? "Accepted" : "Wrong Answer";
        } else {
          verdict = step.verdict;
        }

        if (verdict === "Accepted") {
          passedTests++;
        }

        const safeActual = truncateUtf8ToBytes(
          stripAnsiAndControl(step.stdout),
          JUDGE_DETAIL_FIELD_MAX_BYTES
        ).text;
        const safeStderr = truncateUtf8ToBytes(
          stripAnsiAndControl(step.stderr),
          JUDGE_DETAIL_FIELD_MAX_BYTES
        ).text;

        results.push({
          index: test.index,
          verdict,
          timeMs: step.durationMs,
          actual: safeActual,
          stderr: safeStderr,
        });

        if (request.stopOnFirstFatal && FATAL_JUDGE_VERDICTS.has(verdict)) {
          break;
        }
      }

      const verdicts = results.map((r) => r.verdict);
      const verdictSummary = aborted
        ? "Internal Error"
        : resolveSubmissionSummaryVerdict(verdicts, {
            hitBatchCeiling,
            expectedTotalTests: request.tests.length,
          });

      return {
        runId: request.runId,
        verdictSummary,
        passedTests,
        totalTests: request.tests.length,
        ...(compileDurationMs !== undefined ? { compileDurationMs } : {}),
        totalDurationMs: Date.now() - batchStart,
        hitBatchCeiling,
        results,
      };
    } finally {
      binaryChunks = null;
      binaryBytes = 0;
      this.activeRun = null;
    }
  }

  private textEntry(name: string, text: string, mode: number): TarStreamEntry {
    const buf = Buffer.from(text, "utf8");
    return {
      name,
      mode,
      size: buf.length,
      chunks: buf.length > 0 ? [buf] : [],
    };
  }

  private async runContainerStep(params: {
    profile: SandboxProfileName;
    image: PinnedSandboxImage;
    cmd: readonly string[];
    entries: readonly TarStreamEntry[];
    timeLimitMs: number;
    collectBinaryStdout: boolean;
    isCompileStep: boolean;
    signal?: AbortSignal;
  }): Promise<StepResult> {
    const spec = buildSandboxContainerSpec(params.profile, params.image, params.cmd);
    const containerId = await this.docker.createContainer(spec);
    this.activeContainerIds.add(containerId);

    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let attachDestroy: (() => void) | null = null;
    let onAbort: (() => void) | null = null;
    let watchdogFired = false;
    let outputCapKillTriggered = false;

    try {
      await this.docker.putArchive(containerId, "/work", params.entries);

      const attached = await this.docker.attachContainer(containerId, {
        maxCombinedOutputBytes: this.maxOutputBytes,
        retainRawPerStreamBytes: RUN_RETAIN_STREAM_BYTES * 2,
        collectBinaryStdout: params.collectBinaryStdout,
        maxBinaryStdoutBytes: RUN_CPP_BINARY_MAX_BYTES,
        onOutputCapExceeded: () => {
          outputCapKillTriggered = true;
          void this.docker.killContainer(containerId, "SIGKILL").catch(() => {});
        },
      });
      attachDestroy = attached.destroy;

      if (params.signal) {
        onAbort = () => {
          void this.docker.killContainer(containerId, "SIGKILL").catch(() => {});
          attached.destroy();
        };
        if (params.signal.aborted) {
          onAbort();
          throw new Error("Execution aborted");
        }
        params.signal.addEventListener("abort", onAbort, { once: true });
      }

      if (params.signal?.aborted) {
        throw new Error("Execution aborted");
      }

      await this.docker.startContainer(containerId);

      // Start elapsedMs and watchdog strictly AFTER attach + startContainer() finish.
      const startedAt = Date.now();
      watchdog = setTimeout(() => {
        watchdogFired = true;
        void this.docker.killContainer(containerId, "SIGKILL").catch(() => {});
        attached.destroy();
      }, params.timeLimitMs + 100);

      const waitResult = await this.docker.waitContainer(
        containerId,
        params.timeLimitMs + 5_000
      );

      const elapsedMs = Date.now() - startedAt;

      if (params.signal?.aborted) {
        throw new Error("Execution aborted");
      }

      // Wait briefly for the attached TCP stream to flush and close cleanly
      let attachDrainTimer: ReturnType<typeof setTimeout> | null = null;
      const attachResult: AttachStreamResult = await Promise.race([
        attached.done,
        new Promise<AttachStreamResult>((resolve) => {
          attachDrainTimer = setTimeout(() => {
            attached.destroy();
            void attached.done.then(resolve);
          }, 1_500);
        }),
      ]);
      if (attachDrainTimer) {
        clearTimeout(attachDrainTimer);
      }

      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      const inspectState = await this.docker.inspectContainer(containerId);
      const exitCode = Number.isInteger(inspectState.ExitCode)
        ? inspectState.ExitCode
        : waitResult.StatusCode;
      const outputCapExceeded = attachResult.outputCapExceeded || outputCapKillTriggered;
      const deadlineReached = elapsedMs >= params.timeLimitMs;
      const stderrRawStr = attachResult.stderrRaw.toString("utf8");

      const verdictInput: VerdictInput = {
        oomKilled: inspectState.OOMKilled === true,
        watchdogFired,
        exitCode,
        deadlineReached,
        outputCapExceeded,
        isCompileStep: params.isCompileStep,
        stderrRaw: stderrRawStr,
      };
      const verdict = resolveStepVerdict(verdictInput);
      const oomKilled = verdict === "Memory Limit" || inspectState.OOMKilled === true;

      const sanitizedStdout = truncateUtf8ToBytes(
        stripAnsiAndControl(attachResult.stdoutRaw.toString("utf8")),
        RUN_RETAIN_STREAM_BYTES
      );
      const sanitizedStderr = truncateUtf8ToBytes(
        stripAnsiAndControl(stderrRawStr),
        RUN_RETAIN_STREAM_BYTES
      );

      return {
        verdict,
        exitCode,
        signal: exitCodeToSignal(exitCode),
        stdout: sanitizedStdout.text,
        stderr: sanitizedStderr.text,
        stdoutTruncated: sanitizedStdout.truncated || attachResult.stdoutTruncatedRaw,
        stderrTruncated: sanitizedStderr.truncated || attachResult.stderrTruncatedRaw,
        outputCapExceeded,
        oomKilled,
        timedOut: verdict === "Time Limit",
        durationMs: elapsedMs,
        totalOutputBytes: attachResult.totalOutputBytes,
        binaryStdoutChunks: attachResult.binaryStdoutChunks,
        binaryStdoutBytes: attachResult.binaryStdoutBytes,
      };
    } finally {
      if (watchdog) clearTimeout(watchdog);
      if (params.signal && onAbort) {
        params.signal.removeEventListener("abort", onAbort);
      }
      if (attachDestroy) attachDestroy();
      await this.forceRemoveWithRetry(containerId);
      // Always release tracking after bounded retries so SandboxJanitor can sweep
      // any container that survived a prolonged Docker daemon stall.
      this.activeContainerIds.delete(containerId);
    }
  }

  private async forceRemoveWithRetry(containerId: string): Promise<boolean> {
    const backoffsMs = [0, 200, 600];
    let lastError: unknown = null;

    for (let attempt = 0; attempt < backoffsMs.length; attempt++) {
      const waitMs = backoffsMs[attempt]!;
      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      }
      try {
        await this.docker.removeContainer(containerId, { force: true, v: true });
        return true;
      } catch (err) {
        lastError = err;
      }
    }

    console.error(
      `[runner] failed to force-remove container ${containerId} after ${backoffsMs.length} attempts:`,
      lastError instanceof Error ? lastError.message : lastError
    );
    return false;
  }

  private toExecuteResponse(
    runId: string,
    step: StepResult,
    totalDurationMs: number,
    compileDurationMs?: number
  ): RunnerExecuteResponse {
    return {
      runId,
      verdict: step.verdict,
      exitCode: step.exitCode,
      signal: step.signal,
      stdout: step.stdout,
      stderr: step.stderr,
      truncated: step.stdoutTruncated || step.stderrTruncated || step.outputCapExceeded,
      stdoutTruncated: step.stdoutTruncated,
      stderrTruncated: step.stderrTruncated,
      ...(compileDurationMs !== undefined ? { compileDurationMs } : {}),
      durationMs: totalDurationMs,
      peakOutputBytes: step.totalOutputBytes,
      oomKilled: step.oomKilled,
      timedOut: step.timedOut,
    };
  }

  private internalErrorResponse(
    runId: string,
    message: string,
    durationMs: number,
    compileDurationMs?: number
  ): RunnerExecuteResponse {
    return {
      runId,
      verdict: "Internal Error",
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: message,
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      ...(compileDurationMs !== undefined ? { compileDurationMs } : {}),
      durationMs,
      peakOutputBytes: 0,
      oomKilled: false,
      timedOut: false,
    };
  }

  private judgeInternalErrorResponse(
    runId: string,
    totalTests: number,
    durationMs: number,
    message: string,
    compileDurationMs?: number
  ): RunnerJudgeResponse {
    return {
      runId,
      verdictSummary: "Internal Error",
      passedTests: 0,
      totalTests,
      ...(compileDurationMs !== undefined ? { compileDurationMs } : {}),
      compileStderr: truncateUtf8ToBytes(
        stripAnsiAndControl(message),
        JUDGE_COMPILE_STDERR_MAX_BYTES
      ).text,
      totalDurationMs: durationMs,
      hitBatchCeiling: false,
      results: [],
    };
  }
}
