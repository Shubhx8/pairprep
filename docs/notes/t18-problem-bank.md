# Task 18 — Problem Bank Schema, 8 Original Problems & CI Reference Validation

## What Changed & Why
- **`@pairprep/shared` (`packages/shared/src/problems/index.ts`):** Added strict `.strict()` Zod schemas (`ProblemDifficultySchema`, `ProblemSampleSchema`, `ProblemStarterCodeSchema`, `ProblemBankFileSchema`, `ProblemListQuerySchema`, `ProblemSummaryDtoSchema`, `ProblemDetailDtoSchema`), UTF-8 byte bounds (`<= 16 KiB` per test field), deterministic `normalizeJudgeOutput()`, and ReDoS-safe `escapeRegexLiteral()`.
- **Strict Collection Separation (`apps/server`):**
  - `problems` holds candidate-safe metadata, Markdown statement, constraints, visible samples, and starter code — **never** hidden tests or reference solutions.
  - `problem_tests` is a server-only collection with unique `{ problemId: 1, order: 1 }` and `{ problemId: 1, isHidden: 1, order: 1 }` indexes.
  - `problemTestRepo` separates `findVisibleSampleTests(problemId)` from `findAllTestsForJudge(problemId)`.
  - `apps/server/src/routes/problems.ts` does **not** import `ProblemTestModel` or `problemTestRepo`, enforces `requireUser` (`401` for anonymous/guests), sets `Cache-Control: private, max-age=30` for `bank` and `no-store` for `mine`/`all` or private docs, and returns `404` with zero slug reflection for inaccessible private problems.
- **8 Original MIT Problems & 24 Reference Solutions (`content/problems/`):**
  - 3 easy (`two-target-sum`, `valid-bracket-balance`, `run-length-compress`), 4 medium (`rotate-slice-right`, `longest-unique-window`, `merge-busy-intervals`, `subarray-sum-count`), 1 hard (`min-covering-segment`).
  - Stdin/stdout contract shared identically across Python 3, C++20, and JavaScript (Node 22 CommonJS); `2` visible samples + `5` hidden tests (`56` total). Originality and MIT license recorded in `THIRD_PARTY_NOTICES.md`.
- **Idempotent Seeding & CI Gate (`scripts/` + `.github/workflows/ci.yml`):**
  - `scripts/seed-problems.mjs` (`npm run problems:seed`, supports `--dry-run`) derives `testCount`/`hiddenTestCount` directly from `tests` and upserts cleanly with Mongoose 9 `returnDocument: "after"`.
  - `scripts/validate-problem-bank.mjs` (`npm run test:problem-bank`) runs all `24` reference solutions across all `56` tests inside `apps/runner`'s Docker sandbox and fails the CI `sandbox` job (blocking `deploy`) on any mismatch (`PB-3`).

## Trade-Offs
- In `T18`, `validate-problem-bank.mjs` reuses the existing single-run `RunnerExecutor.execute()` (C++ compiles per test). `T19` upgrades both production judging and this script to compile-once, fresh-container-per-test execution, cutting CI runtime substantially.
- CommonJS `require("node:fs")` is used for Node 22 reference solutions so `/work/main.js` executes cleanly with zero ESM module warnings.
- Seeding stays an explicit manual post-merge step (leaving `infra/deploy.sh` untouched).

## Interview Talking Points
- **Defense in depth against test leakage (`INT-5`):** Collection-level split (`problems` vs `problem_tests`), repo method split, omitted imports in read routes, and `.strict()` DTO allowlist parsing mean a bug in query projection cannot accidentally serialize hidden tests.
- **Safe search filtering:** Escaping regex metacharacters (`escapeRegexLiteral`) before MongoDB `$regex` prevents syntax crashes and ReDoS backtracking on untrusted `q` inputs.
- **Supply-chain & licensing hygiene:** Original stdin/stdout problems with MIT provenance recorded in `THIRD_PARTY_NOTICES.md`, zero new npm dependencies, and automated CI validation ensuring reference solutions never drift from test vectors.
