#!/usr/bin/env node
import console from "node:console";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BATCH_WALL_TIME_MS } from "../packages/shared/dist/judge/index.js";
import {
  ProblemBankFileSchema,
  normalizeJudgeOutput,
} from "../packages/shared/dist/problems/index.js";
import {
  JUDGE_BATCH_WALL_TIME_MS,
  JUDGE_CLI_BATCH_WALL_TIME_MS,
} from "../packages/shared/dist/submissions/index.js";
import { DEFAULT_DOCKER_SOCKET_PATH } from "../apps/runner/dist/config.js";
import { HttpDockerClient } from "../apps/runner/dist/dockerClient.js";
import { RunnerExecutor } from "../apps/runner/dist/executor.js";
import { buildFunctionDriver } from "../apps/server/dist/judge/driverCodegen.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const bankDir = path.join(rootDir, "content", "problems", "bank");
const refDir = path.join(rootDir, "content", "problems", "reference");

const LANGUAGES = [
  { key: "python", ext: ".py" },
  { key: "cpp", ext: ".cpp" },
  { key: "javascript", ext: ".js" },
];

/**
 * Compares a runner execution verdict and stdout against expected output using
 * canonical judge normalization. Exported for negative-case unit testing.
 */
export function verifyReferenceOutput(verdict, actualStdout, expectedStdout) {
  if (verdict !== "Completed") {
    return { ok: false, reason: `verdict=${verdict}` };
  }
  const actual = normalizeJudgeOutput(actualStdout);
  const expected = normalizeJudgeOutput(expectedStdout);
  if (actual !== expected) {
    return {
      ok: false,
      reason: `output mismatch (actual=${JSON.stringify(actual.slice(0, 120))}, expected=${JSON.stringify(expected.slice(0, 120))})`,
    };
  }
  return { ok: true, reason: "" };
}

function parseArgs(argv) {
  let problemFilter = null;
  let langFilter = null;
  for (const arg of argv) {
    if (arg.startsWith("--problem=")) {
      problemFilter = arg.slice("--problem=".length).trim();
    } else if (arg.startsWith("--lang=")) {
      langFilter = arg.slice("--lang=".length).trim();
    }
  }
  return { problemFilter, langFilter };
}

async function main() {
  const { problemFilter, langFilter } = parseArgs(process.argv.slice(2));

  const files = fs
    .readdirSync(bankDir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No problem bank JSON files found in ${bankDir}`);
  }

  const problems = [];
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
    const parsed = ProblemBankFileSchema.parse(raw);
    if (!problemFilter || parsed.slug === problemFilter) {
      problems.push(parsed);
    }
  }

  if (problems.length === 0) {
    throw new Error(`No problem matched --problem=${problemFilter}`);
  }

  const selectedLangs = langFilter
    ? LANGUAGES.filter((l) => l.key === langFilter)
    : LANGUAGES;
  if (selectedLangs.length === 0) {
    throw new Error(`Unsupported --lang=${langFilter}`);
  }

  const socketPath = process.env.DOCKER_SOCKET_PATH || DEFAULT_DOCKER_SOCKET_PATH;
  const docker = new HttpDockerClient(socketPath);
  const executor = new RunnerExecutor(docker);

  const startedAll = Date.now();
  let totalSolutions = 0;
  let passedSolutions = 0;
  let totalTestRuns = 0;
  const failures = [];

  for (const problem of problems) {
    const sortedTests = [...problem.tests].sort((a, b) => a.order - b.order);

    for (const lang of selectedLangs) {
      totalSolutions++;
      const refPath = path.join(refDir, lang.key, `${problem.slug}${lang.ext}`);
      if (!fs.existsSync(refPath)) {
        failures.push(`${problem.slug} [${lang.key}]: missing reference file ${refPath}`);
        continue;
      }

      const source = fs.readFileSync(refPath, "utf8");
      const solStart = Date.now();
      const runId = `pb3_${problem.slug.replace(/[^a-z0-9]/gi, "").slice(0, 12)}_${lang.key.slice(0, 2)}`;

      const isFunctionMode =
        problem.executionMode === "function" &&
        Boolean(problem.entrypoint) &&
        Boolean(problem.paramMeta?.length) &&
        Boolean(problem.returnType);

      const driver = isFunctionMode
        ? buildFunctionDriver({
            language: lang.key,
            source,
            entrypoint: problem.entrypoint,
            paramMeta: problem.paramMeta,
            returnType: problem.returnType,
            mutateParamIndex: problem.mutateParamIndex,
            nonce: crypto.randomBytes(16).toString("hex"),
          })
        : null;

      // Function mode: single-container batch with server driver; stdio: per-test AD-7.
      const batch = await executor.judgeBatch(
        {
          runId,
          language: lang.key,
          source,
          ...(driver
            ? {
                batchMode: "single_container",
                wrappedSource: driver.wrappedSource,
                driverNonce: driver.nonce,
                compareMode: problem.compareMode ?? "exact",
                userLineOffset: driver.userLineOffset,
                userEndLine: driver.userEndLine,
                batchWallTimeMs: BATCH_WALL_TIME_MS,
              }
            : { batchWallTimeMs: JUDGE_BATCH_WALL_TIME_MS }),
          stopOnFirstFatal: false,
          tests: sortedTests.map((t) => ({
            index: t.order,
            timeLimitMs: t.timeLimitMs,
            input: t.input,
            expected: t.expected,
          })),
        },
        { overrideBatchWallTimeMs: JUDGE_CLI_BATCH_WALL_TIME_MS }
      );

      totalTestRuns += batch.results.length;
      const elapsedMs = Date.now() - solStart;

      if (
        batch.verdictSummary === "Accepted" &&
        batch.passedTests === sortedTests.length &&
        batch.results.length === sortedTests.length
      ) {
        passedSolutions++;
        const compileNote =
          batch.compileDurationMs !== undefined
            ? ` (compile=${batch.compileDurationMs}ms)`
            : "";
        console.log(
          `PASS ${problem.slug} [${lang.key}] ${batch.passedTests}/${sortedTests.length} tests (${elapsedMs}ms)${compileNote}`
        );
      } else {
        const firstFail = batch.results.find((r) => r.verdict !== "Accepted");
        const detail = firstFail
          ? `test #${firstFail.index}: verdict=${firstFail.verdict}${firstFail.stderr ? ` stderr=${firstFail.stderr.slice(0, 200)}` : ""}`
          : `verdictSummary=${batch.verdictSummary}${batch.compileStderr ? ` compileStderr=${batch.compileStderr.slice(0, 200)}` : ""}`;
        const errMsg = `${problem.slug} [${lang.key}] (${batch.passedTests}/${sortedTests.length}): ${detail}`;
        console.error(`FAIL ${errMsg}`);
        failures.push(errMsg);
      }
    }
  }

  const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
  console.log(
    `\nProblem bank validation summary (judgeBatch): ${passedSolutions}/${totalSolutions} solutions passed across ${totalTestRuns} sandbox runs in ${totalSec}s.`
  );

  if (failures.length > 0) {
    console.error(`\nFailed (${failures.length}):`);
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  void main().catch((err) => {
    console.error("[validate-problem-bank] fatal error:", err);
    process.exit(1);
  });
}
