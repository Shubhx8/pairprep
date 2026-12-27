#!/usr/bin/env node
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { ProblemBankFileSchema } from "../packages/shared/dist/problems/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const defaultBankDir = path.join(rootDir, "content", "problems", "bank");

/**
 * Loads and validates all starter bank JSON files against ProblemBankFileSchema.
 */
export function loadBankProblemFiles(bankDir = defaultBankDir) {
  const files = fs
    .readdirSync(bankDir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No problem bank JSON files found in ${bankDir}`);
  }

  const seenSlugs = new Set();
  const problems = [];
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
    const parsed = ProblemBankFileSchema.parse(raw);
    if (seenSlugs.has(parsed.slug)) {
      throw new Error(`Duplicate problem slug "${parsed.slug}" in ${file}`);
    }
    seenSlugs.add(parsed.slug);
    problems.push(parsed);
  }
  return problems;
}

/**
 * Idempotently seeds validated bank problems and their ordered tests into the active
 * Mongoose connection with bounded concurrency. Never modifies rooms, custom problems,
 * or unrelated collections.
 */
export async function seedBankProblems(problems, repos, options = {}) {
  const { problemRepo, problemTestRepo } = repos;
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || 1));
  let seededProblems = 0;
  let seededTests = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < problems.length) {
      const idx = cursor++;
      const problem = problems[idx];
      const testCount = problem.tests.length;
      const hiddenTestCount = problem.tests.filter((t) => t.isHidden).length;

      const savedProblem = await problemRepo.upsertBankProblem({
        slug: problem.slug,
        title: problem.title,
        statementMd: problem.statementMd,
        constraintsMd: problem.constraintsMd,
        difficulty: problem.difficulty,
        topics: problem.topics,
        ...(problem.category !== undefined ? { category: problem.category } : {}),
        ...(problem.tracks !== undefined ? { tracks: problem.tracks } : {}),
        ...(problem.roadmapOrder !== undefined
          ? { roadmapOrder: problem.roadmapOrder }
          : {}),
        samples: problem.samples,
        starterCode: problem.starterCode,
        executionMode: problem.executionMode ?? "stdio",
        ...(problem.entrypoint !== undefined ? { entrypoint: problem.entrypoint } : {}),
        ...(problem.paramMeta !== undefined ? { paramMeta: problem.paramMeta } : {}),
        ...(problem.returnType !== undefined ? { returnType: problem.returnType } : {}),
        ...(problem.mutateParamIndex !== undefined
          ? { mutateParamIndex: problem.mutateParamIndex }
          : {}),
        compareMode: problem.compareMode ?? "exact",
        source: problem.source,
        license: problem.license,
        testCount,
        hiddenTestCount,
      });

      const written = await problemTestRepo.replaceTestsForProblem(
        String(savedProblem._id),
        problem.tests
      );
      seededProblems++;
      seededTests += written;
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, problems.length) }, () =>
    worker()
  );
  await Promise.all(workers);

  return { seededProblems, seededTests };
}

function parseCliArgs(argv) {
  let dryRun = false;
  let concurrency = 4;
  let only = null;
  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--concurrency=")) {
      const val = Number.parseInt(arg.slice("--concurrency=".length), 10);
      if (Number.isFinite(val) && val >= 1 && val <= 16) {
        concurrency = val;
      }
    } else if (arg.startsWith("--only=")) {
      only = new Set(
        arg
          .slice("--only=".length)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }
  }
  return { dryRun, concurrency, only };
}

async function main() {
  const { dryRun, concurrency, only } = parseCliArgs(process.argv.slice(2));
  const allProblems = loadBankProblemFiles();
  const problems = only ? allProblems.filter((p) => only.has(p.slug)) : allProblems;

  if (problems.length === 0) {
    console.error("[seed-problems] No problems matched --only filter.");
    process.exit(1);
  }

  const totalTests = problems.reduce((acc, p) => acc + p.tests.length, 0);
  const totalHidden = problems.reduce(
    (acc, p) => acc + p.tests.filter((t) => t.isHidden).length,
    0
  );

  if (dryRun) {
    console.log(
      `[seed-problems] dry-run OK: ${problems.length} valid problems, ${totalTests} tests (${totalHidden} hidden).`
    );
    for (const p of problems) {
      const hidden = p.tests.filter((t) => t.isHidden).length;
      const trackNote = p.tracks?.length ? ` tracks=[${p.tracks.join(",")}]` : "";
      console.log(
        `  - ${p.slug} [${p.difficulty}] (${p.topics.join(", ")}) tests=${p.tests.length} (hidden=${hidden})${trackNote}`
      );
    }
    return;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("[seed-problems] MONGODB_URI is required unless --dry-run is passed.");
    process.exit(1);
  }

  const [{ problemRepo }, { problemTestRepo }] = await Promise.all([
    import("../apps/server/dist/repos/problemRepo.js"),
    import("../apps/server/dist/repos/problemTestRepo.js"),
  ]);

  const startedAt = Date.now();
  await mongoose.connect(uri);
  try {
    const { seededProblems, seededTests } = await seedBankProblems(
      problems,
      { problemRepo, problemTestRepo },
      { concurrency }
    );
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `[seed-problems] seeded ${seededProblems} problems and ${seededTests} tests cleanly (concurrency=${concurrency}, ${elapsedSec}s).`
    );
  } finally {
    await mongoose.disconnect();
  }
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  void main().catch((err) => {
    console.error("[seed-problems] fatal error:", err);
    process.exit(1);
  });
}
