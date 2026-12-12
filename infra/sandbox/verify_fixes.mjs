import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import http from "node:http";
import process from "node:process";
import { clearInterval, setInterval, setTimeout } from "node:timers";

const RUNNER_SECRET = "verify-fixes-runner-secret-32-chr";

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
          "X-Runner-Secret": RUNNER_SECRET,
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

function getProcessRssBytes(pid) {
  if (process.platform === "win32") {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).WorkingSet64`],
      { encoding: "utf8" }
    ).trim();
    return Number.parseInt(out, 10);
  }
  const out = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], {
    encoding: "utf8",
  }).trim();
  return Number.parseInt(out, 10) * 1024;
}

async function waitForHealth(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await new Promise((resolve) => {
        http
          .get(`http://127.0.0.1:${port}/healthz`, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
          })
          .on("error", () => resolve(false));
      });
      if (ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Compiled runner failed to become healthy");
}

async function main() {
  const port = 4399;
  const child = spawn(process.execPath, ["apps/runner/dist/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      NODE_OPTIONS: "--max-old-space-size=64",
      RUNNER_SECRET,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForHealth(port);
    const idleRssMb = (getProcessRssBytes(child.pid) / (1024 * 1024)).toFixed(2);
    console.log(`[Compiled Runner] idle RSS (node dist/index.js): ${idleRssMb} MiB`);

    // Generate valid C++20 source (< 1 KB) producing ~11-12 MB static ELF binary via initialized .rodata string
    const cppSource = [
      "#include <cstdint>",
      "#include <fstream>",
      "#include <iostream>",
      '#define S32 "0123456789ABCDEF0123456789ABCDEF"',
      "#define S256 S32 S32 S32 S32 S32 S32 S32 S32",
      "#define S2K S256 S256 S256 S256 S256 S256 S256 S256",
      "#define S16K S2K S2K S2K S2K S2K S2K S2K S2K",
      "#define S128K S16K S16K S16K S16K S16K S16K S16K S16K",
      "#define S1M S128K S128K S128K S128K S128K S128K S128K S128K",
      "const char kPayload[] = S1M S1M S1M S1M S1M S1M S1M S1M S1M S1M;",
      "int main() {",
      '  std::ifstream exe("/proc/self/exe", std::ios::binary | std::ios::ate);',
      "  auto binBytes = exe.tellg();",
      "  volatile uint32_t acc = 0;",
      "  for (size_t i = 0; i < sizeof(kPayload) - 1; i += 4096) acc += static_cast<uint8_t>(kPayload[i]);",
      '  std::cout << "binary_bytes=" << binBytes << ",acc=" << acc << "\\n";',
      "}",
    ].join("\n");

    let peakRssBytes = getProcessRssBytes(child.pid);
    const sampler = setInterval(() => {
      try {
        const rss = getProcessRssBytes(child.pid);
        if (rss > peakRssBytes) peakRssBytes = rss;
      } catch {
        // ignore if sampling races exit
      }
    }, 100);

    const largeRes = await postExecute(port, {
      runId: "fix1-large-cpp",
      language: "cpp",
      source: cppSource,
      stdin: "",
    });
    clearInterval(sampler);

    const afterRssBytes = getProcessRssBytes(child.pid);
    const peakRssMb = (peakRssBytes / (1024 * 1024)).toFixed(2);
    const afterRssMb = (afterRssBytes / (1024 * 1024)).toFixed(2);

    assert.equal(largeRes.statusCode, 200);
    console.log(
      `[Fix 1 - Large C++ Binary (~11+ MiB rodata)] verdict=${largeRes.body.verdict} compileMs=${largeRes.body.compileDurationMs} totalMs=${largeRes.body.durationMs} stdout=${JSON.stringify(largeRes.body.stdout.trim())} stderr=${JSON.stringify(largeRes.body.stderr.trim().slice(0, 120))}`
    );
    console.log(
      `[Compiled Runner RSS] idle=${idleRssMb} MiB peakDuringLargeCpp=${peakRssMb} MiB after=${afterRssMb} MiB`
    );
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }

  // Verify Docker build of apps/runner/Dockerfile with npm ci + flock -n as non-root USER node
  console.log(
    "[Fix 1/3 - Docker Build] Building apps/runner/Dockerfile (runs npm ci)..."
  );
  execFileSync(
    "docker",
    ["build", "-f", "apps/runner/Dockerfile", "-t", "pairprep-runner-verify:local", "."],
    { stdio: "inherit" }
  );

  console.log("[Fix 1 - Docker flock -n] Verifying non-root USER node and flock -n...");
  const flockOut = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "--label",
      "pairprep=sandbox",
      "pairprep-runner-verify:local",
      "sh",
      "-c",
      "id && flock -n /var/run/pairprep-runner/runner.lock sh -c 'sleep 1' & P=$!; sleep 0.2; if flock -n /var/run/pairprep-runner/runner.lock true; then echo FLOCK_FAILED; exit 1; else echo FLOCK_BLOCKED_SECOND=OK; fi; wait $P",
    ],
    { encoding: "utf8" }
  );
  console.log(flockOut.trim());
  assert.ok(flockOut.includes("uid=1000(node)"));
  assert.ok(flockOut.includes("FLOCK_BLOCKED_SECOND=OK"));
}

void main().catch((err) => {
  console.error("[verify_fixes] FAILED:", err);
  process.exit(1);
});
