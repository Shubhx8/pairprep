import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import console from "node:console";
import http from "node:http";
import process from "node:process";
import { HttpDockerClient } from "../../apps/runner/dist/dockerClient.js";
import { RunnerExecutor } from "../../apps/runner/dist/executor.js";
import { SandboxJanitor } from "../../apps/runner/dist/janitor.js";
import { createRunnerServer } from "../../apps/runner/dist/server.js";

const socketPath =
  process.env.DOCKER_SOCKET_PATH ||
  (process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock");

const SECRET = "pairprep-local-attack-test-secret-32c";

function postExecute(port, payload) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/execute",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
          "X-Runner-Secret": SECRET,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          });
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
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

    const remainingSandboxContainers =
      await docker.listLabeledContainers("pairprep=sandbox");
    assert.equal(remainingSandboxContainers.length, 0);

    const df = await getDockerDf();
    const sandboxContainersInDf = (df?.Containers || []).filter(
      (c) => c.Labels?.pairprep === "sandbox"
    );
    console.log(
      `[Attack 4 - 10M Output Flood] PASS verdict=${a4.body.verdict} peakOutputBytes=${a4.body.peakOutputBytes} retainedStdoutBytes=${Buffer.byteLength(a4.body.stdout, "utf8")} runnerRssBefore=${rssPreA4Mb}MiB runnerRssAfter=${rssPostA4Mb}MiB leftoverSandboxContainers=${remainingSandboxContainers.length} dfSandboxEntries=${sandboxContainersInDf.length}`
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

    const dfEnd = await getDockerDf();
    const totalContainersCount = (dfEnd?.Containers || []).length;
    const totalContainerRwBytes = (dfEnd?.Containers || []).reduce(
      (acc, c) => acc + (c.SizeRw || 0),
      0
    );
    console.log(
      `[Host Docker Measurement] totalContainers=${totalContainersCount} totalContainerSizeRwBytes=${totalContainerRwBytes}`
    );
  } finally {
    janitor.stop();
    await new Promise((resolve) => server.close(resolve));
  }
}

void main().catch((err) => {
  console.error("[attacks] FAILED:", err);
  process.exit(1);
});
