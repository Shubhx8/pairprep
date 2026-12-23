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
}

/**
 * Enforces strict verdict precedence:
 * (a) State.OOMKilled === true -> Memory Limit
 * (b) watchdogFired || exitCode === 124 || (exitCode === 137 && !OOMKilled && deadlineReached) -> Time Limit
 * (c) outputCapExceeded -> Output Limit
 * (d) exitCode === 0 -> Completed
 * (e) else -> Compile Error (compile step) or Runtime Error (execution step)
 */
export function resolveStepVerdict(input: VerdictInput): RunVerdict {
  if (input.oomKilled === true) {
    return "Memory Limit";
  }

  if (
    input.watchdogFired ||
    input.exitCode === 124 ||
    (input.exitCode === 137 && !input.oomKilled && input.deadlineReached)
  ) {
    return "Time Limit";
  }

  if (input.outputCapExceeded) {
    return "Output Limit";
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

  async checkAdmission(runMemoryMb: number = RUN_MEMORY_MB) {
    return checkMemoryAdmission(runMemoryMb, {
      meminfoPath: this.options.meminfoPath,
      platform: this.options.platform,
    });
  }

  async execute(request: RunnerExecuteRequest): Promise<RunnerExecuteResponse> {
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
          cmd: [
            "timeout",
            "-s",
            "KILL",
            String(Math.ceil(this.wallTimeMs / 1000)),
            "sh",
            "-c",
            "exec python3 -B /work/main.py < /work/stdin.txt",
          ],
          entries: [
            this.textEntry("main.py", request.source, 0o444),
            this.textEntry("stdin.txt", request.stdin, 0o444),
          ],
          timeLimitMs: this.wallTimeMs,
          collectBinaryStdout: false,
          isCompileStep: false,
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
          cmd: [
            "timeout",
            "-s",
            "KILL",
            String(Math.ceil(this.wallTimeMs / 1000)),
            "sh",
            "-c",
            "exec node /work/main.js < /work/stdin.txt",
          ],
          entries: [
            this.textEntry("main.js", request.source, 0o444),
            this.textEntry("stdin.txt", request.stdin, 0o444),
          ],
          timeLimitMs: this.wallTimeMs,
          collectBinaryStdout: false,
          isCompileStep: false,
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
          "timeout",
          "-s",
          "KILL",
          String(Math.ceil(this.cppCompileTimeMs / 1000)),
          "sh",
          "-c",
          "g++ -pipe -std=c++20 -O2 -static-libstdc++ -static-libgcc -o /tmp/a.out /work/main.cpp 1>&2 && exec cat /tmp/a.out",
        ],
        entries: [this.textEntry("main.cpp", request.source, 0o444)],
        timeLimitMs: this.cppCompileTimeMs,
        collectBinaryStdout: true,
        isCompileStep: true,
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
        cmd: [
          "timeout",
          "-s",
          "KILL",
          String(Math.ceil(this.wallTimeMs / 1000)),
          "sh",
          "-c",
          "exec /work/a.out < /work/stdin.txt",
        ],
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
  }): Promise<StepResult> {
    const spec = buildSandboxContainerSpec(params.profile, params.image, params.cmd);
    const containerId = await this.docker.createContainer(spec);
    this.activeContainerIds.add(containerId);

    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let attachDestroy: (() => void) | null = null;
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

      const startedAt = Date.now();
      watchdog = setTimeout(() => {
        watchdogFired = true;
        void this.docker.killContainer(containerId, "SIGKILL").catch(() => {});
        attached.destroy();
      }, params.timeLimitMs + 750);

      await this.docker.startContainer(containerId);

      const waitResult = await this.docker.waitContainer(
        containerId,
        params.timeLimitMs + 5_000
      );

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

      const elapsedMs = Date.now() - startedAt;
      const inspectState = await this.docker.inspectContainer(containerId);
      const exitCode = Number.isInteger(inspectState.ExitCode)
        ? inspectState.ExitCode
        : waitResult.StatusCode;
      const oomKilled = inspectState.OOMKilled === true;
      const outputCapExceeded = attachResult.outputCapExceeded || outputCapKillTriggered;
      const deadlineReached = elapsedMs >= params.timeLimitMs - 250;

      const verdict = resolveStepVerdict({
        oomKilled,
        watchdogFired,
        exitCode,
        deadlineReached,
        outputCapExceeded,
        isCompileStep: params.isCompileStep,
      });

      const sanitizedStdout = truncateUtf8ToBytes(
        stripAnsiAndControl(attachResult.stdoutRaw.toString("utf8")),
        RUN_RETAIN_STREAM_BYTES
      );
      const sanitizedStderr = truncateUtf8ToBytes(
        stripAnsiAndControl(attachResult.stderrRaw.toString("utf8")),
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
}
