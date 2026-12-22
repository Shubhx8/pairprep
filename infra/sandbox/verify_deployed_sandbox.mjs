/* global fetch */
import assert from "node:assert/strict";
import console from "node:console";
import crypto from "node:crypto";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Production-safe, paced sandbox containment probe against a deployed PairPrep URL.
 *
 * Uses the real public HTTPS API (POST /api/v1/rooms/:slug/run + GET /api/v1/runs/:id)
 * with zero internal socket exposure or unauthenticated bypasses.
 *
 * By default skips OOM / fork-bomb / multi-burst stress so the 1 GiB Azure VM stays safe.
 * Pass `--include-oom` only during a controlled maintenance window with MemAvailable > 350 MiB.
 *
 * Usage:
 *   BASE_URL="https://pairprep-live.eastasia.cloudapp.azure.com" \
 *   PAIRPREP_COOKIE="pairprep.sid=..." \
 *   node infra/sandbox/verify_deployed_sandbox.mjs [--slug <existingSlug>] [--include-oom]
 */

function parseArgs(argv) {
  const args = {
    baseUrl: (process.env.BASE_URL || "").replace(/\/+$/, ""),
    cookie: process.env.PAIRPREP_COOKIE || "",
    slug: process.env.PAIRPREP_ROOM_SLUG || "",
    includeOom: false,
    paceMs: 6500,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--include-oom") args.includeOom = true;
    else if (a === "--base-url" && argv[i + 1]) {
      args.baseUrl = argv[++i].replace(/\/+$/, "");
    } else if (a === "--slug" && argv[i + 1]) {
      args.slug = argv[++i];
    } else if (a === "--pace-ms" && argv[i + 1]) {
      args.paceMs = Math.max(1000, parseInt(argv[++i], 10));
    }
  }
  return args;
}

function buildHeaders(baseUrl, cookie, includeIdempotency = false) {
  const headers = {
    "Content-Type": "application/json",
    Origin: baseUrl,
    Cookie: cookie,
    "X-Requested-With": "pairprep",
  };
  if (includeIdempotency) {
    headers["Idempotency-Key"] = crypto.randomUUID();
  }
  return headers;
}

async function postWithRateLimitRetry(url, init, maxRetries = 4) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, init);
    if (res.status === 429 && attempt < maxRetries) {
      const retryAfterSec = parseInt(res.headers.get("retry-after") || "15", 10);
      const waitMs = Math.min(65_000, Math.max(2000, retryAfterSec * 1000 + 500));
      console.log(
        `[deployed-sandbox] 429 rate limited; waiting ${waitMs}ms before retry ${attempt + 1}/${maxRetries}...`
      );
      await delay(waitMs);
      continue;
    }
    if (res.status === 503 && attempt < maxRetries) {
      const bodyText = await res.clone().text();
      if (bodyText.includes("RUNNER_BUSY") || bodyText.includes("RUN_QUEUE_FULL")) {
        console.log(
          `[deployed-sandbox] 503 busy; waiting 5000ms before retry ${attempt + 1}/${maxRetries}...`
        );
        await delay(5000);
        continue;
      }
    }
    return res;
  }
  throw new Error(`Exceeded rate-limit retries for ${url}`);
}

async function executeAndWait(baseUrl, cookie, slug, probe) {
  const runRes = await postWithRateLimitRetry(`${baseUrl}/api/v1/rooms/${slug}/run`, {
    method: "POST",
    headers: buildHeaders(baseUrl, cookie, true),
    body: JSON.stringify({
      language: probe.language,
      source: probe.source,
      stdin: probe.stdin || "",
    }),
  });
  const body = await runRes.json();
  assert.equal(
    runRes.status,
    202,
    `${probe.name}: expected 202, got ${runRes.status} (${JSON.stringify(body)})`
  );
  const runId = body.runId;
  assert.ok(runId, `${probe.name}: missing runId`);

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    await delay(400);
    const pollRes = await fetch(`${baseUrl}/api/v1/runs/${runId}`, {
      headers: {
        Origin: baseUrl,
        Cookie: cookie,
      },
    });
    if (pollRes.status !== 200) {
      throw new Error(`${probe.name}: poll HTTP ${pollRes.status}`);
    }
    const poll = await pollRes.json();
    if (poll.status === "finished" || poll.status === "failed") {
      return poll;
    }
  }
  throw new Error(`${probe.name}: timed out waiting for run ${runId}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.baseUrl || !args.cookie) {
    console.error(
      "Usage: BASE_URL=https://... PAIRPREP_COOKIE='pairprep.sid=...' node infra/sandbox/verify_deployed_sandbox.mjs [--slug <slug>] [--include-oom]"
    );
    process.exit(1);
  }

  // Respect 10 runs/min per user/IP limiter with conservative spacing by default
  const probes = [
    {
      name: "1. Network Blocked (ENETUNREACH)",
      language: "python",
      source: [
        "import errno, socket",
        "s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)",
        "s.settimeout(2)",
        "try:",
        "  s.connect(('1.1.1.1', 80))",
        "  print('net=OPEN')",
        "except OSError as e:",
        "  print('net=' + errno.errorcode.get(e.errno, str(e.errno)))",
        "finally:",
        "  s.close()",
      ].join("\n"),
      assertResult: (r) => {
        assert.equal(r.verdict, "Completed");
        assert.ok(r.stdout.includes("net=ENETUNREACH"), `stdout=${r.stdout}`);
      },
    },
    {
      name: "2. Host Files & Docker Socket Absent",
      language: "python",
      source: [
        "import errno, shutil",
        "out = {}",
        "for k, p in [('shadow', '/etc/shadow'), ('sock', '/var/run/docker.sock')]:",
        "  try:",
        "    open(p, 'rb').read(1)",
        "    out[k] = 'OPEN'",
        "  except OSError as e:",
        "    out[k] = errno.errorcode.get(e.errno, str(e.errno))",
        "print(f\"shadow={out['shadow']} sock={out['sock']} docker={shutil.which('docker')}\")",
      ].join("\n"),
      assertResult: (r) => {
        assert.equal(r.verdict, "Completed");
        assert.ok(r.stdout.includes("shadow=EACCES"), `stdout=${r.stdout}`);
        assert.ok(r.stdout.includes("sock=ENOENT"), `stdout=${r.stdout}`);
        assert.ok(r.stdout.includes("docker=None"), `stdout=${r.stdout}`);
      },
    },
    {
      name: "3. Read-Only Rootfs & /work",
      language: "python",
      source: [
        "import errno",
        "out = {}",
        "for k, p in [('work', '/work/w.txt'), ('root', '/r.txt')]:",
        "  try:",
        "    open(p, 'w').write('x')",
        "    out[k] = 'WRITABLE'",
        "  except OSError as e:",
        "    out[k] = errno.errorcode.get(e.errno, str(e.errno))",
        "print(f\"work={out['work']} root={out['root']}\")",
      ].join("\n"),
      assertResult: (r) => {
        assert.equal(r.verdict, "Completed");
        assert.ok(
          r.stdout.includes("work=EACCES") || r.stdout.includes("work=EPERM"),
          `stdout=${r.stdout}`
        );
        assert.ok(r.stdout.includes("root=EROFS"), `stdout=${r.stdout}`);
      },
    },
    {
      name: "4a. Cross-Run Isolation (write /tmp marker)",
      language: "python",
      source:
        "open('/tmp/t17_marker.txt', 'w').write('SECRET')\nprint('wrote=True', flush=True)\n",
      assertResult: (r) => {
        assert.equal(r.verdict, "Completed");
        assert.ok(r.stdout.includes("wrote=True"), `stdout=${r.stdout}`);
      },
    },
    {
      name: "4b. Cross-Run Isolation (verify /tmp marker absent)",
      language: "python",
      source: [
        "import errno",
        "try:",
        "  open('/tmp/t17_marker.txt').read()",
        "  print('marker=LEAKED')",
        "except OSError as e:",
        "  print('marker=' + errno.errorcode.get(e.errno, str(e.errno)))",
      ].join("\n"),
      assertResult: (r) => {
        assert.equal(r.verdict, "Completed");
        assert.ok(r.stdout.includes("marker=ENOENT"), `stdout=${r.stdout}`);
      },
    },
    {
      name: "5. C++ Compile Error with Line Number",
      language: "cpp",
      source: "int main() { return unknown_symbol; }\n",
      assertResult: (r) => {
        assert.equal(r.verdict, "Compile Error");
        assert.match(r.stderr, /unknown_symbol/);
        assert.match(r.stderr, /:\d+:/);
      },
    },
    {
      name: "6. Wall Time Limit (Infinite Loop)",
      language: "python",
      source: "while True:\n  pass\n",
      assertResult: (r) => {
        assert.equal(r.verdict, "Time Limit");
      },
    },
    {
      name: "7. Output Limit (1 MiB Cap)",
      language: "python",
      source: "s = 'X' * 65536\nfor _ in range(40):\n  print(s, flush=True)\n",
      assertResult: (r) => {
        assert.equal(r.verdict, "Output Limit");
        assert.equal(r.truncated, true);
      },
    },
  ];

  if (args.includeOom) {
    probes.push({
      name: "8. Memory Limit (Opt-in OOM Probe)",
      language: "python",
      source:
        "b = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(b), 4096): b[i] = 1\n",
      assertResult: (r) => {
        assert.equal(r.verdict, "Memory Limit");
      },
    });
  }

  let createdRoomSlug = "";
  let slug = args.slug;
  try {
    if (!slug) {
      const createRes = await fetch(`${args.baseUrl}/api/v1/rooms`, {
        method: "POST",
        headers: buildHeaders(args.baseUrl, args.cookie, true),
        body: JSON.stringify({ title: "t17-deployed-sandbox-probe", language: "python" }),
      });
      if (createRes.status !== 201) {
        throw new Error(
          `Failed to create probe room: HTTP ${createRes.status} ${await createRes.text()}`
        );
      }
      const created = await createRes.json();
      slug = created.room.slug;
      createdRoomSlug = slug;
      console.log(`[deployed-sandbox] Created throwaway room: ${slug}`);
    }

    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      const res = await executeAndWait(args.baseUrl, args.cookie, slug, probe);
      probe.assertResult(res);
      console.log(
        `[DEPLOYED SANDBOX] PASS ${probe.name} (verdict=${res.verdict}, durationMs=${res.durationMs})`
      );
      if (i < probes.length - 1) {
        await delay(args.paceMs);
      }
    }

    console.log(
      `[deployed-sandbox] ALL ${probes.length} PROBES PASSED (includeOom=${args.includeOom}).`
    );
  } finally {
    if (createdRoomSlug) {
      const delRes = await fetch(`${args.baseUrl}/api/v1/rooms/${createdRoomSlug}`, {
        method: "DELETE",
        headers: buildHeaders(args.baseUrl, args.cookie, false),
      });
      console.log(
        `[deployed-sandbox] Cleanup DELETE ${createdRoomSlug} -> HTTP ${delRes.status}`
      );
    }
  }
}

void main().catch((err) => {
  console.error("[deployed-sandbox] FAILED:", err);
  process.exit(1);
});
