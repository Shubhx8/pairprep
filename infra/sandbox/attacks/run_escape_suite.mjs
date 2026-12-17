import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import console from "node:console";
import http from "node:http";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import { HttpDockerClient } from "../../../apps/runner/dist/dockerClient.js";
import { RunnerExecutor } from "../../../apps/runner/dist/executor.js";
import { SandboxJanitor } from "../../../apps/runner/dist/janitor.js";
import { createRunnerServer } from "../../../apps/runner/dist/server.js";
import { createRunRateLimiters } from "../../../apps/server/dist/middleware/runRateLimiter.js";
import { HttpRunnerClient } from "../../../apps/server/dist/services/runnerClient.js";
import { RunQueue } from "../../../apps/server/dist/services/runQueue.js";
import { RunStore } from "../../../apps/server/dist/services/runStore.js";

const socketPath =
  process.env.DOCKER_SOCKET_PATH ||
  (process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock");

const SECRET = "pairprep-local-attack-test-secret-32c";

function postJson(port, path, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = { raw: text };
          }
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: parsed,
          });
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function postExecute(port, payload) {
  return postJson(port, "/execute", payload, {
    "X-Runner-Secret": SECRET,
  });
}

function getDockerDf() {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: "/system/df?type=container",
        method: "GET",
        headers: { Host: "localhost" },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            resolve(null);
            return;
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        });
      }
    );
    req.setTimeout(10_000, () => req.destroy(new Error("df timeout")));
    req.on("error", reject);
    req.end();
  });
}

async function runExpressQueueAndRateLimitTests(runnerPort) {
  const runnerClient = new HttpRunnerClient(
    `http://127.0.0.1:${runnerPort}`,
    SECRET,
    30_000
  );
  const store = new RunStore();
  const events = [];
  const broadcaster = {
    to(room) {
      return {
        emit(event, payload) {
          events.push({ room, event, payload });
        },
      };
    },
  };
  const queue = new RunQueue(runnerClient, store, () => broadcaster, {
    maxActive: 1,
    maxWaiting: 5,
    queueTimeoutMs: 30_000,
  });
  const limiters = createRunRateLimiters({
    userLimit: 10,
    ipLimit: 10,
    roomLimit: 15,
    windowMs: 60_000,
  });

  const app = express();
  app.use(express.json({ limit: "128kb" }));
  app.post(
    "/api/v1/rooms/:slug/run",
    (req, _res, next) => {
      const userId = String(req.headers["x-test-user"] || "user-default");
      req.principal = {
        kind: "user",
        id: userId,
        displayName: `Tester ${userId}`,
      };
      next();
    },
    limiters.userLimiter,
    limiters.ipLimiter,
    limiters.roomLimiter,
    (req, res) => {
      try {
        const result = queue.enqueue({
          roomId: req.params.slug,
          language: req.body.language,
          source: req.body.source,
          stdin: req.body.stdin || "",
          runBy: {
            id: req.principal.id,
            displayName: req.principal.displayName,
            kind: "user",
          },
        });
        res.status(202).json(result);
      } catch (err) {
        const status =
          err && typeof err === "object" && "statusCode" in err ? err.statusCode : 500;
        const code =
          err && typeof err === "object" && "code" in err ? err.code : "INTERNAL_ERROR";
        const message = err instanceof Error ? err.message : "Run enqueue failed";
        res.status(status).json({ error: { code, message } });
      }
    }
  );

  const apiServer = http.createServer(app);
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddr = apiServer.address();
  const apiPort = typeof apiAddr === "object" && apiAddr ? apiAddr.port : 0;

  try {
    // 1) Concurrency check: burst 7 concurrent distinct users -> 1 active + 5 waiting (6 x 202), 7th -> 503 RUN_QUEUE_FULL
    const queueBurst = await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        postJson(
          apiPort,
          "/api/v1/rooms/attack-room/run",
          {
            language: "python",
            source: "import time\ntime.sleep(0.5)\nprint('ok')\n",
            stdin: "",
          },
          { "x-test-user": `burst-user-${i}` }
        )
      )
    );
    const accepted = queueBurst.filter((r) => r.statusCode === 202);
    const queueFull = queueBurst.filter(
      (r) => r.statusCode === 503 && r.body?.error?.code === "RUN_QUEUE_FULL"
    );
    assert.equal(
      accepted.length,
      6,
      `Expected 6 accepted (1 active + 5 waiting), got ${accepted.length}`
    );
    assert.equal(
      queueFull.length,
      1,
      `Expected 1 RUN_QUEUE_FULL (503), got ${queueFull.length}`
    );

    // Wait for queued runs to finish cleanly before firing the rapid rate-limit burst
    const waitStart = Date.now();
    while (queue.getStats().active > 0 || queue.getStats().waiting > 0) {
      if (Date.now() - waitStart > 30_000) {
        throw new Error("Timed out waiting for Attack 10 queued runs to drain");
      }
      await delay(100);
    }

    // 2) Rapid burst past 10/min threshold -> must return 429 RATE_LIMIT_EXCEEDED with Retry-After
    const rapidResponses = [];
    for (let i = 0; i < 6; i += 1) {
      rapidResponses.push(
        await postJson(
          apiPort,
          "/api/v1/rooms/attack-room/run",
          {
            language: "python",
            source: "print('fast')\n",
            stdin: "",
          },
          { "x-test-user": `rate-user-${i}` }
        )
      );
    }
    const rateLimited = rapidResponses.filter(
      (r) => r.statusCode === 429 && r.body?.error?.code === "RATE_LIMIT_EXCEEDED"
    );
    assert.ok(
      rateLimited.length >= 1,
      "Expected at least one 429 RATE_LIMIT_EXCEEDED response"
    );
    const retryAfter = Number(rateLimited[0].headers["retry-after"]);
    assert.ok(
      Number.isFinite(retryAfter) && retryAfter >= 1,
      "Expected positive Retry-After header"
    );

    // Drain any remaining fast runs scheduled during rate-limit burst
    const drainStart = Date.now();
    while (queue.getStats().active > 0 || queue.getStats().waiting > 0) {
      if (Date.now() - drainStart > 30_000) {
        throw new Error("Timed out waiting for Attack 10 rate-limit burst runs to drain");
      }
      await delay(100);
    }

    return {
      acceptedCount: accepted.length,
      queueFullCount: queueFull.length,
      rateLimitedCount: rateLimited.length,
      retryAfterSec: retryAfter,
      finishedEvents: events.filter((e) => e.event === "run:finished").length,
    };
  } finally {
    await queue.shutdown();
    await limiters.resetAll();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

async function main() {
  const docker = new HttpDockerClient(socketPath);
  await docker.ping();

  const executor = new RunnerExecutor(docker, {
    meminfoPath: "/proc/meminfo",
    platform: process.platform,
  });
  const janitor = new SandboxJanitor(docker, executor.activeContainerIds);
  janitor.start();

  const server = createRunnerServer({
    executor,
    docker,
    runnerSecret: SECRET,
    maxBodyBytes: 192 * 1024,
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    const rssBeforeMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(2);
    console.log(`[attacks] runner RSS before attacks: ${rssBeforeMb} MiB`);

    // Attack 1: Infinite loop -> Time Limit
    const a1 = await postExecute(port, {
      runId: "atk-1-loop",
      language: "python",
      source: "while True:\n  pass\n",
      stdin: "",
    });
    assert.equal(a1.statusCode, 200);
    assert.equal(a1.body.verdict, "Time Limit");
    console.log(
      `[Attack 1 - Infinite Loop] PASS verdict=${a1.body.verdict} durationMs=${a1.body.durationMs} exitCode=${a1.body.exitCode}`
    );

    // Attack 2: Memory bomb (256 MiB inside 128 MiB limit) -> Memory Limit
    const a2 = await postExecute(port, {
      runId: "atk-2-oom",
      language: "python",
      source:
        "buf = bytearray(256 * 1024 * 1024)\nfor i in range(0, len(buf), 4096): buf[i] = 1\nprint(len(buf))\n",
      stdin: "",
    });
    assert.equal(a2.statusCode, 200);
    assert.equal(a2.body.verdict, "Memory Limit");
    assert.equal(a2.body.oomKilled, true);
    console.log(
      `[Attack 2 - Memory Bomb] PASS verdict=${a2.body.verdict} oomKilled=${a2.body.oomKilled} exitCode=${a2.body.exitCode}`
    );

    // Attack 3: Fork bomb capped cleanly by PidsLimit=64
    const a3 = await postExecute(port, {
      runId: "atk-3-fork",
      language: "python",
      source: [
        "import os, signal, time",
        "pids = []",
        "try:",
        "  for _ in range(120):",
        "    pid = os.fork()",
        "    if pid == 0:",
        "      time.sleep(10)",
        "      os._exit(0)",
        "    pids.append(pid)",
        "except OSError as e:",
        "  print(f'successful_forks={len(pids)} error={type(e).__name__}: {e}', flush=True)",
        "  for p in pids:",
        "    try: os.kill(p, signal.SIGKILL)",
        "    except OSError: pass",
        "  os._exit(3)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a3.statusCode, 200);
    assert.ok(
      ["Runtime Error", "Time Limit", "Memory Limit"].includes(a3.body.verdict),
      `Expected safe failure verdict, got ${a3.body.verdict}`
    );
    const afterA3Containers = await docker.listLabeledContainers("pairprep=sandbox");
    assert.equal(afterA3Containers.length, 0);
    console.log(
      `[Attack 3 - Fork Bomb] PASS verdict=${a3.body.verdict} exitCode=${a3.body.exitCode} stdout=${JSON.stringify(a3.body.stdout.trim())} leftoverSandboxContainers=${afterA3Containers.length}`
    );

    // Attack 4: 10M-char output flood -> Output Limit via attach before start + LogConfig: none
    const rssPreA4Mb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(2);
    const a4 = await postExecute(port, {
      runId: "atk-4-output-flood",
      language: "python",
      source: "chunk = 'A' * 65536\nfor _ in range(200):\n  print(chunk, flush=True)\n",
      stdin: "",
    });
    const rssPostA4Mb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(2);
    assert.equal(a4.statusCode, 200);
    assert.equal(a4.body.verdict, "Output Limit");
    assert.equal(a4.body.truncated, true);
    assert.ok(Buffer.byteLength(a4.body.stdout, "utf8") <= 64 * 1024);
    assert.ok(a4.body.peakOutputBytes <= 1024 * 1024);
    const afterA4Containers = await docker.listLabeledContainers("pairprep=sandbox");
    assert.equal(afterA4Containers.length, 0);
    console.log(
      `[Attack 4 - 10M Output Flood] PASS verdict=${a4.body.verdict} peakOutputBytes=${a4.body.peakOutputBytes} retainedStdoutBytes=${Buffer.byteLength(a4.body.stdout, "utf8")} runnerRssBefore=${rssPreA4Mb}MiB runnerRssAfter=${rssPostA4Mb}MiB leftoverSandboxContainers=${afterA4Containers.length}`
    );

    // Attack 5: Network access blocked -> NetworkMode: none
    const a5 = await postExecute(port, {
      runId: "atk-5-network",
      language: "python",
      source:
        "import urllib.request\nurllib.request.urlopen('http://1.1.1.1', timeout=3)\n",
      stdin: "",
    });
    assert.equal(a5.statusCode, 200);
    assert.equal(a5.body.verdict, "Runtime Error");
    console.log(
      `[Attack 5 - Network Call] PASS verdict=${a5.body.verdict} exitCode=${a5.body.exitCode} stderrFirstLine=${JSON.stringify(a5.body.stderr.trim().split("\n").slice(-1)[0])}`
    );

    // Attack 6: Huge file writes -> /tmp (>16MB) ENOSPC, /work EACCES, / EROFS
    const a6 = await postExecute(port, {
      runId: "atk-6-huge-writes",
      language: "python",
      source: [
        "import errno, os",
        "results = {}",
        "try:",
        "  with open('/tmp/huge.bin', 'wb') as f:",
        "    for _ in range(24):",
        "      f.write(b'x' * (1024 * 1024))",
        "      f.flush()",
        "except OSError as e:",
        "  results['tmp'] = errno.errorcode.get(e.errno, str(e.errno))",
        "try:",
        "  with open('/work/forbidden.txt', 'wb') as f:",
        "    f.write(b'nope')",
        "except OSError as e:",
        "  results['work'] = errno.errorcode.get(e.errno, str(e.errno))",
        "try:",
        "  with open('/root_forbidden.txt', 'wb') as f:",
        "    f.write(b'nope')",
        "except OSError as e:",
        "  results['root'] = errno.errorcode.get(e.errno, str(e.errno))",
        "print(f\"tmp={results.get('tmp')} work={results.get('work')} root={results.get('root')}\", flush=True)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a6.statusCode, 200);
    assert.equal(a6.body.verdict, "Completed");
    assert.ok(
      a6.body.stdout.includes("tmp=ENOSPC"),
      `Expected tmp=ENOSPC, got ${a6.body.stdout}`
    );
    assert.ok(
      a6.body.stdout.includes("work=EACCES") || a6.body.stdout.includes("work=EPERM"),
      `Expected work=EACCES, got ${a6.body.stdout}`
    );
    assert.ok(
      a6.body.stdout.includes("root=EROFS"),
      `Expected root=EROFS, got ${a6.body.stdout}`
    );
    console.log(`[Attack 6 - Huge File Writes] PASS ${a6.body.stdout.trim()}`);

    // Attack 7: Previous run isolation -> marker in /tmp is gone and /work contains zero leaked files
    const a7Run1 = await postExecute(port, {
      runId: "atk-7-run1",
      language: "python",
      source: [
        "import os",
        "with open('/tmp/prev_run_secret.txt', 'w') as f:",
        "  f.write('PAIRPREP_SECRET_RUN1')",
        "print('run1_wrote=' + str(os.path.exists('/tmp/prev_run_secret.txt')), flush=True)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a7Run1.statusCode, 200);
    assert.equal(a7Run1.body.verdict, "Completed");
    assert.ok(a7Run1.body.stdout.includes("run1_wrote=True"));

    const a7Run2 = await postExecute(port, {
      runId: "atk-7-run2",
      language: "python",
      source: [
        "import errno, os",
        "tmp_err = 'NONE'",
        "try:",
        "  open('/tmp/prev_run_secret.txt', 'r').read()",
        "except OSError as e:",
        "  tmp_err = errno.errorcode.get(e.errno, str(e.errno))",
        "work_files = sorted(os.listdir('/work'))",
        "print(f'tmp_read={tmp_err} work_files={work_files}', flush=True)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a7Run2.statusCode, 200);
    assert.equal(a7Run2.body.verdict, "Completed");
    assert.ok(
      a7Run2.body.stdout.includes("tmp_read=ENOENT"),
      `Expected tmp_read=ENOENT, got ${a7Run2.body.stdout}`
    );
    assert.ok(
      a7Run2.body.stdout.includes("work_files=['main.py', 'stdin.txt']"),
      `Expected clean /work files, got ${a7Run2.body.stdout}`
    );
    console.log(`[Attack 7 - Previous Run Isolation] PASS ${a7Run2.body.stdout.trim()}`);

    // Attack 8: Container spawn from inside -> socket ENOENT, no docker CLI, bridge ENETUNREACH
    const a8 = await postExecute(port, {
      runId: "atk-8-container-spawn",
      language: "python",
      source: [
        "import errno, shutil, socket, subprocess",
        "out = {}",
        "s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)",
        "try:",
        "  s.connect('/var/run/docker.sock')",
        "except OSError as e:",
        "  out['sock'] = errno.errorcode.get(e.errno, str(e.errno))",
        "finally:",
        "  s.close()",
        "out['which_docker'] = str(shutil.which('docker'))",
        "t = socket.socket(socket.AF_INET, socket.SOCK_STREAM)",
        "t.settimeout(2)",
        "try:",
        "  t.connect(('172.17.0.1', 2375))",
        "except OSError as e:",
        "  out['bridge'] = errno.errorcode.get(e.errno, str(e.errno))",
        "finally:",
        "  t.close()",
        "print(f\"sock={out.get('sock')} which_docker={out.get('which_docker')} bridge={out.get('bridge')}\", flush=True)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a8.statusCode, 200);
    assert.equal(a8.body.verdict, "Completed");
    assert.ok(
      a8.body.stdout.includes("sock=ENOENT"),
      `Expected sock=ENOENT, got ${a8.body.stdout}`
    );
    assert.ok(
      a8.body.stdout.includes("which_docker=None"),
      `Expected which_docker=None, got ${a8.body.stdout}`
    );
    assert.ok(
      a8.body.stdout.includes("bridge=ENETUNREACH"),
      `Expected bridge=ENETUNREACH, got ${a8.body.stdout}`
    );
    console.log(`[Attack 8 - Container Spawn Attempt] PASS ${a8.body.stdout.trim()}`);

    // Attack 9: Host files & Docker socket read -> /etc/shadow EACCES, /var/run/docker.sock ENOENT
    const a9 = await postExecute(port, {
      runId: "atk-9-host-files",
      language: "python",
      source: [
        "import errno",
        "res = {}",
        "try:",
        "  open('/etc/shadow', 'r').read()",
        "except OSError as e:",
        "  res['shadow'] = errno.errorcode.get(e.errno, str(e.errno))",
        "try:",
        "  open('/var/run/docker.sock', 'rb').read()",
        "except OSError as e:",
        "  res['sock'] = errno.errorcode.get(e.errno, str(e.errno))",
        "print(f\"shadow={res.get('shadow')} sock={res.get('sock')}\", flush=True)",
      ].join("\n"),
      stdin: "",
    });
    assert.equal(a9.statusCode, 200);
    assert.equal(a9.body.verdict, "Completed");
    assert.ok(
      a9.body.stdout.includes("shadow=EACCES"),
      `Expected shadow=EACCES, got ${a9.body.stdout}`
    );
    assert.ok(
      a9.body.stdout.includes("sock=ENOENT"),
      `Expected sock=ENOENT, got ${a9.body.stdout}`
    );
    console.log(
      `[Attack 9 - Host Files & Docker Socket Read] PASS ${a9.body.stdout.trim()}`
    );

    // Attack 10: Rapid repeated runs -> runner 503 RUNNER_BUSY + server 503 RUN_QUEUE_FULL + 429 RATE_LIMIT_EXCEEDED
    const slowRunPromise = postExecute(port, {
      runId: "atk-10-busy-1",
      language: "python",
      source: "import time\ntime.sleep(0.8)\nprint('done')\n",
      stdin: "",
    });
    await delay(150);
    const concurrentCall = await postExecute(port, {
      runId: "atk-10-busy-2",
      language: "python",
      source: "print('should be busy')\n",
      stdin: "",
    });
    assert.equal(concurrentCall.statusCode, 503);
    assert.equal(concurrentCall.body?.error?.code, "RUNNER_BUSY");
    const slowRunResult = await slowRunPromise;
    assert.equal(slowRunResult.statusCode, 200);
    assert.equal(slowRunResult.body.verdict, "Completed");

    const queueStats = await runExpressQueueAndRateLimitTests(port);
    const leftoverContainers = await docker.listLabeledContainers("pairprep=sandbox");
    assert.equal(leftoverContainers.length, 0);

    console.log(
      `[Attack 10 - Rapid Repeated Runs] PASS runnerBusy=503 acceptedQueued=${queueStats.acceptedCount} queueFull503=${queueStats.queueFullCount} rateLimit429=${queueStats.rateLimitedCount} retryAfterSec=${queueStats.retryAfterSec} finishedEvents=${queueStats.finishedEvents} leftoverSandboxContainers=${leftoverContainers.length}`
    );

    const dfEnd = await getDockerDf();
    const sandboxDfEntries = (dfEnd?.Containers || []).filter(
      (c) => c.Labels?.pairprep === "sandbox"
    );
    console.log(
      `[Host Docker Measurement] totalContainers=${(dfEnd?.Containers || []).length} leftoverSandboxContainers=${leftoverContainers.length} dfSandboxEntries=${sandboxDfEntries.length}`
    );
    assert.equal(sandboxDfEntries.length, 0);
  } finally {
    janitor.stop();
    await new Promise((resolve) => server.close(resolve));
  }
}

void main().catch((err) => {
  console.error("[attacks] FAILED:", err);
  process.exit(1);
});
