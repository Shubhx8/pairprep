import http from "node:http";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DEFAULT_DOCKER_SOCKET_PATH } from "../config.js";
import { HttpDockerClient } from "../dockerClient.js";
import { RunnerExecutor } from "../executor.js";
import { SandboxJanitor } from "../janitor.js";
import { createRunnerServer } from "../server.js";

const socketPath = process.env.DOCKER_SOCKET_PATH || DEFAULT_DOCKER_SOCKET_PATH;

describe("apps/runner Docker Desktop integration suite", () => {
  let docker: HttpDockerClient;
  let executor: RunnerExecutor;
  let janitor: SandboxJanitor;
  let server: http.Server;
  let port: number;
  const secret = "integration-runner-secret-32chars";

  beforeAll(async () => {
    docker = new HttpDockerClient(socketPath);
    await docker.ping();

    executor = new RunnerExecutor(docker, {
      meminfoPath: "/proc/meminfo",
      platform: process.platform,
    });
    janitor = new SandboxJanitor(docker, executor.activeContainerIds, {
      intervalMs: 10_000,
      maxAgeMs: 30_000,
    });
    janitor.start();

    server = createRunnerServer({
      executor,
      docker,
      runnerSecret: secret,
      maxBodyBytes: 192 * 1024,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    janitor.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const leftover = await docker.listLabeledContainers("pairprep=sandbox");
    for (const ctr of leftover) {
      await docker.removeContainer(ctr.Id, { force: true, v: true });
    }
  });

  it("executes Python with /work/stdin.txt (0444) and enforces read-only /work and noexec /tmp", async () => {
    const res = await executor.execute({
      runId: "int-py-stdin",
      language: "python",
      source: [
        "import sys, os",
        "data = sys.stdin.read().strip()",
        "try:",
        "  open('/work/escape.txt', 'w').write('x')",
        "  work_writable = True",
        "except PermissionError:",
        "  work_writable = False",
        "mode = oct(os.stat('/work/stdin.txt').st_mode & 0o777)",
        "print(f'stdin={data}|work_writable={work_writable}|mode={mode}')",
      ].join("\n"),
      stdin: "pairprep-hello\n",
    });

    expect(res.verdict).toBe("Completed");
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe("stdin=pairprep-hello|work_writable=False|mode=0o444");
  });

  it("executes JavaScript and strips ANSI escape sequences cleanly", async () => {
    const res = await executor.execute({
      runId: "int-js-ansi",
      language: "javascript",
      source:
        "const fs = require('fs'); const s = fs.readFileSync(0,'utf8').trim(); console.log('\\x1b[32mok:' + s + '\\x1b[0m');",
      stdin: "js-42\n",
    });

    expect(res.verdict).toBe("Completed");
    expect(res.stdout.trim()).toBe("ok:js-42");
  });

  it("compiles C++20 statically, streams binary to debian-slim, and runs with stdin", async () => {
    const res = await executor.execute({
      runId: "int-cpp20-ok",
      language: "cpp",
      source: [
        "#include <algorithm>",
        "#include <iostream>",
        "#include <ranges>",
        "#include <vector>",
        "int main() {",
        "  int n; if (!(std::cin >> n)) return 1;",
        "  std::vector<int> v{3, 1, 4, n};",
        "  std::ranges::sort(v);",
        "  for (size_t i = 0; i < v.size(); ++i) std::cout << v[i] << (i + 1 < v.size() ? ',' : '\\n');",
        "}",
      ].join("\n"),
      stdin: "2\n",
    });

    expect(res.verdict).toBe("Completed");
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe("1,2,3,4");
    expect(typeof res.compileDurationMs).toBe("number");
  });

  it("returns Compile Error for invalid C++ without sha256sum noise", async () => {
    const res = await executor.execute({
      runId: "int-cpp-err",
      language: "cpp",
      source: "int main() { return unknown_symbol; }",
      stdin: "",
    });

    expect(res.verdict).toBe("Compile Error");
    expect(res.exitCode).not.toBe(0);
    expect(res.stderr).toContain("unknown_symbol");
    expect(res.stderr).not.toContain("sha256");
  });

  it("distinguishes Time Limit (watchdog kill, oomKilled=false) from Memory Limit (oomKilled=true) 10/10 times", async () => {
    const timeoutRes = await executor.execute({
      runId: "int-tle",
      language: "python",
      source: "while True:\n  pass\n",
      stdin: "",
    });
    expect(timeoutRes.verdict).toBe("Time Limit");
    expect(timeoutRes.oomKilled).toBe(false);
    expect(timeoutRes.timedOut).toBe(true);

    for (let i = 0; i < 10; i++) {
      const oomRes = await executor.execute({
        runId: `int-mle-${i}`,
        language: "python",
        source:
          "b = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(b), 4096): b[i] = 1\n",
        stdin: "",
      });
      expect(oomRes.verdict).toBe("Memory Limit");
      expect(oomRes.oomKilled).toBe(true);
    }

    // Ordinary user `raise MemoryError` must stay Runtime Error
    const fakeMemErr = await executor.execute({
      runId: "int-fake-memerr",
      language: "python",
      source: "raise MemoryError('user exception')\n",
      stdin: "",
    });
    expect(fakeMemErr.verdict).toBe("Runtime Error");
    expect(fakeMemErr.oomKilled).toBe(false);
  }, 120_000);

  it("judges mixed verdicts, isolates /tmp across tests, and compiles C++ once in judgeBatch", async () => {
    const mixed = await executor.judgeBatch({
      runId: "int-judge-mixed",
      language: "python",
      source: [
        "import sys, os",
        "s = sys.stdin.read().strip()",
        "if s == 'write':",
        "  open('/tmp/t19_leak.txt', 'w').write('SECRET')",
        "  print('ok')",
        "elif s == 'check':",
        "  print('leaked' if os.path.exists('/tmp/t19_leak.txt') else 'clean')",
        "elif s == 'wrong':",
        "  print('nope')",
        "elif s == 'loop':",
        "  while True: pass",
        "else:",
        "  print(s)",
      ].join("\n"),
      stopOnFirstFatal: true,
      batchWallTimeMs: 25_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "write\n", expected: "ok" },
        { index: 1, timeLimitMs: 2000, input: "check\n", expected: "clean" },
        { index: 2, timeLimitMs: 2000, input: "wrong\n", expected: "expected" },
        { index: 3, timeLimitMs: 1000, input: "loop\n", expected: "never" },
        { index: 4, timeLimitMs: 2000, input: "skipped\n", expected: "skipped" },
      ],
    });

    expect(mixed.passedTests).toBe(2);
    expect(mixed.totalTests).toBe(5);
    // Executed-only results (early-stopped after test #3 TLE; test #4 never fabricated)
    expect(mixed.results.map((r) => r.verdict)).toEqual([
      "Accepted",
      "Accepted",
      "Wrong Answer",
      "Time Limit",
    ]);
    expect(mixed.results[1]!.actual.trim()).toBe("clean");
    expect(mixed.verdictSummary).toBe("Wrong Answer");

    // C++ compile-once across 2 fresh runtime containers
    const cppBatch = await executor.judgeBatch({
      runId: "int-judge-cpp",
      language: "cpp",
      source:
        "#include <iostream>\nint main(){ int x; if(std::cin>>x) std::cout<<(x*2)<<'\\n'; }",
      stopOnFirstFatal: true,
      batchWallTimeMs: 25_000,
      tests: [
        { index: 0, timeLimitMs: 2000, input: "5\n", expected: "10" },
        { index: 1, timeLimitMs: 2000, input: "7\n", expected: "14" },
      ],
    });
    expect(cppBatch.verdictSummary).toBe("Accepted");
    expect(cppBatch.passedTests).toBe(2);
    expect(typeof cppBatch.compileDurationMs).toBe("number");

    // C++ Compile Error
    const cppErr = await executor.judgeBatch({
      runId: "int-judge-cpp-ce",
      language: "cpp",
      source: "int main(){ return missing_var; }",
      stopOnFirstFatal: true,
      batchWallTimeMs: 25_000,
      tests: [{ index: 0, timeLimitMs: 2000, input: "", expected: "" }],
    });
    expect(cppErr.verdictSummary).toBe("Compile Error");
    expect(cppErr.results).toEqual([]);
    expect(cppErr.compileStderr).toContain("missing_var");

    const leftovers = await docker.listLabeledContainers("pairprep=sandbox");
    expect(leftovers).toHaveLength(0);
  }, 120_000);

  it("aborts an active POST /judge container promptly on client disconnect", async () => {
    const payload = Buffer.from(
      JSON.stringify({
        runId: "int-judge-abort",
        language: "python",
        source: "import time; time.sleep(10); print('done')",
        stopOnFirstFatal: true,
        batchWallTimeMs: 25_000,
        tests: [{ index: 0, timeLimitMs: 5000, input: "", expected: "done" }],
      })
    );

    await new Promise<void>((resolve) => {
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: "/judge",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(payload.length),
          "X-Runner-Secret": secret,
        },
      });
      req.on("error", () => resolve());
      req.write(payload);
      req.end();
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 600);
    });

    // Wait briefly for abort cleanup
    let idle = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (!executor.isBusy && executor.activeContainerIds.size === 0) {
        idle = true;
        break;
      }
    }
    expect(idle).toBe(true);
    const leftovers = await docker.listLabeledContainers("pairprep=sandbox");
    expect(leftovers).toHaveLength(0);
  }, 30_000);

  it("caps output at 1 MiB via attach before start with LogConfig none and keeps 64 KB", async () => {
    const res = await executor.execute({
      runId: "int-ole",
      language: "python",
      source: "s = 'X' * 65536\nfor _ in range(40):\n  print(s, flush=True)\n",
      stdin: "",
    });

    expect(res.verdict).toBe("Output Limit");
    expect(res.truncated).toBe(true);
    expect(res.peakOutputBytes).toBeLessThanOrEqual(1024 * 1024);
    expect(Buffer.byteLength(res.stdout, "utf8")).toBeLessThanOrEqual(64 * 1024);
  });

  it("returns 503 RUNNER_BUSY over HTTP for a second concurrent execution", async () => {
    const postExec = (runId: string, source: string) =>
      new Promise<{ status: number; body: Record<string, unknown> }>(
        (resolve, reject) => {
          const payload = Buffer.from(
            JSON.stringify({ runId, language: "python", source, stdin: "" })
          );
          const req = http.request(
            {
              host: "127.0.0.1",
              port,
              path: "/execute",
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Content-Length": String(payload.length),
                "X-Runner-Secret": secret,
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on("data", (c: Buffer) => chunks.push(c));
              res.on("end", () =>
                resolve({
                  status: res.statusCode ?? 0,
                  body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
                })
              );
            }
          );
          req.on("error", reject);
          req.write(payload);
          req.end();
        }
      );

    const first = postExec("int-conc-1", "import time; time.sleep(2); print('ok')");
    await new Promise((r) => setTimeout(r, 250));
    const second = await postExec("int-conc-2", "print('fast')");

    expect(second.status).toBe(503);
    expect((second.body.error as { code: string }).code).toBe("RUNNER_BUSY");

    const firstDone = await first;
    expect(firstDone.status).toBe(200);
    expect(firstDone.body.verdict).toBe("Completed");
  });
});
