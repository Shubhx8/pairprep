import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import console from "node:console";
import fs from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const COMPOSE_FILE = "infra/docker-compose.yml";
const PROJECT_NAME = "pairprep-smoke";
const NETWORK_NAME = `${PROJECT_NAME}_runner_net`;
const SMOKE_SECRET = "pairprep-resilience-secret-32chars";
const DEBIAN_IMAGE =
  "debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e";
const NODE_IMAGE =
  "node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";

function resolveDockerSocketGid() {
  if (process.env.DOCKER_GID && /^\d+$/.test(process.env.DOCKER_GID.trim())) {
    return process.env.DOCKER_GID.trim();
  }

  if (process.platform !== "win32") {
    try {
      if (fs.existsSync("/var/run/docker.sock")) {
        return String(fs.statSync("/var/run/docker.sock").gid);
      }
    } catch {
      // Fall through to getent lookup
    }
    const getent = spawnSync("getent", ["group", "docker"], { encoding: "utf8" });
    if (getent.status === 0 && getent.stdout) {
      const gid = getent.stdout.trim().split(":")[2];
      if (gid && /^\d+$/.test(gid)) {
        return gid;
      }
    }
  }

  const probe = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--label",
      "pairprep=sandbox",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      DEBIAN_IMAGE,
      "stat",
      "-c",
      "%g",
      "/var/run/docker.sock",
    ],
    { encoding: "utf8" }
  );
  if (probe.status === 0 && probe.stdout && /^\d+$/.test(probe.stdout.trim())) {
    return probe.stdout.trim();
  }

  return "0";
}

function runCompose(args, env) {
  return execFileSync(
    "docker",
    ["compose", "-p", PROJECT_NAME, "-f", COMPOSE_FILE, ...args],
    {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
}

function listSandboxContainerIds() {
  const out = execFileSync(
    "docker",
    ["ps", "-aq", "--filter", "label=pairprep=sandbox"],
    { encoding: "utf8" }
  ).trim();
  return out ? out.split(/\r?\n/).filter(Boolean) : [];
}

function listRunningSandboxContainerIds() {
  const out = execFileSync("docker", ["ps", "-q", "--filter", "label=pairprep=sandbox"], {
    encoding: "utf8",
  }).trim();
  return out ? out.split(/\r?\n/).filter(Boolean) : [];
}

function assertZeroLeftoverSandboxContainers() {
  const ids = listSandboxContainerIds();
  assert.equal(
    ids.length,
    0,
    `Expected 0 leftover pairprep=sandbox containers, found: ${ids.join(", ")}`
  );
}

function runHelperScript(helperScript, labelSuffix = "helper") {
  return execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "--label",
      "pairprep=sandbox",
      "--name",
      `pairprep-resilience-${labelSuffix}-${Date.now()}`,
      "--network",
      NETWORK_NAME,
      "-e",
      `SMOKE_SECRET=${SMOKE_SECRET}`,
      NODE_IMAGE,
      "node",
      "-e",
      helperScript,
    ],
    { encoding: "utf8" }
  );
}

function buildWaitHealthyAndRunSnippet(runId, expectedStdout, source) {
  return [
    "const secret = process.env.SMOKE_SECRET;",
    "async function run() {",
    "  let health = null;",
    "  for (let i = 0; i < 40; i++) {",
    "    try {",
    "      const r = await fetch('http://runner:4000/healthz', { signal: AbortSignal.timeout(1500) });",
    "      if (r.ok) {",
    "        health = await r.json();",
    "        if (health.status === 'ok' && health.dockerOk === true) break;",
    "      }",
    "    } catch {}",
    "    await new Promise((r) => setTimeout(r, 500));",
    "  }",
    "  if (!health || health.status !== 'ok' || health.dockerOk !== true) {",
    "    throw new Error('Runner healthz did not become ready: ' + JSON.stringify(health));",
    "  }",
    "  const execRes = await fetch('http://runner:4000/execute', {",
    "    method: 'POST',",
    "    headers: { 'Content-Type': 'application/json', 'X-Runner-Secret': secret },",
    `    body: JSON.stringify({ runId: ${JSON.stringify(runId)}, language: 'python', source: ${JSON.stringify(source)}, stdin: '' }),`,
    "  });",
    "  if (execRes.status !== 200) {",
    "    throw new Error('Expected 200 from /execute, got ' + execRes.status + ' ' + await execRes.text());",
    "  }",
    "  const body = await execRes.json();",
    `  if (body.verdict !== 'Completed' || body.stdout.trim() !== ${JSON.stringify(expectedStdout)}) {`,
    "    throw new Error('Unexpected execution output: ' + JSON.stringify(body));",
    "  }",
    "  console.log(JSON.stringify({ verdict: body.verdict, stdout: body.stdout.trim(), durationMs: body.durationMs }));",
    "}",
    "run().catch((e) => { console.error(e); process.exit(1); });",
  ].join("\n");
}

function buildProbeUnavailableSnippet() {
  return [
    "async function run() {",
    "  try {",
    "    const r = await fetch('http://runner:4000/healthz', { signal: AbortSignal.timeout(2000) });",
    "    throw new Error('Expected stopped runner to be unreachable, got HTTP ' + r.status);",
    "  } catch (err) {",
    "    if (err && typeof err.message === 'string' && err.message.startsWith('Expected stopped runner')) throw err;",
    "    console.log(JSON.stringify({ unavailable: true, error: String(err && err.message || err) }));",
    "  }",
    "}",
    "run().catch((e) => { console.error(e); process.exit(1); });",
  ].join("\n");
}

async function waitForSandboxesToDrain(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (listSandboxContainerIds().length === 0) {
      return;
    }
    await sleep(400);
  }
}

async function main() {
  const dockerGid = resolveDockerSocketGid();
  console.log(`[runner-resilience] resolved DOCKER_GID=${dockerGid}`);

  const composeEnv = {
    ...process.env,
    DOCKER_GID: dockerGid,
    RUNNER_SECRET: SMOKE_SECRET,
    // Short janitor thresholds strictly on the isolated local smoke runner:
    // long enough (4s) not to reap the in-flight client helper during the stop
    // test, short enough to sweep orphaned sandbox containers quickly on restart.
    JANITOR_INTERVAL_MS: "500",
    JANITOR_MAX_AGE_MS: "4000",
  };

  let mainError = null;
  let teardownError = null;
  let inflightChild = null;
  let inflightHelperName = null;

  // Pre-clean any stale pairprep-smoke resources without touching any other stack.
  try {
    runCompose(["down", "-v", "--remove-orphans"], composeEnv);
  } catch {
    // Ignore when project does not exist yet
  }

  try {
    console.log(
      `[runner-resilience] building and starting runner-only project '${PROJECT_NAME}'...`
    );
    runCompose(["up", "-d", "--build", "runner"], composeEnv);

    // Wait briefly in case a prior aborted run left an aged pairprep=sandbox container for the janitor.
    await waitForSandboxesToDrain(5_000);

    // 1. Baseline healthy + Python Completed
    const baseOut = runHelperScript(
      buildWaitHealthyAndRunSnippet(
        "resilience-base-1",
        "resilience_base_ok",
        "print('resilience_base_ok')\n"
      ),
      "base"
    );
    console.log(`[runner-resilience] PASS (1/4 baseline) ${baseOut.trim()}`);

    // 2. Stop runner while idle -> unreachable
    console.log("[runner-resilience] stopping runner while idle...");
    runCompose(["stop", "-t", "2", "runner"], composeEnv);
    const unavailOut = runHelperScript(buildProbeUnavailableSnippet(), "idle-stop");
    console.log(`[runner-resilience] PASS (2/4 idle stop) ${unavailOut.trim()}`);
    assertZeroLeftoverSandboxContainers();

    // 3. Restart runner -> recovers cleanly
    console.log("[runner-resilience] restarting runner after idle stop...");
    runCompose(["start", "runner"], composeEnv);
    const recIdleOut = runHelperScript(
      buildWaitHealthyAndRunSnippet(
        "resilience-recover-idle-1",
        "resilience_recover_idle_ok",
        "print('resilience_recover_idle_ok')\n"
      ),
      "recover-idle"
    );
    console.log(`[runner-resilience] PASS (3/4 idle recovery) ${recIdleOut.trim()}`);

    // 4. Mid-flight runner stop while a real Python container is executing
    inflightHelperName = `pairprep-resilience-inflight-${Date.now()}`;
    const inflightScript = [
      "const secret = process.env.SMOKE_SECRET;",
      "async function run() {",
      "  console.log('INFLIGHT_SENT');",
      "  try {",
      "    const r = await fetch('http://runner:4000/execute', {",
      "      method: 'POST',",
      "      headers: { 'Content-Type': 'application/json', 'X-Runner-Secret': secret },",
      "      body: JSON.stringify({",
      "        runId: 'resilience-inflight-1',",
      "        language: 'python',",
      "        source: \"import time\\ntime.sleep(4.5)\\nprint('too_late')\\n\",",
      "        stdin: '',",
      "      }),",
      "      signal: AbortSignal.timeout(12000),",
      "    });",
      "    const text = await r.text();",
      "    console.log(JSON.stringify({ status: r.status, text: text.slice(0, 200) }));",
      "    if (r.status === 200 && text.includes('too_late')) process.exit(2);",
      "  } catch (err) {",
      "    console.log(JSON.stringify({ aborted: true, error: String(err && err.message || err) }));",
      "  }",
      "}",
      "run();",
    ].join("\n");

    let helperStdout = "";
    let helperStderr = "";
    inflightChild = spawn(
      "docker",
      [
        "run",
        "--rm",
        "--label",
        "pairprep=sandbox",
        "--name",
        inflightHelperName,
        "--network",
        NETWORK_NAME,
        "-e",
        `SMOKE_SECRET=${SMOKE_SECRET}`,
        NODE_IMAGE,
        "node",
        "-e",
        inflightScript,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    inflightChild.stdout.on("data", (chunk) => {
      helperStdout += String(chunk);
    });
    inflightChild.stderr.on("data", (chunk) => {
      helperStderr += String(chunk);
    });

    const inflightExit = new Promise((resolve, reject) => {
      inflightChild.once("error", reject);
      inflightChild.once("close", (code) => resolve(code));
    });

    // Wait deterministically until BOTH helper container and the real Python sandbox container are running
    const detectDeadline = Date.now() + 15_000;
    let sawSandboxChild = false;
    while (Date.now() < detectDeadline) {
      const running = listRunningSandboxContainerIds();
      if (running.length >= 2) {
        sawSandboxChild = true;
        break;
      }
      await sleep(150);
    }
    assert.ok(
      sawSandboxChild,
      `Expected runner to spawn a real Python sandbox container before stopping (stdout=${helperStdout.trim()}, stderr=${helperStderr.trim()})`
    );

    console.log(
      "[runner-resilience] detected active sandbox container; stopping runner mid-flight..."
    );
    runCompose(["stop", "-t", "2", "runner"], composeEnv);

    const inflightCode = await inflightExit;
    inflightChild = null;
    inflightHelperName = null;
    console.log(
      `[runner-resilience] mid-flight client exited code=${inflightCode} stdout=${JSON.stringify(helperStdout.trim())} stderr=${JSON.stringify(helperStderr.trim())}`
    );
    assert.equal(
      inflightCode,
      0,
      `Expected mid-flight client to handle runner stop cleanly (exit=${inflightCode}, stdout=${helperStdout.trim()}, stderr=${helperStderr.trim()})`
    );

    // Restart runner so janitor sweeps any orphan container (or self-terminated timeout -s KILL exits)
    console.log(
      "[runner-resilience] restarting runner and waiting for janitor/timeout cleanup..."
    );
    runCompose(["start", "runner"], composeEnv);

    await waitForSandboxesToDrain(15_000);
    assertZeroLeftoverSandboxContainers();

    const recMidOut = runHelperScript(
      buildWaitHealthyAndRunSnippet(
        "resilience-recover-midflight-1",
        "resilience_recover_midflight_ok",
        "print('resilience_recover_midflight_ok')\n"
      ),
      "recover-midflight"
    );

    assertZeroLeftoverSandboxContainers();
    console.log(
      `[runner-resilience] PASS (4/4 mid-flight stop + janitor + recovery) ${recMidOut.trim()}`
    );
  } catch (err) {
    mainError = err;
    console.error("[runner-resilience] error during test:", err);
  } finally {
    if (inflightChild && inflightHelperName) {
      try {
        spawnSync("docker", ["rm", "-f", inflightHelperName], { stdio: "ignore" });
      } catch {
        // Ignore cleanup failure
      }
    }
    console.log(`[runner-resilience] tearing down project '${PROJECT_NAME}'...`);
    try {
      runCompose(["down", "-v", "--remove-orphans"], composeEnv);
    } catch (err) {
      teardownError = err;
      console.error("[runner-resilience] teardown error:", err);
    }
    const leftovers = listSandboxContainerIds();
    if (leftovers.length > 0) {
      const psDetails = spawnSync(
        "docker",
        ["ps", "-a", "--filter", "label=pairprep=sandbox"],
        { encoding: "utf8" }
      ).stdout;
      console.error("[runner-resilience] leftover containers:\n" + psDetails);
    }
    if (!mainError) {
      assertZeroLeftoverSandboxContainers();
    }
    if (leftovers.length === 0) {
      console.log("[runner-resilience] verified 0 leftover pairprep=sandbox containers.");
    }
  }

  if (mainError) {
    throw mainError;
  }
  if (teardownError) {
    throw teardownError;
  }
}

void main().catch((err) => {
  console.error("[runner-resilience] FAILED:", err);
  process.exit(1);
});
