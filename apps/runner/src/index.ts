import { loadRunnerConfig } from "./config.js";
import { HttpDockerClient } from "./dockerClient.js";
import { RunnerExecutor } from "./executor.js";
import { SandboxJanitor } from "./janitor.js";
import { createRunnerServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadRunnerConfig();
  const docker = new HttpDockerClient(config.DOCKER_SOCKET_PATH);

  const executor = new RunnerExecutor(docker, {
    meminfoPath: config.PROC_MEMINFO_PATH,
  });

  const janitor = new SandboxJanitor(docker, executor.activeContainerIds, {
    intervalMs: config.JANITOR_INTERVAL_MS,
    maxAgeMs: config.JANITOR_MAX_AGE_MS,
    onError: (err) => {
      console.error(
        "[runner] janitor sweep error:",
        err instanceof Error ? err.message : err
      );
    },
  });
  janitor.start();

  const server = createRunnerServer({
    executor,
    docker,
    runnerSecret: config.RUNNER_SECRET,
    maxBodyBytes: config.MAX_REQUEST_BODY_BYTES,
    maxJudgeBodyBytes: config.MAX_JUDGE_BODY_BYTES,
  });

  server.listen(config.PORT, config.HOST, () => {
    console.log(
      `[runner] listening on ${config.HOST}:${config.PORT} using socket ${config.DOCKER_SOCKET_PATH}`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[runner] received ${signal}, shutting down`);
    janitor.stop();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5_000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void main().catch((err) => {
  console.error("[runner] fatal startup error:", err);
  process.exit(1);
});
