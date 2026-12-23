#!/usr/bin/env node
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ProblemBankFileSchema,
  normalizeJudgeOutput,
} from "../packages/shared/dist/problems/index.js";
import { DEFAULT_DOCKER_SOCKET_PATH } from "../apps/runner/dist/config.js";
import { HttpDockerClient } from "../apps/runner/dist/dockerClient.js";
import { RunnerExecutor } from "../apps/runner/dist/executor.js";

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
      let solFailed = false;

      for (const test of sortedTests) {
        totalTestRuns++;
        const runId = `pb3_${problem.slug.replace(/[^a-z0-9]/gi, "").slice(0, 12)}_${lang.key.slice(0, 2)}_${test.order}`;
        const res = await executor.execute({
          runId,
          language: lang.key,
          source,
          stdin: test.input,
        });

        const check = verifyReferenceOutput(res.verdict, res.stdout, test.expected);
        if (!check.ok) {
          solFailed = true;
          const errMsg = `${problem.slug} [${lang.key}] test #${test.order} (${test.isHidden ? "hidden" : "sample"}): ${check.reason}`;
          if (res.stderr) {
            console.error(`FAIL ${errMsg} stderr=${res.stderr.slice(0, 200)}`);
          } else {
            console.error(`FAIL ${errMsg}`);
          }
          failures.push(errMsg);
          break;
        }
      }

      const elapsedMs = Date.now() - solStart;
      if (!solFailed) {
        passedSolutions++;
        console.log(
          `PASS ${problem.slug} [${lang.key}] ${sortedTests.length}/${sortedTests.length} tests (${elapsedMs}ms)`
        );
      }
    }
  }

  const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
  console.log(
    `\nProblem bank validation summary: ${passedSolutions}/${totalSolutions} solutions passed across ${totalTestRuns} sandbox runs in ${totalSec}s.`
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
