#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BATCH_WALL_TIME_MS,
  PROBLEM_MAX_BANK_COMBINED_TEST_BYTES,
} from "../packages/shared/dist/judge/index.js";
import {
  ProblemBankFileSchema,
  normalizeJudgeOutput,
  utf8ByteLength,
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

const WARN_COMBINED_TEST_BYTES = 600 * 1024; // 600 KiB soft ceiling (keeps JSON-escaped /judge < 1.5 MiB)

const LANGUAGES = [
  { key: "python", ext: ".py" },
  { key: "cpp", ext: ".cpp" },
  { key: "javascript", ext: ".js" },
];

// Representative 10-problem smoke set covering every judge type & compare mode:
// stdio, int[], unordered_array, unordered_outer_array, bool, TreeNode, string[][],
// unordered_nested_array, ListNode, char[][], void+mutateParamIndex, and double/float_1e5.
const DEFAULT_SAMPLE_SLUGS = [
  "two-target-sum",
  "longest-unique-window",
  "pilot-two-sum",
  "pilot-valid-parentheses",
  "pilot-invert-binary-tree",
  "group-anagrams",
  "k-closest-points-to-origin",
  "reverse-linked-list",
  "surrounded-regions",
  "median-of-two-sorted-arrays",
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
  let schemaOnly = false;
  let changed = false;
  let sample = false;
  let baseRef = "origin/main";
  let shard = null;

  for (const arg of argv) {
    if (arg === "--schema-only") {
      schemaOnly = true;
    } else if (arg === "--changed") {
      changed = true;
    } else if (arg === "--sample") {
      sample = true;
    } else if (arg.startsWith("--problem=")) {
      problemFilter = arg.slice("--problem=".length).trim();
    } else if (arg.startsWith("--lang=")) {
      langFilter = arg.slice("--lang=".length).trim();
    } else if (arg.startsWith("--base=")) {
      baseRef = arg.slice("--base=".length).trim() || "origin/main";
    } else if (arg.startsWith("--shard=")) {
      const m = /^(\d+)\/(\d+)$/.exec(arg.slice("--shard=".length).trim());
      if (!m) throw new Error(`Invalid --shard format: ${arg} (expected i/n)`);
      const index = Number.parseInt(m[1], 10);
      const total = Number.parseInt(m[2], 10);
      if (index < 1 || total < 1 || index > total) {
        throw new Error(`Invalid --shard bounds: ${index}/${total}`);
      }
      shard = { index, total };
    }
  }
  return { problemFilter, langFilter, schemaOnly, changed, sample, baseRef, shard };
}

function getChangedProblemSlugs(baseRef) {
  let output = "";
  try {
    output = execFileSync(
      "git",
      [
        "diff",
        "--name-only",
        "--diff-filter=ACMR",
        `${baseRef}...HEAD`,
        "--",
        "content/problems",
      ],
      { cwd: rootDir, encoding: "utf8" }
    );
  } catch (threeDotErr) {
    try {
      output = execFileSync(
        "git",
        [
          "diff",
          "--name-only",
          "--diff-filter=ACMR",
          baseRef,
          "HEAD",
          "--",
          "content/problems",
        ],
        { cwd: rootDir, encoding: "utf8" }
      );
    } catch (twoDotErr) {
      if (process.env.CI === "true") {
        throw new Error(
          `Failed to determine changed problem slugs against ${baseRef} (3-dot: ${threeDotErr?.message}; 2-dot: ${twoDotErr?.message})`
        );
      }
      console.warn(
        `[validate-problem-bank] Warning: could not diff against ${baseRef}; skipping --changed set.`
      );
      return new Set();
    }
  }
  const slugs = new Set();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/\\/g, "/");
    if (!line) continue;
    const bankMatch = /^content\/problems\/bank\/([^/]+)\.json$/.exec(line);
    if (bankMatch) {
      slugs.add(bankMatch[1]);
      continue;
    }
    const refMatch = /^content\/problems\/reference\/[^/]+\/([^/]+)\.(py|cpp|js)$/.exec(
      line
    );
    if (refMatch) {
      slugs.add(refMatch[1]);
    }
  }
  return slugs;
}

function validateBankIntegrity(problems) {
  const seenSlugs = new Set();
  const seenTitles = new Set();
  const warnings = [];
  const errors = [];
  let totalTests = 0;

  for (const p of problems) {
    if (seenSlugs.has(p.slug)) {
      errors.push(`Duplicate slug: ${p.slug}`);
    }
    seenSlugs.add(p.slug);

    const normTitle = p.title.trim().toLowerCase().replace(/\s+/g, " ");
    if (seenTitles.has(normTitle)) {
      errors.push(`Duplicate normalized title "${p.title}" (${p.slug})`);
    }
    seenTitles.add(normTitle);

    const sortedTests = [...p.tests].sort((a, b) => a.order - b.order);
    let combinedBytes = 0;
    for (const t of sortedTests) {
      combinedBytes += utf8ByteLength(t.input) + utf8ByteLength(t.expected);
    }
    totalTests += sortedTests.length;

    if (combinedBytes > PROBLEM_MAX_BANK_COMBINED_TEST_BYTES) {
      errors.push(
        `${p.slug}: combined test bytes ${combinedBytes} > hard cap ${PROBLEM_MAX_BANK_COMBINED_TEST_BYTES}`
      );
    } else if (combinedBytes > WARN_COMBINED_TEST_BYTES) {
      warnings.push(
        `${p.slug}: combined test bytes ${combinedBytes} exceeds soft target ${WARN_COMBINED_TEST_BYTES}`
      );
    }

    for (let i = 0; i < p.samples.length; i++) {
      const s = p.samples[i];
      const t = sortedTests[i];
      if (!t || t.isHidden || t.input !== s.input || t.expected !== s.expected) {
        errors.push(`${p.slug}: sample[${i}] does not match leading visible test[${i}]`);
      }
    }

    const visibleCount = sortedTests.filter((t) => !t.isHidden).length;
    if (visibleCount !== p.samples.length) {
      errors.push(
        `${p.slug}: visible test count ${visibleCount} !== samples.length ${p.samples.length}`
      );
    }

    for (const lang of LANGUAGES) {
      const refPath = path.join(refDir, lang.key, `${p.slug}${lang.ext}`);
      if (!fs.existsSync(refPath)) {
        errors.push(`${p.slug}: missing ${lang.key} reference file ${refPath}`);
      }
    }
  }

  const pairprep150 = problems.filter((p) => p.tracks?.includes("pairprep-150"));
  const blind75 = problems.filter((p) => p.tracks?.includes("blind-75"));
  if (pairprep150.length !== 150) {
    errors.push(`Expected exact pairprep-150 count 150, got ${pairprep150.length}`);
  }
  if (blind75.length !== 75) {
    errors.push(`Expected exact blind-75 count 75, got ${blind75.length}`);
  }
  const seenOrders = new Set();
  for (const p of pairprep150) {
    if (
      typeof p.roadmapOrder !== "number" ||
      !Number.isInteger(p.roadmapOrder) ||
      p.roadmapOrder < 1 ||
      p.roadmapOrder > 150
    ) {
      errors.push(`${p.slug}: invalid pairprep-150 roadmapOrder=${p.roadmapOrder}`);
    } else if (seenOrders.has(p.roadmapOrder)) {
      errors.push(`${p.slug}: duplicate pairprep-150 roadmapOrder=${p.roadmapOrder}`);
    } else {
      seenOrders.add(p.roadmapOrder);
    }
  }
  if (seenOrders.size !== 150) {
    errors.push(
      `Expected unique pairprep-150 roadmapOrder 1..150, got ${seenOrders.size}`
    );
  }

  // Static uniqueness / non-ambiguity invariants for single-answer problems (T22c)
  for (const p of problems) {
    if (p.slug === "pilot-two-sum" || p.slug === "two-sum-ii-input-array-is-sorted") {
      for (const t of p.tests) {
        const [nums, target] = JSON.parse(t.input);
        if (p.slug === "two-sum-ii-input-array-is-sorted") {
          for (let i = 1; i < nums.length; i++) {
            if (nums[i] < nums[i - 1]) {
              errors.push(`${p.slug} test[${t.order}]: nums not sorted non-decreasing`);
              break;
            }
          }
        } else {
          if (nums.some((x) => x < -1e9 || x > 1e9)) {
            errors.push(`${p.slug} test[${t.order}]: num out of [-1e9, 1e9]`);
          }
          if (target < -2e9 || target > 2e9) {
            errors.push(`${p.slug} test[${t.order}]: target out of [-2e9, 2e9]`);
          }
        }
        const seen = new Map();
        let pairs = 0;
        for (let i = 0; i < nums.length; i++) {
          const need = target - nums[i];
          if (seen.has(need)) pairs += seen.get(need);
          seen.set(nums[i], (seen.get(nums[i]) || 0) + 1);
        }
        if (pairs !== 1) {
          errors.push(`${p.slug} test[${t.order}]: expected 1 valid pair, got ${pairs}`);
        }
      }
    } else if (p.slug === "top-k-frequent-elements") {
      for (const t of p.tests) {
        const [nums, k] = JSON.parse(t.input);
        const freq = new Map();
        for (const x of nums) freq.set(x, (freq.get(x) || 0) + 1);
        const freqs = [...freq.values()].sort((a, b) => b - a);
        if (k > 0 && k < freqs.length && freqs[k - 1] === freqs[k]) {
          errors.push(
            `${p.slug} test[${t.order}]: frequency tie at k=${k} (${freqs[k - 1]})`
          );
        }
      }
    } else if (p.slug === "k-closest-points-to-origin") {
      for (const t of p.tests) {
        const [pts, k] = JSON.parse(t.input);
        const dists = pts.map(([x, y]) => x * x + y * y).sort((a, b) => a - b);
        if (k > 0 && k < dists.length && dists[k - 1] === dists[k]) {
          errors.push(
            `${p.slug} test[${t.order}]: distance tie at k=${k} (${dists[k - 1]})`
          );
        }
      }
    } else if (p.slug === "minimum-window-substring") {
      for (const t of p.tests) {
        const exp = JSON.parse(t.expected);
        if (typeof exp !== "string" || exp.length === 0) continue;
        const [s, sub] = JSON.parse(t.input);
        const need = new Map();
        for (const c of sub) need.set(c, (need.get(c) || 0) + 1);
        let missing = sub.length;
        let l = 0;
        let bestLen = Infinity;
        const have = new Map();
        const bests = new Set();
        for (let r = 0; r < s.length; r++) {
          const c = s[r];
          if (need.has(c)) {
            const v = (have.get(c) || 0) + 1;
            have.set(c, v);
            if (v <= need.get(c)) missing--;
          }
          while (missing === 0) {
            const len = r - l + 1;
            if (len < bestLen) {
              bestLen = len;
              bests.clear();
              bests.add(s.slice(l, r + 1));
            } else if (len === bestLen) {
              bests.add(s.slice(l, r + 1));
            }
            const lc = s[l++];
            if (need.has(lc)) {
              const v = have.get(lc) - 1;
              have.set(lc, v);
              if (v < need.get(lc)) missing++;
            }
          }
        }
        if (bests.size !== 1) {
          errors.push(
            `${p.slug} test[${t.order}]: expected 1 shortest window, got ${bests.size}`
          );
        }
      }
    } else if (p.slug === "construct-binary-tree-from-preorder-and-inorder") {
      for (const t of p.tests) {
        const [pre, ino] = JSON.parse(t.input);
        if (new Set(pre).size !== pre.length || new Set(ino).size !== ino.length) {
          errors.push(`${p.slug} test[${t.order}]: duplicate node values in input`);
        }
        if (
          [...pre].sort((a, b) => a - b).join(",") !==
          [...ino].sort((a, b) => a - b).join(",")
        ) {
          errors.push(`${p.slug} test[${t.order}]: preorder/inorder value mismatch`);
        }
      }
    } else if (p.slug === "gas-station") {
      for (const t of p.tests) {
        const [gas, cost] = JSON.parse(t.input);
        const exp = JSON.parse(t.expected);
        const n = gas.length;
        const valid = [];
        for (let start = 0; start < n; start++) {
          let tank = 0;
          let ok = true;
          for (let step = 0; step < n; step++) {
            const idx = (start + step) % n;
            tank += gas[idx] - cost[idx];
            if (tank < 0) {
              ok = false;
              break;
            }
          }
          if (ok) valid.push(start);
        }
        if (exp === -1) {
          if (valid.length !== 0) {
            errors.push(`${p.slug} test[${t.order}]: expected -1, got valid=${valid}`);
          }
        } else if (valid.length !== 1 || valid[0] !== exp) {
          errors.push(
            `${p.slug} test[${t.order}]: expected unique start ${exp}, got valid=${valid}`
          );
        }
      }
    } else if (p.slug === "hand-of-straights") {
      for (const t of p.tests) {
        const [hand, groupSize] = JSON.parse(t.input);
        if (groupSize < 1 || groupSize > hand.length) {
          errors.push(
            `${p.slug} test[${t.order}]: groupSize=${groupSize} out of [1, ${hand.length}]`
          );
        }
      }
    } else if (p.slug === "single-number") {
      for (const t of p.tests) {
        const [nums] = JSON.parse(t.input);
        if (nums.some((x) => x < -30000 || x > 30000)) {
          errors.push(`${p.slug} test[${t.order}]: num out of [-30000, 30000]`);
        }
      }
    } else if (
      p.slug === "contains-duplicate" ||
      p.slug === "longest-consecutive-sequence"
    ) {
      for (const t of p.tests) {
        const [nums] = JSON.parse(t.input);
        if (nums.some((x) => x < -1e9 || x > 1e9)) {
          errors.push(`${p.slug} test[${t.order}]: num out of [-1e9, 1e9]`);
        }
      }
    } else if (p.slug === "daily-temperatures") {
      for (const t of p.tests) {
        const [temps] = JSON.parse(t.input);
        if (temps.some((x) => x < 30 || x > 100)) {
          errors.push(`${p.slug} test[${t.order}]: temp out of [30, 100]`);
        }
      }
    } else if (p.slug === "merge-two-sorted-lists") {
      for (const t of p.tests) {
        const [l1, l2] = JSON.parse(t.input);
        if (l1.some((x) => x < -100 || x > 100) || l2.some((x) => x < -100 || x > 100)) {
          errors.push(`${p.slug} test[${t.order}]: Node.val out of [-100, 100]`);
        }
      }
    } else if (p.slug === "remove-nth-node-from-end-of-list") {
      for (const t of p.tests) {
        const [head] = JSON.parse(t.input);
        if (head.some((x) => x < 0 || x > 100)) {
          errors.push(`${p.slug} test[${t.order}]: Node.val out of [0, 100]`);
        }
      }
    }
  }

  return { errors, warnings, totalTests };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  const files = fs
    .readdirSync(bankDir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No problem bank JSON files found in ${bankDir}`);
  }

  const allProblems = files.map((file) => {
    const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
    return ProblemBankFileSchema.parse(raw);
  });

  if (opts.schemaOnly) {
    const { errors, warnings, totalTests } = validateBankIntegrity(allProblems);
    for (const w of warnings) console.warn(`WARN ${w}`);
    if (errors.length > 0) {
      for (const e of errors) console.error(`ERROR ${e}`);
      process.exit(1);
    }
    const pairprep150 = allProblems.filter((p) =>
      p.tracks?.includes("pairprep-150")
    ).length;
    const blind75 = allProblems.filter((p) => p.tracks?.includes("blind-75")).length;
    console.log(
      `[validate-problem-bank] --schema-only OK: ${allProblems.length} problems, ${totalTests} tests (pairprep-150=${pairprep150}, blind-75=${blind75}).`
    );
    return;
  }

  let selected = allProblems;
  if (opts.problemFilter) {
    selected = allProblems.filter((p) => p.slug === opts.problemFilter);
    if (selected.length === 0) {
      throw new Error(`No problem matched --problem=${opts.problemFilter}`);
    }
  } else if (opts.changed || opts.sample) {
    const slugSet = new Set();
    if (opts.changed) {
      for (const s of getChangedProblemSlugs(opts.baseRef)) slugSet.add(s);
    }
    if (opts.sample) {
      // Deduplicated automatically via Set when combined with --changed
      for (const s of DEFAULT_SAMPLE_SLUGS) slugSet.add(s);
    }
    selected = allProblems.filter((p) => slugSet.has(p.slug));
    if (selected.length === 0) {
      console.log("[validate-problem-bank] No changed or sampled problems to validate.");
      return;
    }
    console.log(
      `[validate-problem-bank] Selected ${selected.length} unique problem(s) (changed=${opts.changed}, sample=${opts.sample}).`
    );
  }

  if (opts.shard) {
    selected = selected.filter(
      (_, idx) => idx % opts.shard.total === opts.shard.index - 1
    );
    console.log(
      `[validate-problem-bank] Shard ${opts.shard.index}/${opts.shard.total}: ${selected.length} problem(s).`
    );
  }

  const selectedLangs = opts.langFilter
    ? LANGUAGES.filter((l) => l.key === opts.langFilter)
    : LANGUAGES;
  if (selectedLangs.length === 0) {
    throw new Error(`Unsupported --lang=${opts.langFilter}`);
  }

  const socketPath = process.env.DOCKER_SOCKET_PATH || DEFAULT_DOCKER_SOCKET_PATH;
  const docker = new HttpDockerClient(socketPath);
  const executor = new RunnerExecutor(docker);

  const startedAll = Date.now();
  let totalSolutions = 0;
  let passedSolutions = 0;
  let totalTestRuns = 0;
  const failures = [];

  for (const problem of selected) {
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
