#!/usr/bin/env node
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT_DIR = process.cwd();

function normalizePath(rawPath) {
  const slashes = rawPath.replaceAll("\\", "/");
  const idx = slashes.search(/(?:^|\/)(apps|packages)\//);
  if (idx === -1) return slashes;
  return slashes[idx] === "/" ? slashes.slice(idx + 1) : slashes.slice(idx);
}

/**
 * Parses one or more LCOV files and merges DA line hits using boolean OR (union)
 * so unit + Docker integration suites combine cleanly without double-counting lines.
 */
function parseAndMergeLcov(filePaths) {
  const files = new Map();
  for (const rawFile of filePaths) {
    const absPath = path.resolve(ROOT_DIR, rawFile);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Missing LCOV file: ${absPath}`);
    }
    const content = fs.readFileSync(absPath, "utf8");
    let current = null;
    for (const line of content.split(/\r?\n/)) {
      if (line.startsWith("SF:")) {
        const key = normalizePath(line.slice(3).trim());
        if (!files.has(key)) files.set(key, new Map());
        current = files.get(key);
      } else if (current && line.startsWith("DA:")) {
        const parts = line.slice(3).split(",");
        const lineNo = Number(parts[0]);
        const hits = Number(parts[1]);
        if (!Number.isNaN(lineNo)) {
          current.set(lineNo, Boolean(current.get(lineNo)) || hits > 0);
        }
      } else if (line === "end_of_record") {
        current = null;
      }
    }
  }
  return files;
}

function evaluateBucket(merged, bucket) {
  let covered = 0;
  let total = 0;
  const matchedFiles = [];

  for (const [filePath, lineHits] of merged.entries()) {
    if (!bucket.match(filePath)) continue;
    matchedFiles.push(filePath);
    for (const hit of lineHits.values()) {
      total += 1;
      if (hit) covered += 1;
    }
  }

  const missingRequired = (bucket.requiredFiles ?? []).filter(
    (req) => !matchedFiles.includes(req)
  );
  if (matchedFiles.length === 0 || total === 0 || missingRequired.length > 0) {
    return {
      name: bucket.name,
      minPct: bucket.minPct,
      covered,
      total,
      pct: 0,
      files: matchedFiles.length,
      passed: false,
      error:
        missingRequired.length > 0
          ? `missing required file(s): ${missingRequired.join(", ")}`
          : "matched 0 files or 0 lines",
    };
  }

  const pct = (covered * 100) / total;
  return {
    name: bucket.name,
    minPct: bucket.minPct,
    covered,
    total,
    pct,
    files: matchedFiles.length,
    passed: pct >= bucket.minPct,
    error: null,
  };
}

function getArgs() {
  const args = { mode: "unit", lcov: [] };
  for (const raw of process.argv.slice(2)) {
    if (raw.startsWith("--mode=")) args.mode = raw.slice("--mode=".length);
    else if (raw.startsWith("--lcov=")) args.lcov.push(raw.slice("--lcov=".length));
  }
  return args;
}

function main() {
  const { mode, lcov } = getArgs();
  const lcovFiles =
    lcov.length > 0
      ? lcov
      : mode === "runner"
        ? ["coverage/runner-unit/lcov.info", "coverage/runner/lcov.info"]
        : ["coverage/unit/lcov.info"];

  const buckets =
    mode === "runner"
      ? [
          {
            name: "Runner executor.ts (unit + docker)",
            minPct: 90,
            match: (f) => f === "apps/runner/src/executor.ts",
            requiredFiles: ["apps/runner/src/executor.ts"],
          },
        ]
      : mode === "unit"
        ? [
            {
              name: "Server overall (apps/server/src)",
              minPct: 70,
              match: (f) => f.startsWith("apps/server/src/"),
              requiredFiles: [
                "apps/server/src/index.ts",
                "apps/server/src/middleware/authorization.ts",
              ],
            },
            {
              name: "Roles & Auth",
              minPct: 90,
              match: (f) =>
                [
                  "apps/server/src/middleware/requireAuth.ts",
                  "apps/server/src/middleware/requireOwnerAdmin.ts",
                  "apps/server/src/middleware/authorization.ts",
                  "apps/server/src/repos/roomMemberRepo.ts",
                  "apps/server/src/middleware/identity.ts",
                  "apps/server/src/events/authorization.ts",
                ].includes(f),
              requiredFiles: [
                "apps/server/src/middleware/requireAuth.ts",
                "apps/server/src/middleware/requireOwnerAdmin.ts",
                "apps/server/src/middleware/authorization.ts",
                "apps/server/src/repos/roomMemberRepo.ts",
                "apps/server/src/middleware/identity.ts",
                "apps/server/src/events/authorization.ts",
              ],
            },
            {
              name: "Server & Shared Judging",
              minPct: 90,
              match: (f) =>
                [
                  "apps/server/src/services/runnerClient.ts",
                  "apps/server/src/services/sampleRunStore.ts",
                  "apps/server/src/judge/driverCodegen.ts",
                  "apps/server/src/routes/submissions.ts",
                  "apps/server/src/services/runQueue.ts",
                  "apps/server/src/services/submitNotifier.ts",
                  "apps/server/src/routes/runs.ts",
                  "packages/shared/src/submissions/index.ts",
                  "apps/server/src/models/submissions.ts",
                ].includes(f),
              requiredFiles: [
                "apps/server/src/services/runnerClient.ts",
                "apps/server/src/services/sampleRunStore.ts",
                "apps/server/src/judge/driverCodegen.ts",
                "apps/server/src/routes/submissions.ts",
                "apps/server/src/services/runQueue.ts",
                "apps/server/src/services/submitNotifier.ts",
                "apps/server/src/routes/runs.ts",
                "packages/shared/src/submissions/index.ts",
                "apps/server/src/models/submissions.ts",
              ],
            },
          ]
        : null;

  if (!buckets) {
    throw new Error(`Unsupported --mode=${mode} (expected "unit" or "runner")`);
  }

  const merged = parseAndMergeLcov(lcovFiles);
  console.log(`=== PairPrep Coverage Bucket Gate (mode=${mode}) ===`);
  console.log(`LCOV inputs: ${lcovFiles.join(", ")}`);

  let failed = false;
  for (const bucket of buckets) {
    const res = evaluateBucket(merged, bucket);
    const status = res.passed ? "PASS" : "FAIL";
    const pctStr = `${res.pct.toFixed(2)}%`.padStart(7);
    const countStr = `(${res.covered}/${res.total} lines, ${res.files} files)`;
    console.log(
      `[${status}] ${res.name.padEnd(36)} ${pctStr}  [cap >= ${res.minPct}%]  ${countStr}${res.error ? ` — ${res.error}` : ""}`
    );
    if (!res.passed) failed = true;
  }

  if (failed) {
    process.exitCode = 1;
  }
}

main();
