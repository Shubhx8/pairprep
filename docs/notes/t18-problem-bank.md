# Architecture Note: Problem Bank Schema, 8 Original Problems & CI Reference Validation (T18)

- **Branch / PR / Commit:** `task/T18-problem-bank` → PR #26 → merged to `main` as `cbbc661` (`cbbc661f62d766d2b95baf84f90cb0a0db415de0`)
- **PRD Requirements Covered:** `PB-1` (P0), `PB-2` (P1), `PB-3` (P0), plus `INT-5` hidden-test storage boundary (`docs/PRD.md` §7.2, §12, §13.1)
- **CI Run (main):** [`51518925141`](https://github.com/Shubhx8/pairprep/actions/runs/51518925141) — all 5 jobs passed on the first attempt
- **Dependencies Added:** **`0`** (`npm audit --omit=dev` and `npm audit`: `0` vulnerabilities)
- **Frontend Bundle Impact:** **`0` bytes** (`App Entry JS: 351.63 KiB`, `Landing Total Initial JS: 563.58 KiB` — exact `ec1a76f` baseline preserved via `@pairprep/shared/problems` subpath export)

---

## 1. Overview & Purpose

Task 18 lays the data, API, content, and CI foundation for PairPrep Phase 2's **Interview Mode** and **Hidden-Test Judging**. Before users can pick a problem, run `Submit`, or grade hidden tests (`T19`–`T21`), the platform needs:

1. A **strictly isolated storage boundary** between candidate-safe problem descriptions (`problems`) and secret judge test cases (`problem_tests`).
2. **8 completely original, MIT-licensed** array and string problems with identical `stdin`/`stdout` contracts across Python 3, C++20, and JavaScript (Node 22).
3. A **read-only, filterable, ReDoS-safe REST API** (`GET /api/v1/problems` and `GET /api/v1/problems/:idOrSlug`) gated to signed-in users (`requireUser`).
4. An **idempotent seeding script** (`scripts/seed-problems.mjs`) and a **fail-closed CI validation gate** (`npm run test:problem-bank`) that executes all `24` reference solutions across all `56` tests inside the real Docker sandbox so a broken problem blocks deployment (`PB-3`).
5. A **runner cleanup hardening fix** discovered during T18 validation (`forceRemoveWithRetry` in `apps/runner/src/executor.ts`).

```text
content/problems/bank/*.json (8 files, MIT)
        │
        ├──▶ scripts/seed-problems.mjs (idempotent, --dry-run)
        │       ├──▶ MongoDB: problems        (candidate-safe statement, samples, starterCode)
        │       └──▶ MongoDB: problem_tests   (SERVER-ONLY, isHidden indexed, bulkWrite)
        │
        └──▶ scripts/validate-problem-bank.mjs (CI sandbox job, blocks deploy)
                ▲
content/problems/reference/{python,cpp,javascript}/* (24 files, NOT in DB / NOT in web)
                │
                └──▶ apps/runner RunnerExecutor (168 disposable Docker sandbox runs)

GET /api/v1/problems & /:idOrSlug
        └──▶ problemRepo ──▶ problems collection ONLY (never imports problemTestRepo)
```

---

## 2. Core Subsystems

### A. Zero-Bloat Subpath Export (`packages/shared/src/problems/index.ts`)

- Exported via **`@pairprep/shared/problems`** in `packages/shared/package.json` (`"./problems": { "types": "./dist/problems/index.d.ts", "import": "./dist/problems/index.js" }`) rather than the root barrel `packages/shared/src/index.ts`.
- **Why this mattered:** Initially re-exporting from `packages/shared/src/index.ts` pushed `App Entry JS` from `351.63 KiB` to `355.14 KiB` (`+3.51 KiB`) and `Landing Total Initial JS` from `563.58 KiB` to `567.08 KiB` because Vite bundled server/CLI Zod schemas into the entry chunk. Moving them to `@pairprep/shared/problems` restored the exact `ec1a76f` bundle sizes (`0` bytes added to the browser entry).
- **Strict Zod Schemas (`.strict()` on every object):**
  - `ProblemDifficultySchema` (`"easy" | "medium" | "hard"`)
  - `ProblemVisibilitySchema` (`"bank" | "private"`)
  - `ProblemVisibilityFilterSchema` (`"bank" | "mine" | "all"`)
  - `ProblemSlugSchema` (`/^[a-z0-9-]+$/`, `2..80` chars) & `ProblemTopicSchema` (`/^[a-z0-9-]+$/`, `1..32` chars)
  - `ProblemSampleSchema`, `ProblemStarterCodeSchema`, `ProblemTestCaseInputSchema` (UTF-8 byte-bounded: `statementMd <= 16 KiB`, `constraintsMd <= 4 KiB`, `sample <= 4 KiB`, `starterCode <= 8 KiB`, `test input/expected <= 16 KiB`)
  - `ProblemBankFileSchema` — enforces `>= 2` samples, `>= 6` tests, `>= 3` hidden tests, unique `order`, **and** a `.superRefine` check proving `samples[i]` matches the leading visible (`isHidden: false`) test cases byte-for-byte.
  - `ProblemListQuerySchema` — strict query params (`difficulty`, `topic`, `q` max `60` chars, `visibility` default `"bank"`, 24-hex ObjectId `cursor`, coerced `limit` `1..50` default `20`).
  - `ProblemSummaryDtoSchema` & `ProblemDetailDtoSchema` — strict allowlist DTOs that strip `ownerId`, `tests`, `hiddenTests`, and `referenceSolutions`.
- **Shared Pure Helpers:**
  - `normalizeJudgeOutput(raw)` — converts `\r\n`/`\r` → `\n`, trims trailing spaces/tabs per line, removes trailing blank lines, and **preserves** case, leading indentation, and internal whitespace. Shared by `T18` validation and `T19` judging so both agree byte-for-byte.
  - `escapeRegexLiteral(input)` — escapes `[.*+?^${}()|[\]\\]` so user `q` searches can never crash Mongo `$regex` or trigger ReDoS backtracking.
  - `toProblemSummaryDto(doc)` / `toProblemDetailDto(doc)` — parse through strict Zod allowlists before returning anything over HTTP.

### B. Strict Collection & Repository Separation (`apps/server`)

- **`problems` collection (`apps/server/src/models/problems.ts`):**
  - Stores `slug` (unique), `title`, `statementMd`, `constraintsMd`, `difficulty`, `topics`, `samples`, `starterCode`, `source`, `license`, `ownerId` (`null` for bank), `visibility` (`"bank" | "private"`), `testCount`, `hiddenTestCount`, `timestamps`.
  - Indexes: `{ slug: 1 }` (unique), `{ visibility: 1, difficulty: 1, _id: 1 }`, `{ topics: 1 }`, `{ ownerId: 1, createdAt: -1 }`.
  - Hidden test inputs, hidden expected outputs, and reference solutions are **never** stored here.
- **`problem_tests` collection (`apps/server/src/models/problem_tests.ts`) — SERVER-ONLY:**
  - Stores `problemId`, `input`, `expected`, `isHidden`, `timeLimitMs` (`250..5000`, default `2000`), `order`.
  - Indexes: `{ problemId: 1, order: 1 }` (unique), `{ problemId: 1, isHidden: 1, order: 1 }`.
- **`problemRepo` (`apps/server/src/repos/problemRepo.ts`):**
  - `listProblems(query, callerUserId)` enforces visibility scoping (`bank`, `mine`, or `all`), optional `difficulty`/`topic`/ReDoS-safe `q` filters, cursor pagination (`limit + 1` fetch for `nextCursor`), and `.select("-ownerId")`.
  - `findReadableByIdOrSlug(idOrSlug, callerUserId)` accepts a 24-hex ObjectId or slug and returns `null` for missing docs **and** private problems owned by someone else (zero existence leak).
  - `upsertBankProblem(input)` uses Mongoose 9 `{ upsert: true, returnDocument: "after", setDefaultsOnInsert: true }` (`0` deprecation warnings).
- **`problemTestRepo` (`apps/server/src/repos/problemTestRepo.ts`):**
  - `findVisibleSampleTests(problemId)` — strictly filters `{ problemId, isHidden: false }`, `.sort({ order: 1 }).lean()`.
  - `findAllTestsForJudge(problemId)` — server/judge/tooling only, `.sort({ order: 1 }).lean()`.
  - `replaceTestsForProblem(problemId, tests)` — executes a **single ordered `bulkWrite`**: upserts all valid tests first (so valid tests remain intact if interrupted), then deletes stale `order` values (`{ $nin: validOrders }`).
  - `deleteByProblemId(problemId)` — cascade helper prepared for custom problem deletion (`T21`).

### C. Read-Only Problem Bank API (`apps/server/src/routes/problems.ts`)

- Mounted at `/api/v1/problems` in `apps/server/src/index.ts` (behind session, Passport, `identify`, and CSRF middleware).
- **Security invariant:** `routes/problems.ts` **intentionally does not import** `ProblemTestModel` or `problemTestRepo`.
- **Auth:** `problemsRouter.use(requireUser)` — rejects anonymous callers **and** verified guest cookies with `401 UNAUTHORIZED`.
- **`GET /api/v1/problems`:**
  - Strict `ProblemListQuerySchema.safeParse(req.query)` returning `400 VALIDATION_ERROR` with **field paths** (`path: message`) on invalid or unknown keys (e.g., `?includeHidden=true`).
  - Cache headers set **after** database query and `ProblemListResponseSchema.parse(...)` succeed so errors never inherit `max-age=30`:
    - `visibility === "bank"` → `Cache-Control: private, max-age=30`
    - `visibility === "mine"` or `"all"` → `Cache-Control: no-store, no-cache, must-revalidate, private` + `Pragma: no-cache`
- **`GET /api/v1/problems/:idOrSlug`:**
  - Validates strictly against `/^[a-fA-F0-9]{24}$/` **or** `/^[a-z0-9-]+$/` (max `80` chars; rejects mixed-case non-ObjectId strings like `Foo-Bar`).
  - Missing or inaccessible private problems return `404 PROBLEM_NOT_FOUND` with generic `"Problem not found"` (zero slug reflection).
  - Builds `const dto = toProblemDetailDto(problem)` **before** setting `Cache-Control: private, max-age=30` (bank) or `no-store` (private).

### D. 8 Original MIT Problems & 24 Reference Solutions (`content/problems/`)

- Every problem uses a clean **`stdin`/`stdout` text contract** so Python 3, C++20 (`g++ -std=c++20 -O2`), and CommonJS Node 22 (`const fs = require("node:fs")`) share identical test vectors without brittle AST or class wrappers.
- Each problem has **`2` visible samples + `5` hidden tests = `7` tests (`56` total, `40` hidden)**. All `order: 6` hidden tests are real algorithmic stress cases strictly `<= 16,384` UTF-8 bytes.
- Starter code contains zero `TODO` comments and uses standard `Number` in JS for `two-target-sum` (`2e9 << Number.MAX_SAFE_INTEGER`).
- Originality and MIT License recorded in `THIRD_PARTY_NOTICES.md` (zero scraped LeetCode/commercial statements).

| Slug                    | Title                       | Difficulty | Topics                      |                                       `order: 6` Stress Input | `order: 6` Output |
| :---------------------- | :-------------------------- | :--------: | :-------------------------- | ------------------------------------------------------------: | ----------------: |
| `two-target-sum`        | Warehouse Parcel Pairing    |   `easy`   | `arrays`, `hash-map`        |              `16,010 B` (`n = 2,000`, pair at `[1998, 1999]`) |            `10 B` |
| `valid-bracket-balance` | Config Delimiter Checker    |   `easy`   | `strings`, `stack`          |              `7,201 B` (depth `3,000` nested + ignored chars) |             `9 B` |
| `run-length-compress`   | Telemetry Signal Encoder    |   `easy`   | `strings`, `two-pointers`   |                           `9,961 B` (mixed runs + case flips) |         `2,766 B` |
| `rotate-slice-right`    | Ring Buffer Shift           |  `medium`  | `arrays`, `math`            | `8,917 B` (`n = 2,000`, slice `[250, 1749]`, `k = 999999937`) |         `8,893 B` |
| `longest-unique-window` | Distinct Log Token Span     |  `medium`  | `strings`, `sliding-window` |            `9,099 B` (`94`-char unique tail at index `9,000`) |             `8 B` |
| `merge-busy-intervals`  | Studio Booking Consolidator |  `medium`  | `arrays`, `sorting`         |        `10,889 B` (`m = 1,000` unsorted overlapping/touching) |         `2,181 B` |
| `subarray-sum-count`    | Ledger Delta Counter        |  `medium`  | `arrays`, `prefix-sum`      |             `4,864 B` (`n = 2,000` signed, `774,918` matches) |             `7 B` |
| `min-covering-segment`  | Required Signal Window      |   `hard`   | `strings`, `sliding-window` |        `9,585 B` (decoys + shortest match near index `9,500`) |            `11 B` |

- **Edge cases explicitly covered in hidden tests:** empty string (`""` and `"\n"`) across Python/C++20/JS for `valid-bracket-balance` and `longest-unique-window`, `long long` 64-bit count in C++ for `subarray-sum-count`, `m = 0` and touching intervals for `merge-busy-intervals`, duplicates & negatives for `two-target-sum`, tie-breaking rules, and case sensitivity.
- **Scoped ESLint rule (`eslint.config.mjs`):** Adds a narrow override strictly for `content/problems/reference/javascript/*.js` (`sourceType: "commonjs"`, Node globals, `@typescript-eslint/no-require-imports: off`) without loosening rules anywhere in `apps/*` or `packages/*`.

### E. Idempotent Seeding & CI Deployment Gate (`scripts/` + `.github/workflows/ci.yml`)

- **`scripts/seed-problems.mjs` (`npm run problems:seed`):**
  - Supports `--dry-run` (validates all 8 JSONs without connecting to MongoDB).
  - Dynamically imports compiled `apps/server/dist/repos/*` only when actually seeding so CI doesn't require server dist for dry-run checks.
  - Derives `testCount` and `hiddenTestCount` deterministically from `problem.tests`, upserts by `slug`, and calls `replaceTestsForProblem()` (`bulkWrite`).
  - **Double-seed verified:** running twice against local MongoDB yields exact `problems=8`, `problem_tests=56`, `0` duplicates.
  - **Live Atlas note:** `apps/server/Dockerfile` intentionally excludes `scripts/` and `content/problems/bank/` to keep the production image lean, so the one-time Atlas seed is run manually from the developer laptop with `MONGODB_URI`.
- **`scripts/validate-problem-bank.mjs` (`npm run test:problem-bank`):**
  - Validates all 8 JSONs with `ProblemBankFileSchema`, runs all `24` reference solutions against all `56` tests (`168` isolated Docker sandbox runs), supports `--problem=<slug>` and `--lang=<lang>`, exports `verifyReferenceOutput()`, and exits non-zero on ANY non-`Completed` verdict or normalized output mismatch.
- **`.github/workflows/ci.yml` (`sandbox` job):**
  - Added `timeout-minutes: 20` on `sandbox:`.
  - Runs `npm run test:problem-bank` **after** `build:shared`, `apps/runner build`, `apps/server build`, `sandbox:prepull`, `test:sandbox`, `test:runner:integration`, and `test:runner-resilience`, and **before** `Verify zero leftover sandbox containers`.
  - Because `deploy` has `needs: [verify, e2e, sandbox, secret-scan]`, any failing bank problem or reference solution **blocks deployment** (`PB-3`).

### F. Runner Container Cleanup Hardening (`apps/runner/src/executor.ts`)

- **Real bug discovered during T18 validation:** When `validate-problem-bank.mjs` ran concurrently with `eslint` + `tsc` on Windows Docker Desktop, `/containers/<id>/start` timed out after `10s`. The old `finally` block attempted `removeContainer` **once**, swallowed any error via `.catch(() => {})`, and unconditionally ran `this.activeContainerIds.delete(containerId)` — leaving a stray container (`ae1b6cd811c3`).
- **Fix:** Added `forceRemoveWithRetry(containerId)` with 3 bounded attempts (`[0, 200, 600] ms` backoff) that logs clearly on final failure. We **still** call `this.activeContainerIds.delete(containerId)` after the retries finish because `SandboxJanitor` (`apps/runner/src/janitor.ts:25`) skips any ID still in `activeContainerIds` — deleting after retries ensures the daemon janitor can sweep any container that survived a prolonged Docker stall.
- **Regression test:** Added deterministic unit test in `apps/runner/src/__tests__/runner.unit.test.ts` verifying `startContainer` timeout + transient first `removeContainer` failure retries cleanly, removes the container on attempt 2, and leaves `activeContainerIds.size === 0`.

---

## 3. Code Review Findings Caught & Fixed Before Merge

1. **Bundle regression fixed (`+3.51 KiB` → `0` B):** Moved problem schemas from `packages/shared/src/index.ts` to `@pairprep/shared/problems` subpath export (`App Entry JS` restored to `351.63 KiB`).
2. **Toy `order: 6` tests upgraded to real stress cases:** Replaced small `order: 6` tests with `4.8–16.0 KiB` deterministic stress cases across all 8 problems.
3. **2 hand-computed test expectations caught by the validator itself:** `longest-unique-window` #4 (`"6 0"` → `"7 2"`) and `subarray-sum-count` #5 (`"3"` → `"4"`) failed identically across all 3 languages (`BANK_EXIT=1`), proving the fail-closed check works.
4. **Mongoose 9 compatibility:** Replaced `FilterQuery` import with `Record<string, unknown>` in `problemRepo.ts` and used `returnDocument: "after"` everywhere (`0` deprecation warnings).
5. **Route hardening (`routes/problems.ts`):** Moved cache headers _after_ DB query & Zod DTO parse (never leaking `max-age=30` onto error responses), added field paths to `400 VALIDATION_ERROR`, and tightened `:idOrSlug` regex to exact ObjectId OR lowercase slug.
6. **Repository efficiency (`problemTestRepo.ts`):** Replaced `deleteMany` + `N` sequential `findOneAndUpdate` calls with a single ordered `bulkWrite` (upserts first, delete stale orders last) and added `.lean()` to read methods.
7. **Dead code removed & CI timeout added:** Removed unreachable `finally` sweep over `activeContainerIds` from `validate-problem-bank.mjs` and added `timeout-minutes: 20` to CI `sandbox`.

---

## 4. Verification Results

- **Local post-final-edit:**
  - `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build` — all exit `0`.
  - `npm run perf:budget` — `App Entry JS: 351.63 KiB` (`gzip 108.71 KiB`), `Landing Total Initial JS: 563.58 KiB` (`gzip 178.58 KiB`), `Lazy Isolation Check: PASS`.
  - `npm run test` — **`118/118` files, `1,158/1,158` tests passed** (`0` Mongoose deprecation warnings).
  - `npm audit --omit=dev` & `npm audit` — **`0` vulnerabilities**.
  - Idempotent double-seed (local MongoDB) — `problems=8`, `problem_tests=56`, `0` duplicates.
  - Negative mismatch check (`verifyReferenceOutput`) — returns `{ ok: false }` on wrong output and non-`Completed` verdicts.
  - Solo `npm run test:problem-bank` (Windows Docker Desktop) — **`24/24` solutions, `168` runs in `353.4s`, `0` leftover containers**.
- **GitHub Actions CI (Linux, PR #26 job `159210820286`):**
  - All `10/10` sandbox escape attacks passed.
  - `runner-resilience` `4/4` passed.
  - **`Problem bank validation summary: 24/24 solutions passed across 168 sandbox runs in 103.8s.`** (`1m44s` — well under `timeout-minutes: 20`).
  - `Verified zero leftover pairprep=sandbox containers.`
  - `0` annotations across all jobs.
- **Main Deploy & Live Verification (`cbbc661`, run [`51518925141`](https://github.com/Shubhx8/pairprep/actions/runs/51518925141)):**
  - `Secret Scan (gitleaks)`: `5s` | `Sandbox Escape & Abuse Suite`: `3m0s` | `Lint, Typecheck, Test & Build`: `3m48s` | `End-to-End Tests (Playwright)`: `5m9s` | `Build Container & Deploy to Azure VM`: `1m57s` — all passed first try.
  - `GET /healthz`: `HTTP/1.1 200 OK` (`"db":"ok"`, `"sandbox":"ok"`, `queue: { active: 0, waiting: 0 }`).
  - `HEAD /api/v1/problems`: `HTTP/1.1 401 Unauthorized` (live & gated by `requireUser`).
- **Known follow-up for `T19`:** Attack 2 (memory bomb) hit the pre-existing PID-1 `timeout` / cgroup v2 OOM verdict race once on PR #26's first attempt (`'Runtime Error'` vs `'Memory Limit'`) and passed on rerun 1/1 and on `main` first try. `T19` eliminates this root cause permanently and upgrades both judging and `validate-problem-bank.mjs` to compile-once per-test execution.

---

## 5. Trade-Offs

- **Single-run executor vs compile-once in `T18`:** `validate-problem-bank.mjs` currently reuses `RunnerExecutor.execute()`, compiling C++20 `7` times per problem (`56` compiles total, `~103.8s` on Linux CI). Acceptable for `T18`; `T19` upgrades both production judging and bank validation to compile-once, fresh-container-per-test execution.
- **Manual Atlas seed vs `deploy.sh` automation:** Keeping `scripts/` and `content/problems/bank/` out of `apps/server/Dockerfile` keeps the production container image lean on the `1 GiB` VM and prevents accidental DB writes during unrelated deploys.
- **CommonJS for JS reference solutions:** Avoids ESM loader overhead/warnings because `/work/main.js` executes directly via `node /work/main.js < /work/stdin.txt` with no `package.json` in `/work`.

---

## 6. Interview Explanation (60-Second Pitch)

> "In Phase 2 of PairPrep, I designed the problem bank and its hidden-test security boundary. Instead of putting hidden test cases as a filtered field on the `problems` document—where a single missing projection could leak answers to a candidate—I separated candidate-safe metadata (`problems`) from a server-only `problem_tests` collection with distinct repository methods (`findVisibleSampleTests` vs `findAllTestsForJudge`), omitted `problemTestRepo` entirely from the read API router, and parsed every response through strict Zod `.strict()` allowlist DTOs.
>
> I authored 8 original MIT-licensed array and string problems with a unified `stdin`/`stdout` contract and 24 reference solutions across Python 3, C++20, and Node 22, including real `<= 16 KiB` stress tests. Every PR runs all 168 sandbox executions inside our real Docker runner and blocks deployment if even one test fails. During code review, I also moved the problem schemas to a `@pairprep/shared/problems` subpath export to eliminate a `+3.5 KiB` frontend bundle regression, refactored test replacement into a single ordered MongoDB `bulkWrite`, and hardened runner cleanup with bounded retry backoff after spotting a transient Docker `/start` timeout leak."

---

## 7. Interview Questions & Strong Answers

### Q1. Why separate `problems` and `problem_tests` into two MongoDB collections instead of using `.select("-tests")` on one collection?

**Answer:** Defense in depth. With a single collection, any developer adding a new query, aggregation, or Mongoose `.populate()` who forgets `.select("-tests")` accidentally leaks hidden test inputs and expected outputs (`INT-5`). Splitting into two collections adds three independent barriers: (1) `problems` literally cannot contain hidden tests, (2) `problemTestRepo` separates `findVisibleSampleTests()` from `findAllTestsForJudge()`, and (3) `routes/problems.ts` doesn't even import `problem_tests` — plus Zod `.strict()` DTO allowlists strip unexpected keys before serialization.

### Q2. Why did adding schemas to `packages/shared/src/index.ts` inflate the frontend entry bundle, and how did you fix it?

**Answer:** Even when `apps/web` didn't import the new problem schemas directly, importing _anything_ from the root barrel pulled the module graph into Rollup's static closure for the entry chunk (`+3.51 KiB`, pushing `App Entry JS` from `351.63 KiB` to `355.14 KiB`). Moving them into an explicit Node package `exports` subpath (`@pairprep/shared/problems`) isolated server/CLI Zod validation from the browser bundle and restored the exact `ec1a76f` baseline (`351.63 KiB`), verified automatically by `npm run perf:budget`.

### Q3. How do you prevent ReDoS and regex injection on `GET /api/v1/problems?q=...`?

**Answer:** Before building a MongoDB `$regex` filter from user input `q`, we (a) trim and cap `q` at `60` characters in `ProblemListQuerySchema`, and (b) escape every regex metacharacter (`[.*+?^${}()|[\]\\]`) via `escapeRegexLiteral()`. A hostile payload like `(a+)+$[.*` is matched as a literal substring instead of compiling a backtracking pattern, returning `200 []` safely and instantly.

### Q4. Why did `replaceTestsForProblem()` switch from `deleteMany` + loop to an ordered `bulkWrite`?

**Answer:** Doing `deleteMany` first and `N` sequential `findOneAndUpdate` calls creates a window where a mid-seed failure leaves a problem with zero tests and makes `N+1` database round trips. An ordered `bulkWrite` that **upserts all current tests first** and executes `deleteMany({ order: { $nin: validOrders } })` **last** cuts round trips to one and ensures valid tests stay intact if interrupted.

### Q5. Why delete `containerId` from `activeContainerIds` even if all 3 `forceRemoveWithRetry` attempts fail?

**Answer:** Because `SandboxJanitor` checks `if (activeContainerIds.has(container.Id)) continue;` so it doesn't kill a container that is actively executing user code. If `executor.ts` left a failed ID inside `activeContainerIds`, the janitor would skip that leaked container forever. After 3 bounded retries (`0/200/600 ms`) with an explicit error log, releasing the ID lets the janitor reclaim it on its next sweep once Docker recovers.

### Q6. How do you handle `Cache-Control` safely on a mixed public/private endpoint?

**Answer:** Only after the database query succeeds and the DTO parses cleanly (`const dto = toProblemDetailDto(problem)`), we set `private, max-age=30` for `bank` problems and `no-store, no-cache, must-revalidate, private` (+ `Pragma: no-cache`) for `mine`/`all` queries, private problems, and all `400`/`404` responses. That avoids ever caching user-private data or error payloads in browser caches.

### Q7. Why use a `stdin`/`stdout` contract instead of LeetCode-style `class Solution { ... }` harnesses?

**Answer:** A `stdin`/`stdout` contract uses the exact same execution pipeline we already hardened in Phase 1 (`EX-1`–`EX-6`), shares byte-identical test vectors across Python, C++20, and JavaScript without writing/maintaining fragile AST/serialization wrappers per language, and keeps judge comparison strictly in trusted Node (`normalizeJudgeOutput`) with zero expected outputs ever entering the sandbox container.

### Q8. How did you verify that `normalizeJudgeOutput` won't hide real bugs?

**Answer:** It normalizes only line endings (`\r\n`/`\r` → `\n`), trailing spaces/tabs per line, and trailing blank lines — never lowercasing, collapsing internal spaces, or stripping leading indentation. So `"world"` never matches `"World"`, `"0  1"` never matches `"0 1"`, and wrong answers fail deterministically across all 3 languages (as proved when it caught two hand-computed expected values during T18 validation).
