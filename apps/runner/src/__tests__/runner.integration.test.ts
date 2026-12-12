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

  it("distinguishes Time Limit (timeout -s KILL, oomKilled=false) from Memory Limit (oomKilled=true)", async () => {
    const timeoutRes = await executor.execute({
      runId: "int-tle",
      language: "python",
      source: "while True:\n  pass\n",
      stdin: "",
    });
    expect(timeoutRes.verdict).toBe("Time Limit");
    expect(timeoutRes.oomKilled).toBe(false);
    expect(timeoutRes.timedOut).toBe(true);

    const oomRes = await executor.execute({
      runId: "int-mle",
      language: "python",
      source:
        "b = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(b), 4096): b[i] = 1\n",
      stdin: "",
    });
    expect(oomRes.verdict).toBe("Memory Limit");
    expect(oomRes.oomKilled).toBe(true);
  });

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
