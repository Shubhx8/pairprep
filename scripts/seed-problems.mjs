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
 * Mongoose connection. Derives testCount and hiddenTestCount deterministically from `tests`.
 * Never modifies rooms, custom problems, or unrelated collections.
 */
export async function seedBankProblems(problems, repos) {
  const { problemRepo, problemTestRepo } = repos;
  let seededProblems = 0;
  let seededTests = 0;

  for (const problem of problems) {
    const testCount = problem.tests.length;
    const hiddenTestCount = problem.tests.filter((t) => t.isHidden).length;

    const savedProblem = await problemRepo.upsertBankProblem({
      slug: problem.slug,
      title: problem.title,
      statementMd: problem.statementMd,
      constraintsMd: problem.constraintsMd,
      difficulty: problem.difficulty,
      topics: problem.topics,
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

  return { seededProblems, seededTests };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const problems = loadBankProblemFiles();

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
      console.log(
        `  - ${p.slug} [${p.difficulty}] (${p.topics.join(", ")}) tests=${p.tests.length} (hidden=${hidden})`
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

  await mongoose.connect(uri);
  try {
    const { seededProblems, seededTests } = await seedBankProblems(problems, {
      problemRepo,
      problemTestRepo,
    });
    console.log(
      `[seed-problems] seeded ${seededProblems} problems and ${seededTests} tests cleanly.`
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
