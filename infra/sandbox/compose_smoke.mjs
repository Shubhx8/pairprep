import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import console from "node:console";
import fs from "node:fs";
import process from "node:process";

const COMPOSE_FILE = "infra/docker-compose.yml";
const PROJECT_NAME = "pairprep-smoke";
const NETWORK_NAME = `${PROJECT_NAME}_runner_net`;
const SMOKE_SECRET = "pairprep-compose-smoke-secret-32chars";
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

  // On Windows Docker Desktop (or Linux fallback), query socket GID from the VM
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

function assertZeroLeftoverSandboxContainers() {
  const leftover = execFileSync(
    "docker",
    ["ps", "-aq", "--filter", "label=pairprep=sandbox"],
    {
      encoding: "utf8",
    }
  ).trim();
  assert.equal(
    leftover,
    "",
    `Expected 0 leftover pairprep=sandbox containers, found: ${leftover}`
  );
}

async function main() {
  const dockerGid = resolveDockerSocketGid();
  console.log(`[compose:smoke] resolved DOCKER_GID=${dockerGid}`);

  const composeEnv = {
    ...process.env,
    DOCKER_GID: dockerGid,
    RUNNER_SECRET: SMOKE_SECRET,
  };

  let runnerUp = false;
  let teardownError = null;
  try {
    console.log(
      `[compose:smoke] building and starting runner under project '${PROJECT_NAME}'...`
    );
    runCompose(["up", "-d", "--build", "runner"], composeEnv);
    runnerUp = true;

    const containerId = runCompose(["ps", "-q", "runner"], composeEnv).trim();
    assert.ok(
      containerId.length > 0,
      "Expected running pairprep-smoke runner container ID"
    );

    const inspectRaw = execFileSync("docker", ["inspect", containerId], {
      encoding: "utf8",
    });
    const inspected = JSON.parse(inspectRaw)[0];
    const hostConfig = inspected?.HostConfig ?? {};
    const config = inspected?.Config ?? {};

    assert.ok(
      Array.isArray(hostConfig.CapDrop) && hostConfig.CapDrop.includes("ALL"),
      `Expected CapDrop to include ALL, got ${JSON.stringify(hostConfig.CapDrop)}`
    );
    assert.ok(
      Array.isArray(hostConfig.SecurityOpt) &&
        hostConfig.SecurityOpt.includes("no-new-privileges:true"),
      `Expected SecurityOpt to include no-new-privileges:true, got ${JSON.stringify(hostConfig.SecurityOpt)}`
    );
    assert.equal(hostConfig.ReadonlyRootfs, true, "Expected ReadonlyRootfs=true");
    assert.equal(config.User, "node", `Expected User=node, got ${config.User}`);
    assert.ok(
      Array.isArray(hostConfig.GroupAdd) && hostConfig.GroupAdd.includes(dockerGid),
      `Expected GroupAdd to include ${dockerGid}, got ${JSON.stringify(hostConfig.GroupAdd)}`
    );

    const flockCheck = spawnSync(
      "docker",
      [
        "compose",
        "-p",
        PROJECT_NAME,
        "-f",
        COMPOSE_FILE,
        "exec",
        "-T",
        "runner",
        "flock",
        "-n",
        "/var/run/pairprep-runner/runner.lock",
        "true",
      ],
      { env: composeEnv, encoding: "utf8" }
    );
    assert.notEqual(
      flockCheck.status,
      0,
      "Expected second flock -n /var/run/pairprep-runner/runner.lock to fail while runner holds lock"
    );

    console.log(
      "[compose:smoke] verified hardening flags and active flock -n lock; probing /healthz & /execute via runner_net..."
    );

    const helperScript = [
      "const secret = process.env.SMOKE_SECRET;",
      "async function run() {",
      "  let health = null;",
      "  for (let i = 0; i < 30; i++) {",
      "    try {",
      "      const r = await fetch('http://runner:4000/healthz');",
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
      "    body: JSON.stringify({",
      "      runId: 'compose-smoke-py-1',",
      "      language: 'python',",
      "      source: \"print('compose_smoke_ok', 6 * 7)\\n\",",
      "      stdin: '',",
      "    }),",
      "  });",
      "  if (execRes.status !== 200) {",
      "    throw new Error('Expected 200 from /execute, got ' + execRes.status + ' ' + await execRes.text());",
      "  }",
      "  const body = await execRes.json();",
      "  if (body.verdict !== 'Completed' || body.stdout.trim() !== 'compose_smoke_ok 42') {",
      "    throw new Error('Unexpected execution output: ' + JSON.stringify(body));",
      "  }",
      "  console.log(JSON.stringify({ health, verdict: body.verdict, stdout: body.stdout.trim(), durationMs: body.durationMs }));",
      "}",
      "run().catch((e) => { console.error(e); process.exit(1); });",
    ].join("\n");

    const smokeRun = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--label",
        "pairprep=sandbox",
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
    console.log(`[compose:smoke] PASS ${smokeRun.trim()}`);
  } finally {
    if (runnerUp) {
      console.log(`[compose:smoke] tearing down project '${PROJECT_NAME}'...`);
      try {
        runCompose(["down", "-v", "--remove-orphans"], composeEnv);
      } catch (err) {
        teardownError = err;
        console.error("[compose:smoke] teardown error:", err);
      }
    }
    assertZeroLeftoverSandboxContainers();
    console.log("[compose:smoke] verified 0 leftover pairprep=sandbox containers.");
  }
  if (teardownError) {
    throw teardownError;
  }
}

void main().catch((err) => {
  console.error("[compose:smoke] FAILED:", err);
  process.exit(1);
});
