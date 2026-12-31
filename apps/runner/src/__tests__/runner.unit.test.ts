import http from "node:http";
import { Writable } from "node:stream";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type {
  AttachStreamOptions,
  AttachedContainerStream,
  DockerClient,
  DockerContainerSummary,
  DockerInspectState,
} from "../dockerClient.js";
import { DockerMuxAccumulator } from "../dockerClient.js";
import {
  isStepOomKilled,
  resolveStepVerdict,
  RunnerBusyError,
  RunnerExecutor,
} from "../executor.js";
import { PINNED_SANDBOX_IMAGES } from "../images.js";
import { SandboxJanitor, runJanitorSweep } from "../janitor.js";
import { checkMemoryAdmission, parseProcMemAvailableMb } from "../meminfo.js";
import {
  buildSandboxContainerSpec,
  SANDBOX_SECURITY_OPTIONS,
  type DockerCreateContainerSpec,
} from "../sandboxOptions.js";
import { createRunnerServer, verifyRunnerSecret } from "../server.js";
import { computeTarTotalLength, writeTarArchiveToStream } from "../tarStream.js";

function encodeDockerFrame(streamType: 1 | 2, payload: Buffer): Buffer {
  const header = Buffer.alloc(8, 0);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

class FakeDockerClient implements DockerClient {
  public callLog: string[] = [];
  public createdSpecs: DockerCreateContainerSpec[] = [];
  public uploadedArchives: Array<{
    containerId: string;
    targetPath: string;
    names: string[];
    modes: number[];
    sizes: number[];
  }> = [];
  public removedContainers: string[] = [];
  public killedContainers: string[] = [];
  public labeledContainers: DockerContainerSummary[] = [];

  public onWait: (
    containerId: string,
    callIndex: number
  ) => Promise<{
    exitCode: number;
    oomKilled?: boolean;
    frames?: Buffer[];
    delayMs?: number;
  }> = async () => ({
    exitCode: 0,
    oomKilled: false,
    frames: [encodeDockerFrame(1, Buffer.from("hello\n"))],
  });

  private nextId = 1;
  private states = new Map<string, DockerInspectState>();
  private attachedStreams = new Map<
    string,
    {
      acc: DockerMuxAccumulator;
      resolveDone: (res: ReturnType<DockerMuxAccumulator["finish"]>) => void;
    }
  >();

  async ping(): Promise<void> {
    this.callLog.push("ping");
  }

  async inspectImage(_image: string): Promise<boolean> {
    this.callLog.push("inspectImage");
    return true;
  }

  async listLabeledContainers(
    _label: string
  ): Promise<readonly DockerContainerSummary[]> {
    this.callLog.push("listLabeledContainers");
    return this.labeledContainers;
  }

  async createContainer(spec: DockerCreateContainerSpec): Promise<string> {
    this.callLog.push("createContainer");
    this.createdSpecs.push(spec);
    const id = `fake-ctr-${this.nextId++}`;
    this.states.set(id, {
      Status: "created",
      Running: false,
      ExitCode: 0,
      OOMKilled: false,
      Error: "",
    });
    return id;
  }

  async putArchive(
    containerId: string,
    targetPath: string,
    entries: readonly {
      name: string;
      mode: number;
      size: number;
      chunks: readonly Buffer[];
    }[]
  ): Promise<void> {
    this.callLog.push(`putArchive:${containerId}`);
    this.uploadedArchives.push({
      containerId,
      targetPath,
      names: entries.map((e) => e.name),
      modes: entries.map((e) => e.mode),
      sizes: entries.map((e) => e.size),
    });
  }

  async attachContainer(
    containerId: string,
    options: AttachStreamOptions
  ): Promise<AttachedContainerStream> {
    this.callLog.push(`attachContainer:${containerId}`);
    const acc = new DockerMuxAccumulator(options);
    let resolveDone!: (res: ReturnType<DockerMuxAccumulator["finish"]>) => void;
    const done = new Promise<ReturnType<DockerMuxAccumulator["finish"]>>((r) => {
      resolveDone = r;
    });
    this.attachedStreams.set(containerId, { acc, resolveDone });
    return {
      done,
      destroy: () => {
        resolveDone(acc.finish());
      },
    };
  }

  async startContainer(containerId: string): Promise<void> {
    this.callLog.push(`startContainer:${containerId}`);
  }

  async waitContainer(
    containerId: string,
    _timeoutMs: number
  ): Promise<{ StatusCode: number }> {
    this.callLog.push(`waitContainer:${containerId}`);
    const idx = this.createdSpecs.length;
    const outcome = await this.onWait(containerId, idx);
    if (outcome.delayMs) {
      await new Promise((r) => setTimeout(r, outcome.delayMs));
    }
    const attached = this.attachedStreams.get(containerId);
    if (attached) {
      for (const frame of outcome.frames ?? []) {
        if (!attached.acc.feed(frame)) break;
      }
      attached.resolveDone(attached.acc.finish());
    }
    this.states.set(containerId, {
      Status: "exited",
      Running: false,
      ExitCode: outcome.exitCode,
      OOMKilled: outcome.oomKilled ?? false,
      Error: "",
    });
    return { StatusCode: outcome.exitCode };
  }

  async inspectContainer(containerId: string): Promise<DockerInspectState> {
    this.callLog.push(`inspectContainer:${containerId}`);
    return (
      this.states.get(containerId) ?? {
        Status: "exited",
        Running: false,
        ExitCode: 0,
        OOMKilled: false,
        Error: "",
      }
    );
  }

  async killContainer(containerId: string): Promise<void> {
    this.callLog.push(`killContainer:${containerId}`);
    this.killedContainers.push(containerId);
  }

  async removeContainer(containerId: string): Promise<void> {
    this.callLog.push(`removeContainer:${containerId}`);
    this.removedContainers.push(containerId);
  }
}

describe("apps/runner unit suite", () => {
  let tmpDir: string;
  let meminfoFile: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "pairprep-runner-unit-"));
    meminfoFile = join(tmpDir, "meminfo");
    await writeFile(meminfoFile, "MemTotal: 1000000 kB\nMemAvailable: 500000 kB\n");
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("enforces frozen hard-coded sandbox options that cannot be mutated or altered", () => {
    expect(Object.isFrozen(SANDBOX_SECURITY_OPTIONS)).toBe(true);
    expect(Object.isFrozen(SANDBOX_SECURITY_OPTIONS.HostConfigBase)).toBe(true);
    expect(Object.isFrozen(SANDBOX_SECURITY_OPTIONS.Labels)).toBe(true);

    const spec = buildSandboxContainerSpec("execution", PINNED_SANDBOX_IMAGES.python, [
      "python3",
      "/work/main.py",
    ]);

    expect(Object.isFrozen(spec)).toBe(true);
    expect(Object.isFrozen(spec.HostConfig)).toBe(true);
    expect(spec.HostConfig.Memory).toBe(spec.HostConfig.MemorySwap);
    expect(spec.HostConfig.Memory).toBe(128 * 1024 * 1024);
    expect(spec.HostConfig.NanoCpus).toBe(500_000_000);
    expect(spec.HostConfig.CpuShares).toBe(256);
    expect(spec.HostConfig.PidsLimit).toBe(64);
    expect(spec.HostConfig.NetworkMode).toBe("none");
    expect(spec.NetworkDisabled).toBe(true);
    expect(spec.HostConfig.ReadonlyRootfs).toBe(true);
    expect(spec.Volumes).toEqual({ "/work": {} });
    expect(spec.HostConfig.Tmpfs["/tmp"]).toContain("noexec");
    expect(spec.HostConfig.CapDrop).toEqual(["ALL"]);
    expect(spec.HostConfig.SecurityOpt).toEqual(["no-new-privileges:true"]);
    expect(spec.User).toBe("10001:10001");
    expect(spec.HostConfig.OomScoreAdj).toBe(1000);
    expect(spec.HostConfig.LogConfig).toEqual({ Type: "none" });
    expect(spec.Labels).toEqual({ pairprep: "sandbox" });

    expect(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (spec.HostConfig as any).NetworkMode = "bridge";
    }).toThrow(TypeError);
    expect(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (SANDBOX_SECURITY_OPTIONS.HostConfigBase as any).PidsLimit = 9999;
    }).toThrow(TypeError);
  });

  it("enforces strict verdict precedence (OOM > Time Limit > Output Limit > Exit 0 > Error)", () => {
    expect(
      resolveStepVerdict({
        oomKilled: true,
        watchdogFired: true,
        exitCode: 124,
        deadlineReached: true,
        outputCapExceeded: true,
        isCompileStep: false,
      })
    ).toBe("Memory Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: true,
        exitCode: 137,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Time Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 124,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Time Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 137,
        deadlineReached: true,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Time Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 137,
        deadlineReached: true,
        outputCapExceeded: true,
        isCompileStep: false,
      })
    ).toBe("Output Limit");

    // PID-1 SIGKILL (137) without watchdog/deadline/output-cap -> Memory Limit (T19 cgroup v2 race fix)
    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 137,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Memory Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 0,
        deadlineReached: false,
        outputCapExceeded: true,
        isCompileStep: false,
      })
    ).toBe("Output Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 0,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Completed");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 1,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: true,
      })
    ).toBe("Compile Error");
  });

  it("streams ustar archives directly without double-copying payload buffers", async () => {
    const chunkA = Buffer.alloc(1024 * 1024, 0x41);
    const chunkB = Buffer.alloc(1024 * 1024, 0x42);
    const stdinBuf = Buffer.from("input line\n", "utf8");
    const entries = [
      {
        name: "a.out",
        mode: 0o555,
        size: chunkA.length + chunkB.length,
        chunks: [chunkA, chunkB],
      },
      { name: "stdin.txt", mode: 0o444, size: stdinBuf.length, chunks: [stdinBuf] },
    ];

    const writeLengths: number[] = [];
    let totalWritten = 0;
    let firstHeader: Buffer | null = null;
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        if (!firstHeader) {
          firstHeader = Buffer.from(chunk);
        }
        writeLengths.push(chunk.length);
        totalWritten += chunk.length;
        callback();
      },
    });

    await writeTarArchiveToStream(sink, entries);
    expect(totalWritten).toBe(computeTarTotalLength(entries));
    // Verify each 1 MiB chunk was passed directly rather than combined into a 2 MiB buffer
    expect(Math.max(...writeLengths)).toBe(1024 * 1024);
    expect(firstHeader!.subarray(257, 263).toString("ascii")).toBe("ustar\0");
    expect(firstHeader!.subarray(100, 107).toString("ascii")).toBe("0000555");
  });

  it("enforces /proc/meminfo MemAvailable busy gate and fails closed when missing on Linux", async () => {
    expect(parseProcMemAvailableMb("MemAvailable:   467968 kB\n")).toBe(457);

    // 253 MiB passes 128 + 120 = 248, fails 192 + 120 = 312
    await writeFile(meminfoFile, "MemAvailable:   259072 kB\n");
    const okRun = await checkMemoryAdmission(128, {
      meminfoPath: meminfoFile,
      platform: "linux",
    });
    expect(okRun).toEqual({ allowed: true, memAvailableMb: 253, requiredMb: 248 });

    const denyCpp = await checkMemoryAdmission(192, {
      meminfoPath: meminfoFile,
      platform: "linux",
    });
    expect(denyCpp).toEqual({ allowed: false, memAvailableMb: 253, requiredMb: 312 });

    const missingOnLinux = await checkMemoryAdmission(128, {
      meminfoPath: join(tmpDir, "missing-meminfo"),
      platform: "linux",
    });
    expect(missingOnLinux.allowed).toBe(false);
  });

  it("janitor skips active containers and deletes only pairprep=sandbox containers > 30s old", async () => {
    const docker = new FakeDockerClient();
    const now = 1_700_000_000_000;
    docker.labeledContainers = [
      { Id: "active-old", Created: Math.floor((now - 60_000) / 1000) },
      { Id: "stale-old", Created: Math.floor((now - 45_000) / 1000) },
      { Id: "fresh", Created: Math.floor((now - 10_000) / 1000) },
    ];

    const res = await runJanitorSweep({
      docker,
      activeContainerIds: new Set(["active-old"]),
      nowMs: now,
      maxAgeMs: 30_000,
    });
    expect(res).toEqual({ scanned: 3, removed: 1, skippedActive: 1 });
    expect(docker.removedContainers).toEqual(["stale-old"]);

    const janitor = new SandboxJanitor(docker, new Set(["active-old"]));
    expect(typeof janitor.start).toBe("function");
    janitor.stop();
  });

  it("attaches before start, streams stdin via /work/stdin.txt, and passes -std=c++20 without sha256sum", async () => {
    const docker = new FakeDockerClient();
    docker.onWait = async (_id, callIndex) => {
      if (callIndex === 1) {
        return { exitCode: 0, frames: [encodeDockerFrame(1, Buffer.from("BIN"))] };
      }
      return { exitCode: 0, frames: [encodeDockerFrame(1, Buffer.from("sum=3\n"))] };
    };

    const executor = new RunnerExecutor(docker, {
      meminfoPath: meminfoFile,
      platform: "linux",
    });

    const res = await executor.execute({
      runId: "cpp-run-1",
      language: "cpp",
      source: "#include <iostream>\nint main(){ std::cout << 3; }",
      stdin: "1 2\n",
    });

    expect(res.verdict).toBe("Completed");
    expect(res.stdout).toBe("sum=3\n");
    // Ensure attachContainer occurred before startContainer for both steps
    const attachIdx1 = docker.callLog.indexOf("attachContainer:fake-ctr-1");
    const startIdx1 = docker.callLog.indexOf("startContainer:fake-ctr-1");
    expect(attachIdx1).toBeGreaterThan(-1);
    expect(attachIdx1).toBeLessThan(startIdx1);

    // Check C++ compile command uses -std=c++20 and no sha256sum
    const compileCmd = docker.createdSpecs[0]!.Cmd.join(" ");
    expect(compileCmd).toContain("-std=c++20");
    expect(compileCmd).not.toContain("sha256sum");

    // Check execution step uploads a.out + stdin.txt (0444) and redirects < /work/stdin.txt
    expect(docker.uploadedArchives[1]!.names).toEqual(["a.out", "stdin.txt"]);
    expect(docker.uploadedArchives[1]!.modes[1]).toBe(0o444);
    expect(docker.createdSpecs[1]!.Cmd.join(" ")).toContain("< /work/stdin.txt");
  });

  it("enforces single-job 503 RUNNER_BUSY concurrency, timingSafeEqual secret, and body size cap", async () => {
    expect(verifyRunnerSecret("super-secret-runner-key", "super-secret-runner-key")).toBe(
      true
    );
    expect(verifyRunnerSecret("super-secret-runner-kex", "super-secret-runner-key")).toBe(
      false
    );
    expect(verifyRunnerSecret("short", "super-secret-runner-key")).toBe(false);

    const docker = new FakeDockerClient();
    let releaseFirst!: () => void;
    const blockFirst = new Promise<void>((r) => {
      releaseFirst = r;
    });
    docker.onWait = async () => {
      await blockFirst;
      return { exitCode: 0, frames: [encodeDockerFrame(1, Buffer.from("done\n"))] };
    };

    const executor = new RunnerExecutor(docker, {
      meminfoPath: meminfoFile,
      platform: "linux",
    });
    const secret = "runner-test-secret-at-least-16";
    const server = createRunnerServer({
      executor,
      docker,
      runnerSecret: secret,
      maxBodyBytes: 4096,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    const sendReq = (
      body: string,
      reqSecret = secret
    ): Promise<{ status: number; json: Record<string, unknown> }> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port,
            path: "/execute",
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(body)),
              "X-Runner-Secret": reqSecret,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                json: JSON.parse(Buffer.concat(chunks).toString("utf8")),
              })
            );
          }
        );
        req.on("error", reject);
        req.write(body);
        req.end();
      });

    try {
      // 1. Wrong secret -> 401
      const badAuth = await sendReq(
        JSON.stringify({ runId: "r0", language: "python", source: "print(1)" }),
        "wrong-secret-same-length-1234"
      );
      expect(badAuth.status).toBe(401);

      // 2. Oversized payload -> 413
      const huge = await sendReq(
        JSON.stringify({
          runId: "r-big",
          language: "python",
          source: "x".repeat(5000),
        })
      );
      expect(huge.status).toBe(413);

      // 3. Concurrent execution -> 503 RUNNER_BUSY
      const firstPromise = sendReq(
        JSON.stringify({ runId: "r1", language: "python", source: "print(1)" })
      );
      // Give event loop a tick for r1 to enter waitContainer
      await new Promise((r) => setTimeout(r, 30));

      const secondRes = await sendReq(
        JSON.stringify({ runId: "r2", language: "python", source: "print(2)" })
      );
      expect(secondRes.status).toBe(503);
      expect((secondRes.json.error as { code: string }).code).toBe("RUNNER_BUSY");

      releaseFirst();
      const firstRes = await firstPromise;
      expect(firstRes.status).toBe(200);
      expect(firstRes.json.verdict).toBe("Completed");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("retries force-removal in finally when startContainer times out and clears activeContainerIds", async () => {
    const docker = new FakeDockerClient();
    const originalStart = docker.startContainer.bind(docker);
    docker.startContainer = async (id: string) => {
      await originalStart(id);
      throw new Error(
        `Docker API request timed out after 10000ms: /containers/${id}/start`
      );
    };

    let removeAttempts = 0;
    const originalRemove = docker.removeContainer.bind(docker);
    docker.removeContainer = async (id: string) => {
      removeAttempts++;
      if (removeAttempts === 1) {
        throw new Error("Transient Docker daemon timeout during remove");
      }
      await originalRemove(id);
    };

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });

    await expect(
      executor.execute({
        runId: "start-timeout-cleanup",
        language: "python",
        source: "print(1)",
        stdin: "",
      })
    ).rejects.toThrow(/timed out after 10000ms/);

    expect(removeAttempts).toBe(2);
    expect(docker.removedContainers).toHaveLength(1);
    expect(executor.activeContainerIds.size).toBe(0);
    errSpy.mockRestore();
  });

  it("classifies PID-1 137 race and V8 heap OOM accurately without false positives on MemoryError", () => {
    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 137,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Memory Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: true,
        exitCode: 137,
        deadlineReached: true,
        outputCapExceeded: false,
        isCompileStep: false,
      })
    ).toBe("Time Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 134,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
        stderrRaw:
          "FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory",
      })
    ).toBe("Memory Limit");

    expect(
      resolveStepVerdict({
        oomKilled: false,
        watchdogFired: false,
        exitCode: 1,
        deadlineReached: false,
        outputCapExceeded: false,
        isCompileStep: false,
        stderrRaw: "Traceback (most recent call last):\nMemoryError: fake user error\n",
      })
    ).toBe("Runtime Error");
  });

  it("judgeBatch compiles C++ once, never uploads expected outputs, and short-circuits on Compile Error", async () => {
    const docker = new FakeDockerClient();
    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });

    // Compile Error -> 0 runtime containers launched
    docker.onWait = async () => ({
      exitCode: 1,
      oomKilled: false,
      frames: [encodeDockerFrame(2, Buffer.from("main.cpp:1:1: error: oops\n"))],
    });
    const ceRes = await executor.judgeBatch({
      runId: "judge-cpp-ce",
      language: "cpp",
      source: "bad cpp",
      stopOnFirstFatal: true,
      batchWallTimeMs: 25_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "1\n", expected: "CANARY_EXP" },
        { index: 1, timeLimitMs: 2000, input: "2\n", expected: "CANARY_EXP2" },
      ],
    });
    expect(ceRes.verdictSummary).toBe("Compile Error");
    expect(ceRes.results).toEqual([]);
    expect(docker.createdSpecs).toHaveLength(1);
    expect(docker.uploadedArchives[0]!.names).toEqual(["main.cpp"]);

    // Successful C++ compile -> 1 compile + 2 fresh runtime containers, 0 expected files
    const docker2 = new FakeDockerClient();
    const executor2 = new RunnerExecutor(docker2, { meminfoPath: meminfoFile });
    docker2.onWait = async (_id, callIndex) => {
      if (callIndex === 1) {
        return {
          exitCode: 0,
          frames: [encodeDockerFrame(1, Buffer.from("FAKE_ELF_BINARY"))],
        };
      }
      return {
        exitCode: 0,
        frames: [
          encodeDockerFrame(1, Buffer.from(callIndex === 2 ? "ok1\n" : "wrong\n")),
        ],
      };
    };

    const okRes = await executor2.judgeBatch({
      runId: "judge-cpp-ok",
      language: "cpp",
      source: "int main(){}",
      stopOnFirstFatal: true,
      batchWallTimeMs: 25_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "1\n", expected: "ok1" },
        {
          index: 1,
          timeLimitMs: 2000,
          input: "2\n",
          expected: "CANARY_EXP_NEVER_IN_CTR",
        },
      ],
    });

    expect(okRes.verdictSummary).toBe("Wrong Answer");
    expect(okRes.passedTests).toBe(1);
    expect(okRes.totalTests).toBe(2);
    expect(docker2.createdSpecs).toHaveLength(3);
    expect(docker2.removedContainers).toHaveLength(3);
    expect(docker2.uploadedArchives[0]!.names).toEqual(["main.cpp"]);
    expect(docker2.uploadedArchives[1]!.names).toEqual(["a.out", "stdin.txt"]);
    expect(docker2.uploadedArchives[1]!.modes).toEqual([0o555, 0o444]);
    expect(docker2.uploadedArchives[2]!.names).toEqual(["a.out", "stdin.txt"]);
    for (const spec of docker2.createdSpecs) {
      expect(spec.Cmd.join(" ")).not.toContain("timeout");
      expect(spec.Cmd.join(" ")).not.toContain("CANARY_EXP_NEVER_IN_CTR");
    }
  });

  it("POST /judge rejects with 503 RUNNER_BUSY before reading a large body", async () => {
    const docker = new FakeDockerClient();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    docker.onWait = async (_id, idx) => {
      if (idx === 1) await firstGate;
      return { exitCode: 0, frames: [encodeDockerFrame(1, Buffer.from("1\n"))] };
    };

    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });
    const secret = "unit-runner-header-fixture-value";
    const server = createRunnerServer({
      executor,
      docker,
      runnerSecret: secret,
      maxBodyBytes: 192 * 1024,
      maxJudgeBodyBytes: 1_572_864,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    const post = (path: string, body: string) =>
      new Promise<{ status: number; json: Record<string, unknown> }>(
        (resolve, reject) => {
          const buf = Buffer.from(body, "utf8");
          const req = http.request(
            {
              host: "127.0.0.1",
              port,
              path,
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Content-Length": String(buf.length),
                "X-Runner-Secret": secret,
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on("data", (c: Buffer) => chunks.push(c));
              res.on("end", () =>
                resolve({
                  status: res.statusCode ?? 0,
                  json: JSON.parse(Buffer.concat(chunks).toString("utf8")),
                })
              );
            }
          );
          req.on("error", reject);
          req.write(buf);
          req.end();
        }
      );

    try {
      const first = post(
        "/execute",
        JSON.stringify({ runId: "busy-1", language: "python", source: "print(1)" })
      );
      await new Promise((r) => setTimeout(r, 30));

      const busyJudge = await post("/judge", "{invalid-not-even-parsed".repeat(100));
      expect(busyJudge.status).toBe(503);
      expect((busyJudge.json.error as { code: string }).code).toBe("RUNNER_BUSY");

      releaseFirst();
      await first;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("aborts a mid-run step with Execution aborted (never Memory Limit) and removes the container", async () => {
    const docker = new FakeDockerClient();
    const controller = new AbortController();
    docker.onWait = async () => {
      controller.abort();
      return { exitCode: 137, oomKilled: false, frames: [] };
    };

    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });
    await expect(
      executor.execute(
        {
          runId: "abort-mid-run",
          language: "python",
          source: "import time; time.sleep(10)",
          stdin: "",
        },
        controller.signal
      )
    ).rejects.toThrow("Execution aborted");

    expect(docker.killedContainers).toHaveLength(1);
    expect(docker.removedContainers).toHaveLength(1);
    expect(executor.activeContainerIds.size).toBe(0);
  });

  it("returns sanitized static stderr when a per-test container fails (never raw Docker error)", async () => {
    const docker = new FakeDockerClient();
    docker.onWait = async () => {
      throw new Error("docker socket internal detail: /var/run/docker.sock failed");
    };

    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });
    const res = await executor.judgeBatch({
      runId: "judge-docker-err",
      language: "python",
      source: "print(1)",
      timeLimitMs: 1000,
      tests: [{ index: 0, input: "", expected: "1" }],
    });

    expect(res.verdictSummary).toBe("Internal Error");
    expect(res.results).toHaveLength(1);
    expect(res.results[0]?.verdict).toBe("Internal Error");
    expect(res.results[0]?.stderr).toBe("Sandbox execution failed; please retry.");
    expect(res.results[0]?.stderr).not.toContain("docker.sock");
  });

  it("returns Internal Error cleanly when C++ compile step aborts", async () => {
    const docker = new FakeDockerClient();
    const controller = new AbortController();
    docker.onWait = async () => {
      controller.abort();
      return { exitCode: 137, oomKilled: false, frames: [] };
    };

    const executor = new RunnerExecutor(docker, { meminfoPath: meminfoFile });
    const res = await executor.judgeBatch(
      {
        runId: "judge-cpp-abort",
        language: "cpp",
        source: "int main() { return 0; }",
        timeLimitMs: 1000,
        tests: [{ index: 0, input: "", expected: "" }],
      },
      { signal: controller.signal }
    );

    expect(res.verdictSummary).toBe("Internal Error");
    expect(res.passedTests).toBe(0);
    expect(res.totalTests).toBe(1);
    expect(res.results).toEqual([]);
    expect(executor.activeContainerIds.size).toBe(0);
  });

  it("covers isStepOomKilled, signal names, RunnerBusyError guards, missing image, and empty C++ binary", async () => {
    expect(
      isStepOomKilled({
        oomKilled: true,
        outputCapExceeded: false,
        watchdogFired: false,
        deadlineReached: false,
        exitCode: 0,
        isCompileStep: false,
      })
    ).toBe(true);
    expect(
      isStepOomKilled({
        oomKilled: false,
        outputCapExceeded: false,
        watchdogFired: false,
        deadlineReached: false,
        exitCode: 134,
        isCompileStep: false,
        stderrRaw: "FATAL ERROR: JavaScript heap out of memory",
      })
    ).toBe(true);
    expect(
      isStepOomKilled({
        oomKilled: false,
        outputCapExceeded: false,
        watchdogFired: false,
        deadlineReached: false,
        exitCode: 1,
        isCompileStep: false,
      })
    ).toBe(false);

    // Signal mapping branches (SIGTERM=143, SIGSEGV=139, SIGABRT=134, SIG(2)=130)
    const sigDocker = new FakeDockerClient();
    const sigExecutor = new RunnerExecutor(sigDocker, { meminfoPath: meminfoFile });
    for (const [exitCode, expectedSignal] of [
      [143, "SIGTERM"],
      [139, "SIGSEGV"],
      [134, "SIGABRT"],
      [130, "SIG(2)"],
    ] as const) {
      sigDocker.onWait = async () => ({
        exitCode,
        oomKilled: false,
        frames: [],
      });
      const r = await sigExecutor.execute({
        runId: `sig-${exitCode}`,
        language: "python",
        source: "pass",
        stdin: "",
      });
      expect(r.signal).toBe(expectedSignal);
    }

    // Low host memory admission rejection in execute() and judgeBatch()
    const lowMemFile = join(tmpdir(), `pairprep-lowmem-${Date.now()}.txt`);
    await writeFile(lowMemFile, "MemAvailable:       4096 kB\n", "utf8");
    try {
      const lowMemExec = new RunnerExecutor(new FakeDockerClient(), {
        meminfoPath: lowMemFile,
        platform: "linux",
      });
      await expect(
        lowMemExec.execute({
          runId: "low-exec",
          language: "python",
          source: "print(1)",
          stdin: "",
        })
      ).rejects.toBeInstanceOf(RunnerBusyError);
      await expect(
        lowMemExec.judgeBatch({
          runId: "low-judge",
          language: "python",
          source: "print(1)",
          timeLimitMs: 1000,
          tests: [{ index: 0, input: "", expected: "1" }],
        })
      ).rejects.toBeInstanceOf(RunnerBusyError);
      await expect(
        lowMemExec.judgeBatch({
          runId: "low-batch",
          language: "python",
          source: "print(1)",
          batchMode: "single_container",
          wrappedSource: "print(1)",
          driverNonce: "0123456789abcdef0123456789abcdef",
          compareMode: "exact",
          stopOnFirstFatal: false,
          batchWallTimeMs: 2000,
          userLineOffset: 0,
          userEndLine: 1,
          tests: [{ index: 0, timeLimitMs: 1000, input: "[]", expected: "1" }],
        })
      ).rejects.toBeInstanceOf(RunnerBusyError);
    } finally {
      await rm(lowMemFile, { force: true });
    }

    // Missing image in judgeBatch
    const missingImgDocker = new FakeDockerClient();
    missingImgDocker.inspectImage = async () => false;
    const missingImgExec = new RunnerExecutor(missingImgDocker, {
      meminfoPath: meminfoFile,
    });
    const missingRes = await missingImgExec.judgeBatch({
      runId: "missing-img-py",
      language: "python",
      source: "print(1)",
      timeLimitMs: 1000,
      tests: [{ index: 0, input: "", expected: "1" }],
    });
    expect(missingRes.verdictSummary).toBe("Internal Error");

    // Empty C++ binary in execute()
    const emptyBinDocker = new FakeDockerClient();
    emptyBinDocker.onWait = async () => ({
      exitCode: 0,
      oomKilled: false,
      frames: [],
    });
    const emptyBinExec = new RunnerExecutor(emptyBinDocker, { meminfoPath: meminfoFile });
    const emptyBinRes = await emptyBinExec.execute({
      runId: "empty-cpp-bin",
      language: "cpp",
      source: "int main(){return 0;}",
      stdin: "",
    });
    expect(emptyBinRes.verdict).toBe("Internal Error");

    // Concurrent judgeBatch rejected with RunnerBusyError
    const busyDocker = new FakeDockerClient();
    let releaseBusy!: () => void;
    busyDocker.onWait = async () => {
      await new Promise<void>((resolve) => {
        releaseBusy = resolve;
      });
      return { exitCode: 0, oomKilled: false, frames: [] };
    };
    const busyExec = new RunnerExecutor(busyDocker, { meminfoPath: meminfoFile });
    const p1 = busyExec.execute({
      runId: "hold-1",
      language: "python",
      source: "print(1)",
      stdin: "",
    });
    await new Promise((r) => setTimeout(r, 20));
    await expect(
      busyExec.judgeBatch({
        runId: "busy-judge",
        language: "python",
        source: "print(1)",
        timeLimitMs: 1000,
        tests: [{ index: 0, input: "", expected: "1" }],
      })
    ).rejects.toBeInstanceOf(RunnerBusyError);
    releaseBusy();
    await p1;
  });

  it("covers judgeSingleContainer compile error, expected=null executedOnly, traceback remapping, pre-abort, and forceRemoveWithRetry backoff", async () => {
    const nonce = "0123456789abcdef0123456789abcdef";

    // C++ batch compile failure returns Compile Error cleanly
    const compileFailDocker = new FakeDockerClient();
    compileFailDocker.onWait = async () => ({
      exitCode: 1,
      oomKilled: false,
      frames: [encodeDockerFrame(2, Buffer.from("error: missing ;\n"))],
    });
    const compileFailExec = new RunnerExecutor(compileFailDocker, {
      meminfoPath: meminfoFile,
    });
    const cfRes = await compileFailExec.judgeBatch({
      runId: "batch-cpp-ce",
      language: "cpp",
      source: "int main(){",
      batchMode: "single_container",
      wrappedSource: "int main(){",
      driverNonce: nonce,
      compareMode: "exact",
      stopOnFirstFatal: false,
      batchWallTimeMs: 2000,
      userLineOffset: 0,
      userEndLine: 1,
      tests: [{ index: 0, timeLimitMs: 1000, input: "[]", expected: "1" }],
    });
    expect(cfRes.verdictSummary).toBe("Compile Error");
    expect(cfRes.compileStderr).toContain("missing ;");

    // Python expected=null (executedOnly) + Runtime Error traceback remapping
    const batchDocker = new FakeDockerClient();
    const jsonl = [
      `__PP_R_${nonce}__ ${JSON.stringify({ i: 0, ok: true, val: 42, ms: 1.5, stdout: "hi\n" })}`,
      `__PP_R_${nonce}__ ${JSON.stringify({ i: 1, ok: false, err: 'File "/work/main.py", line 12\nFile "/work/main.py", line 2', ms: 1.0 })}`,
      `__PP_R_${nonce}__ ${JSON.stringify({ i: 2, ok: false, timeout: true, ms: 500 })}`,
    ].join("\n");
    batchDocker.onWait = async () => ({
      exitCode: 0,
      oomKilled: false,
      frames: [encodeDockerFrame(1, Buffer.from(jsonl + "\n"))],
    });
    const batchExec = new RunnerExecutor(batchDocker, { meminfoPath: meminfoFile });
    const bRes = await batchExec.judgeBatch({
      runId: "batch-py-mixed",
      language: "python",
      source: "pass",
      batchMode: "single_container",
      wrappedSource: "pass",
      driverNonce: nonce,
      compareMode: "exact",
      stopOnFirstFatal: false,
      batchWallTimeMs: 2000,
      userLineOffset: 10,
      userEndLine: 20,
      tests: [
        { index: 0, timeLimitMs: 500, input: "[]", expected: null },
        { index: 1, timeLimitMs: 500, input: "[]", expected: "1" },
        { index: 2, timeLimitMs: 500, input: "[]", expected: "1" },
      ],
    });
    expect(bRes.results[0]?.executedOnly).toBe(true);
    expect(bRes.results[0]?.verdict).toBe("Accepted");
    expect(bRes.results[1]?.verdict).toBe("Runtime Error");
    expect(bRes.results[1]?.stderr).toContain('File "/work/main.py", line 2');
    expect(bRes.results[2]?.verdict).toBe("Time Limit");

    // Pre-aborted signal in judgeBatch breaks cleanly before running tests
    const abortDocker = new FakeDockerClient();
    const ac = new AbortController();
    ac.abort();
    const abortExec = new RunnerExecutor(abortDocker, { meminfoPath: meminfoFile });
    const abRes = await abortExec.judgeBatch(
      {
        runId: "pre-abort-judge",
        language: "python",
        source: "print(1)",
        timeLimitMs: 1000,
        tests: [{ index: 0, input: "", expected: "1" }],
      },
      { signal: ac.signal }
    );
    expect(abRes.results).toEqual([]);
    expect(abRes.verdictSummary).toBe("Internal Error");

    // forceRemoveWithRetry retries once with 200ms backoff and succeeds
    const retryDocker = new FakeDockerClient();
    let rmAttempts = 0;
    const origRemove = retryDocker.removeContainer.bind(retryDocker);
    retryDocker.removeContainer = async (
      id: string,
      opts?: { force?: boolean; v?: boolean }
    ) => {
      rmAttempts += 1;
      if (rmAttempts === 1) throw new Error("transient docker busy");
      return origRemove(id, opts);
    };
    const retryExec = new RunnerExecutor(retryDocker, { meminfoPath: meminfoFile });
    const retryRes = await retryExec.execute({
      runId: "rm-retry-1",
      language: "python",
      source: "print(1)",
      stdin: "",
    });
    expect(retryRes.verdict).toBe("Completed");
    expect(rmAttempts).toBe(2);
  });

  it("covers missing-image guards, single_container validation, expected=null stdio, invalid JSON expected, and batch abort/error", async () => {
    const nonce = "0123456789abcdef0123456789abcdef";
    const noImg = new FakeDockerClient();
    noImg.inspectImage = async () => false;
    const noImgExec = new RunnerExecutor(noImg, { meminfoPath: meminfoFile });

    for (const language of ["python", "javascript", "cpp"] as const) {
      const r = await noImgExec.execute({
        runId: `noimg-${language}`,
        language,
        source: "x",
        stdin: "",
      });
      expect(r.verdict).toBe("Internal Error");
    }

    for (const language of ["javascript", "cpp"] as const) {
      const jr = await noImgExec.judgeBatch({
        runId: `noimg-j-${language}`,
        language,
        source: "x",
        batchMode: "per_test",
        compareMode: "exact",
        stopOnFirstFatal: false,
        batchWallTimeMs: 2000,
        tests: [{ index: 0, timeLimitMs: 500, input: "", expected: "1" }],
      });
      expect(jr.verdictSummary).toBe("Internal Error");
    }

    // single_container missing image (py, js, cpp) + missing wrappedSource
    const missingWrap = await new RunnerExecutor(new FakeDockerClient(), {
      meminfoPath: meminfoFile,
    }).judgeBatch({
      runId: "batch-nowrap",
      language: "python",
      source: "x",
      batchMode: "single_container",
      compareMode: "exact",
      stopOnFirstFatal: false,
      batchWallTimeMs: 2000,
      tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
    });
    expect(missingWrap.verdictSummary).toBe("Internal Error");

    for (const language of ["python", "javascript", "cpp"] as const) {
      const scNoImg = await noImgExec.judgeBatch({
        runId: `noimg-sc-${language}`,
        language,
        source: "x",
        batchMode: "single_container",
        wrappedSource: "x",
        driverNonce: nonce,
        compareMode: "exact",
        stopOnFirstFatal: false,
        batchWallTimeMs: 2000,
        tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
      });
      expect(scNoImg.verdictSummary).toBe("Internal Error");
    }

    // Pre-aborted single_container + runtime error in single_container + malformed expected JSON
    const preAc = new AbortController();
    preAc.abort();
    const scPreAb = await new RunnerExecutor(new FakeDockerClient(), {
      meminfoPath: meminfoFile,
    }).judgeBatch(
      {
        runId: "sc-pre-abort",
        language: "python",
        source: "x",
        batchMode: "single_container",
        wrappedSource: "x",
        driverNonce: nonce,
        compareMode: "exact",
        stopOnFirstFatal: false,
        batchWallTimeMs: 2000,
        tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
      },
      { signal: preAc.signal }
    );
    expect(scPreAb.verdictSummary).toBe("Internal Error");

    const badJsonDocker = new FakeDockerClient();
    const badJsonl = [
      `not-a-frame`,
      `__PP_R_${nonce}__ ${JSON.stringify({ i: 0, ok: true, val: 1, ms: 1 })}`,
    ].join("\n");
    badJsonDocker.onWait = async () => ({
      exitCode: 0,
      oomKilled: false,
      frames: [encodeDockerFrame(1, Buffer.from(badJsonl + "\n"))],
    });
    const badJsonRes = await new RunnerExecutor(badJsonDocker, {
      meminfoPath: meminfoFile,
    }).judgeBatch({
      runId: "sc-bad-exp",
      language: "python",
      source: "x",
      batchMode: "single_container",
      wrappedSource: "x",
      driverNonce: nonce,
      compareMode: "exact",
      stopOnFirstFatal: false,
      batchWallTimeMs: 2000,
      tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "{bad-json" }],
    });
    expect(badJsonRes.results[0]?.verdict).toBe("Wrong Answer");

    // single_container Docker error -> sanitized Internal Error
    const errScDocker = new FakeDockerClient();
    errScDocker.onWait = async () => {
      throw new Error("socket dead");
    };
    const errScRes = await new RunnerExecutor(errScDocker, {
      meminfoPath: meminfoFile,
    }).judgeBatch({
      runId: "sc-docker-err",
      language: "python",
      source: "x",
      batchMode: "single_container",
      wrappedSource: "x",
      driverNonce: nonce,
      compareMode: "exact",
      stopOnFirstFatal: false,
      batchWallTimeMs: 2000,
      tests: [{ index: 0, timeLimitMs: 500, input: "[]", expected: "1" }],
    });
    expect(errScRes.verdictSummary).toBe("Internal Error");

    // per_test expected=null -> Accepted executedOnly + mid-loop abort
    const stdioDocker = new FakeDockerClient();
    const midAc = new AbortController();
    let callNum = 0;
    stdioDocker.onWait = async () => {
      callNum += 1;
      if (callNum === 2) {
        midAc.abort();
      }
      return {
        exitCode: 0,
        oomKilled: false,
        frames: [encodeDockerFrame(1, Buffer.from("out\n"))],
      };
    };
    const stdioRes = await new RunnerExecutor(stdioDocker, {
      meminfoPath: meminfoFile,
    }).judgeBatch(
      {
        runId: "stdio-exp-null",
        language: "python",
        source: "print('out')",
        batchMode: "per_test",
        compareMode: "exact",
        stopOnFirstFatal: false,
        batchWallTimeMs: 2000,
        tests: [
          { index: 0, timeLimitMs: 500, input: "", expected: null },
          { index: 1, timeLimitMs: 500, input: "", expected: "out" },
        ],
      },
      { signal: midAc.signal }
    );
    expect(stdioRes.results[0]?.executedOnly).toBe(true);
    expect(stdioRes.results[0]?.verdict).toBe("Accepted");
  });
});
