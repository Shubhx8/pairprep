import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_DOCKER_SOCKET_PATH } from "../config.js";
import { HttpDockerClient } from "../dockerClient.js";
import { RunnerExecutor } from "../executor.js";
import { SandboxJanitor } from "../janitor.js";
import { createRunnerServer } from "../server.js";

const socketPath = process.env.DOCKER_SOCKET_PATH || DEFAULT_DOCKER_SOCKET_PATH;

describe("apps/runner concurrent HTTP burst & janitor safety integration", () => {
  let docker: HttpDockerClient;
  let executor: RunnerExecutor;
  let janitor: SandboxJanitor;
  let server: http.Server;
  let port: number;
  let maxSkippedActive = 0;
  const secret = "runner-concurrency-secret-32chars";

  beforeAll(async () => {
    docker = new HttpDockerClient(socketPath);
    await docker.ping();

    executor = new RunnerExecutor(docker, {
      meminfoPath: "/proc/meminfo",
      platform: process.platform,
    });
    // Aggressive janitor sweep interval & maxAgeMs to guarantee overlap during a 1.5s active run
    janitor = new SandboxJanitor(docker, executor.activeContainerIds, {
      intervalMs: 250,
      maxAgeMs: 400,
    });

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

  it("6 simultaneous HTTP /execute calls: 1 executes cleanly while janitor skips active container, 5 return 503 RUNNER_BUSY, 0 leftovers", async () => {
    const sweepTimer = setInterval(async () => {
      const res = await janitor.sweepOnce();
      if (res && res.skippedActive > maxSkippedActive) {
        maxSkippedActive = res.skippedActive;
      }
    }, 250);

    try {
      const responses = await Promise.all(
        Array.from({ length: 6 }, async (_, i) => {
          const res = await fetch(`http://127.0.0.1:${port}/execute`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Runner-Secret": secret,
            },
            body: JSON.stringify({
              runId: `conc-runner-${i}`,
              language: "python",
              source: "import time; time.sleep(1.5); print('runner_conc_ok')",
              stdin: "",
            }),
          });
          const body = (await res.json()) as {
            verdict?: string;
            stdout?: string;
            error?: { code?: string };
          };
          return { status: res.status, body };
        })
      );

      const ok = responses.filter((r) => r.status === 200);
      const busy = responses.filter((r) => r.status === 503);

      expect(ok).toHaveLength(1);
      expect(ok[0]!.body.verdict).toBe("Completed");
      expect(ok[0]!.body.stdout?.trim()).toBe("runner_conc_ok");

      expect(busy).toHaveLength(5);
      for (const b of busy) {
        expect(b.body.error?.code).toBe("RUNNER_BUSY");
      }

      // Janitor scanned while active container was running and skipped it without killing it
      expect(maxSkippedActive).toBeGreaterThanOrEqual(1);

      const leftover = await docker.listLabeledContainers("pairprep=sandbox");
      expect(leftover).toHaveLength(0);
    } finally {
      clearInterval(sweepTimer);
    }
  });
});
