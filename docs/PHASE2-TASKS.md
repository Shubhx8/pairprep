# PairPrep: Phase 2 (Differentiators) Task Guide

How to build Phase 2 end to end, one atomic pull request at a time, starting from clean `main` at **`ec1a76f`** (`v0.1.0` + PR #24 pre-Phase-2 hygiene merged and deployed).

- **Source of truth for WHAT to build:** `docs/PRD.md` (§7.1–§7.6, **34 Phase 2 requirements**; §6.8 **`UIX-9`** deferred from Phase 1; plus Phase 2-tagged items in §6.2 `ROOM-6` and §13.1 `DELETE /api/v1/me`).
- **This file tells you HOW to build it:** exact `ec1a76f` file seams, schemas, API/Socket.IO/Yjs contracts, UI/UX layout placement, security invariants, automated `CHECK` commands, failure playbooks, and release exit criteria.
- **Scope & numbering:** Continues cleanly from Phase 1 (`T00`–`T17`) across **10 tasks (`T18`–`T27`)**, culminating in release tag **`v0.2.0`** and the Phase 2 gate (*"An interviewer can run a complete mock interview end to end"* — `docs/PRD.md` §4).
- **Zero regressions policy:** Every Phase 1 `practice` room flow, security header (`A+` / strict CSP), bundle budget (`npm run perf:budget`), WCAG 2.1 AA floor (`0` axe violations), `360 px` mobile layout, and `gitleaks` check remains mandatory on every PR.

Labels used in every task (matching `docs/PHASE1-TASKS.md`):

- **YOU DO**: steps only the human owner can execute (decisions, live checks, manual interview walkthrough, reviewing security-sensitive files).
- **AGENT PROMPT**: exact prompt to paste into the coding agent (always prepend the Standard Wrapper from §0.3).
- **REVIEW THE PLAN**: specific architectural and security invariants to verify before approving the implementation plan.
- **CHECK**: exact automated commands and manual verification steps with concrete pass thresholds.
- **IF IT FAILS**: task-specific diagnosis and remediation playbooks.
- **DONE WHEN / COMMIT / SEND ME**: objective exit criteria and PR handoff checklist.

---

## 0. Ground rules for Phase 2

### 0.1 Git workflow & PR discipline

1. Always branch from clean, up-to-date `main` (`ec1a76f` or later): `git checkout main && git pull && git checkout -b task/T18-problem-bank`.
2. Keep one task = one atomic PR (`T18`..`T27`). Never mix unrelated Phase 1 cleanups or Phase 3 work into a feature PR.
3. Never touch, stage, or commit the pre-existing untracked `docs/notes/*.md` files; always stage explicit paths (`git add <file1> <file2> ...`).
4. Before pushing, pass all local quality gates listed in §0.2. On GitHub, all **4 PR CI jobs** must be green (`Secret Scan (gitleaks)`, `Lint, Typecheck, Test & Build`, `End-to-End Tests (Playwright)`, `Sandbox Escape & Abuse Suite`).
5. Squash & merge into `main`, delete the remote and local branch, and watch `Build Container & Deploy to Azure VM` + verify `/healthz` HTTP `200` (`"db":"ok"`, `"sandbox":"ok"`) before starting the next task.

### 0.2 Standard verification commands (verified on `ec1a76f`)

| Command | Meaning | Must pass before merge |
| :--- | :--- | :--- |
| `npm run format:check` | Prettier check across repo | yes |
| `npm run lint` | ESLint across all workspaces | yes |
| `npm run typecheck` | Build `@pairprep/shared` + strict `tsc --noEmit` across all workspaces | yes |
| `npm run test` | Vitest unit & integration suites (MongoDB `127.0.0.1:27017`) | yes (`>= 70%` overall; `> 90%` roles & judging per PRD §19) |
| `npm run test:fuzz -- --trials=3 --duration-ms=5000` | Yjs convergence fuzz (PR CI) | yes |
| `npm run test:runner:integration` | Vitest runner integration suite (`vitest.sandbox.config.ts`) | yes when `apps/runner` or judging changes |
| `npm run test:sandbox` | Docker escape & abuse suite (`infra/sandbox/attacks/run_escape_suite.mjs`) | yes (runs on every PR in CI) |
| `npm run test:problem-bank` *(added in `T18`)* | Validates 100% of starter bank problems × 3 languages against reference solutions | yes from `T18` onward |
| `npm run build` | Production build of `@pairprep/shared`, `apps/server`, `apps/runner`, `apps/web` | yes |
| `npm run perf:budget` | `scripts/check-bundle-budget.mjs` raw KiB caps + lazy-chunk isolation | yes |
| `npm run test:e2e` | Playwright Chromium E2E suite (incl. `@axe-core/playwright` audits) | yes |
| `npm audit --omit=dev` / `npm audit` | Dependency vulnerability check | yes (`0` critical/high; target `0` total) |

Current `scripts/check-bundle-budget.mjs` caps (`1 KiB = 1024 B`):

| Budget Key | Cap (raw KiB) | Guardrail |
| :--- | ---: | :--- |
| `entryJs` | `380` | Never import Monaco, Vim, Replay, or Markdown libs in entry |
| `landingDeltaJs` | `260` | Landing route stays lean |
| `landingCombinedJs` | `640` | Entry + landing combined |
| `roomNonEditorDeltaJs` | `480` | Lazy-load Replay player, Custom Problem modal, Scorecard, Summary page |
| `appCss` | `120` | Reuse semantic theme tokens from `apps/web/src/styles/tokens.css` |

> **Note:** On `ec1a76f`, `package.json` still lists `"db:test:up": "docker compose -f infra/docker-compose.test.yml up -d"`, though only `infra/docker-compose.yml` and `infra/docker-compose.prod.yml` exist. Use local MongoDB (`127.0.0.1:27017`) or `infra/docker-compose.yml` for local testing.

### 0.3 The Standard Wrapper (prepend to EVERY agent prompt)

```text
You are working on PairPrep Phase 2 (baseline main ec1a76f, v0.1.0).
Follow AGENTS.md, docs/PRD.md, and docs/PHASE2-TASKS.md.

Rules for this task:
1. Before writing code: restate the task; quote the verbatim PRD requirement IDs and
   acceptance criteria; list assumptions/open questions; propose an exact file touchlist,
   any new dependency (prefer 0; exact-pin >= 14 days old; record license in
   THIRD_PARTY_NOTICES.md), and a test plan. STOP and wait for my approval.
2. Never add new services, open ports, mount the Docker socket into apps/server, or loosen
   security/CSP/RAM limits. Live Azure VM is Standard B2ats v2 (2 vCPUs, 1 GiB RAM).
3. Work on branch <BRANCH>. Make small Conventional Commits. Never stage or touch the
   pre-existing untracked docs/notes/*.md files.
4. Preserve all Phase 1 practice-room behavior, Mongoose 9 returnDocument: "after" (0
   deprecation warnings), strict Zod .strict() validation, CSRF header checks
   (X-Requested-With: pairprep), Mozilla Observatory A+ strict CSP (script-src 'self',
   zero inline scripts, zero eval, zero dangerouslySetInnerHTML with unsanitized input),
   WCAG 2.1 AA (0 axe violations), 360px horizontal overflow == 0, and perf:budget caps.
5. Write tests alongside code (unit, integration incl. negative auth/leak tests, and
   Playwright E2E where UI/realtime changes). Never delete, skip, or weaken tests.
6. Run format:check, lint, typecheck, test, build, perf:budget (plus sandbox/e2e/bank
   checks required by this task) and paste REAL command output.
7. Finish with: (a) summary of changes; (b) exact manual verification steps; (c) PRD ID
   to test-name/evidence table; (d) anything NOT verified; (e) risks/follow-ups; (f) a
   concise note in docs/notes/<task>.md for interview prep.
```

### 0.4 Verified Phase 1 Baseline Carried Forward (`docs/notes/phase1-baseline.md` & `ec1a76f`)

| Metric / Fact | Verified Value | Phase 2 Implication |
| :--- | :--- | :--- |
| Azure VM | `Standard B2ats v2`, 2 vCPUs, `891 MiB` usable RAM (`913,320 kB`), `2.0 GiB` swap, East Asia | Compile-once (C++20) + sequential per-test disposable containers inside single active slot; zero new daemon processes |
| Idle / Mid-Load / Post-k6 RAM | `376 MiB` / `369 MiB` / `358 MiB` available (`61.5%` peak used during `10×2×5m` k6) | Keep concurrent-judge RAM `< 85%`; preserve `RUN_QUEUE_ACTIVE_CAP = 1`, `RUN_QUEUE_WAIT_CAP = 5`, `RUN_BUSY_HEADROOM_MB = 120` |
| API / Runner / Caddy Idle Mem | `68.32 MiB` / `26.89 MiB` / `51.07 MiB` | No unbounded in-memory replay/submission caches |
| Pune → East Asia RTT | `173.0 ms` P50 WS ping (`272.0 ms` P95); `~4 ms` P50 server-side Yjs overhead | Account for RTT in live E2E timeouts and timer sync (`INT-3` uses server-offset math!) |
| Security Headers | Mozilla HTTP Observatory v2 **`A+`**, score **`110`**, `12/12` passed (`142085738`) | Re-verify after `T21` (Markdown), `T24` (Replay), `T25` (Share routes), `T27` |
| Secret Scan | `gitleaks v8.21.2` SHA256-verified in CI (`0` leaks) | Keep clean; never commit real share tokens or test cookies |
| Sandbox Speeds (live) | Python `380 ms`, C++20 `1855 ms`, JS `665 ms`, `0` leftover containers | Per-test judge compiles C++20 once (`192 MiB` / `10 s`) then reuses binary across fresh runtime containers |
| Rate Limiters | `roomCreationLimiter`: `10 rooms/user/hr`; `runRateLimiter` | Live `T27` tests must split rooms across accounts (`5 + 5`) |
| Pre-Phase-2 Fixes Already Live | PR #22 WAN reconnect (`useRoomSync.ts`), PR #24 console `⤢` expand, hero preload removal, Mongoose 9 `returnDocument: "after"`, Node 24 CI actions | Do not re-implement; build cleanly on top of `ec1a76f` |
| Known Deferred Polish | Optional Azure region move (`Central India`/`South India` if free B-series quota appears) | Tracked in Appendix B/C & `T27` latency notes |

### 0.5 Verified Existing `ec1a76f` Code Seams (DO NOT duplicate)

- **Models already prepared for Phase 2:**
  - `apps/server/src/models/rooms.ts`: already defines `type: "practice" | "interview"`, `status: "open" | "live" | "ended" | "archived" | "deleted"`, `settings`, `problemId`, `timeLimitSec`, `startedAt`, `endedAt`, `version`, `appliedOpIds`, `removedMembers`, `bannedMemberIds`.
  - `apps/server/src/models/room_members.ts`: already includes `role: "owner" | "interviewer" | "candidate" | "editor" | "viewer"`.
  - `apps/server/src/models/client_map.ts` + `apps/server/src/repos/clientMapRepo.ts`: already exists with unique `{ roomId: 1, clientId: 1 }` and first-claim-wins semantics (note: lines 39, 59, 79 log `"Conflicting Yjs clientId claim detected; retaining original author attribution"` — addressed in `T23`).
  - `apps/server/src/models/doc_updates.ts` + `apps/server/src/repos/docUpdateRepo.ts`: append-only `{ roomId, seq, authorId, ts, update, size }` with unique `{ roomId: 1, seq: 1 }`.
  - `apps/server/src/models/doc_snapshots.ts` + `apps/server/src/repos/docSnapshotRepo.ts`: `{ roomId, seq, ts, state, text }` with `{ roomId: 1, seq: -1 }`.
  - `apps/server/src/models/events.ts` + `apps/server/src/repos/eventRepo.ts`: `{ roomId, userId, type, payload, ts }` with `{ roomId: 1, ts: 1 }`.
- **Hardcoded Phase 1 seam to unlock:** `apps/server/src/routes/rooms.ts:81` currently hardcodes `type: "practice"` inside `POST /api/v1/rooms`.
- **UI & Feature Flag seams:**
  - `apps/web/src/config/features.ts`: already exports `interviewMode: false`, `sessionReplay: false`, `scorecard: false`, `showRoadmap: false`.
  - `apps/web/src/components/workspace/ProblemPlaceholderPanel.tsx`: already mounted in `RoomPage.tsx` with `data-testid="problem-panel"`.
  - `apps/web/src/hooks/useLiveChangeIndicators.ts`: already uses `Y.createRelativePositionFromTypeIndex(ytext, pos)`, `PARTICIPANT_PALETTE`, and `getReadableForeground` from `@pairprep/shared` — reuse this exact pattern in `T23`.
  - `apps/web/src/hooks/useRoomSync.ts` (re-exported by `apps/web/src/lib/useRoomSync.ts`): holds the PR #22 WAN reconnect fix.
  - `apps/server/src/services/archiveJob.ts`: daily unreferenced `24h` interval running in-process — reuse for `RP-6` replay compaction (`T24`).
  - `apps/server/src/repos/roomRepo.ts`: `deleteRoom` cascade already deletes `DocUpdateModel`, `DocSnapshotModel`, `MessageModel`, `EventModel`, `ClientMapModel`, `GuestModel`, `RoomMemberModel`, bans, kicks — extend cleanly as new Phase 2 collections land.
  - `infra/Caddyfile`: owns canonical strict CSP + security headers (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `X-Robots-Tag: noindex, nofollow` on `/r/*` and `/dashboard`).
  - `packages/shared/src/settings/index.ts`: `USER_SETTINGS_VERSION = 1` with nested `.strict()` schemas and field-by-field `mergeUserSettings()`.
  - `apps/runner/src/executor.ts` & `apps/runner/src/sandboxOptions.ts`: frozen immutable container spec (`10001:10001`, `NetworkMode: "none"`, `ReadonlyRootfs: true`, `CapDrop: ["ALL"]`, `PidsLimit: 64`, `Memory: 128 MiB` execution / `192 MiB` C++ compile).

### 0.6 Phase 2 Architecture Decisions (AD-7 to AD-11)

- **AD-7: Compile-once + one fresh disposable container per test case (no `expected` inside sandbox).** Satisfies `PRD.md` §14.3 (*"Each test runs as its own sandbox run with the test's input"*) 100% with zero cross-test `/tmp` or UID `10001` PID/process snooping. Each `Submit` compiles once (C++20, `192 MiB` / `10 s`) inside the single active runner slot (`1 active + 5 waiting`), then sequentially launches **one fresh disposable runtime container per test case** (`128 MiB`, `NetworkMode: "none"`, `ReadonlyRootfs: true`, `CapDrop: ["ALL"]`, `PidsLimit: 64`, `User: "10001:10001"`, force-removed with volumes in `finally`). **Zero** expected outputs ever enter any container; all `stdout` normalization and comparison runs strictly inside trusted `apps/runner` / `apps/server`. Per-test OOM detection reads `inspectState.OOMKilled` + PID-1 exit `137` guard cleanly. *See Appendix C, Decision C-1.*
- **AD-8: Strict hidden-test isolation across DB, API, Socket.IO, and DTOs.** `problem_tests` is a separate MongoDB collection. `problemTestRepo` exposes separate methods: `findVisibleSampleTests(problemId)` (safe for client APIs) and `findAllTestsForJudge(problemId)` (called **only** by the judge service). Socket.IO `submit:result` **never** uses `io.to(room).emit(...)`; it sends **per-socket** payloads after resolving each socket's live role from DB (`interviewer` gets `input`/`expected`/`actual`; `candidate` gets only `{ index, isHidden, verdict, timeMs, memKb }` + counts). Practice rooms keep hidden bank test inputs/expected private so the problem bank cannot be dumped by creating a practice room.
- **AD-9: Bounded, paginated replay & crash-safe compaction.** `GET /api/v1/rooms/:slug/replay` paginates by cursor `afterSeq` (default `limit=200`, max `500`, soft byte ceiling `2 MiB/page`) — never returning unbounded history. `RP-6` compaction runs inside `archiveJob.ts`, writing and verifying a `doc_snapshots` checkpoint **before** deleting superseded `doc_updates` older than 30 days. `client_map` rows are retained as long as updates/snapshots exist and deleted strictly on room deletion.
- **AD-10: Strict `practice` backward compatibility.** All new fields on `rooms`, `room_members`, and `UserSettings` (`version: 1`) are optional with safe defaults matching Phase 1 behavior (`type: "practice"`, `autocompleteEnabled: true`, `showAuthors: false`). No destructive migrations.
- **AD-11: Phase 1 E2E anti-flake conventions baked into every `CHECK`.**
  - Always check whether `members-panel` / `right-dock-panel` is collapsed before asserting child elements (accounts saved in Atlas may have `rightCollapsed: true`).
  - Use `ClipboardEvent("paste")` for multi-line indented Python/C++ code into Monaco (avoids auto-indent drift).
  - Wait for Socket.IO presence confirmation (`/2 online.*2 members/i`) before firing immediate `PATCH` role/mode/state mutations.
  - Use `serverOffsetMs` math for timer assertions (`INT-3`), never hardcoding client wall clocks.
  - On live tests against `pairprep-live.eastasia.cloudapp.azure.com`, account for `~173 ms` Pune → East Asia RTT and split room creation across accounts to stay within `10 rooms/user/hr`.

### 0.7 Master Task Map & Dependency Graph

| Task | Branch | Title | Primary PRD IDs | Est. | Depends on |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T18** | `task/T18-problem-bank` | Problem Bank Schema, 8 Original Problems & CI Reference Validation | `PB-1`, `PB-2`, `PB-3` | 6–8 h | `ec1a76f` |
| **T19** | `task/T19-runner-judge` | Runner OOM Race Fix & Compile-Once Per-Test Judging Engine | `INT-5`, `INT-6` (backend), `PB-3` (runtime) | 8–10 h | `T18` |
| **T20** | `task/T20-interview-lifecycle` | Interview Mode Lifecycle, Lobby, Server Timer, Locking & Autocomplete | `INT-1`, `INT-2`, `INT-3`, `INT-7`, `INT-8`, `UIX-9` | 8–10 h | `T18` |
| **T21** | `task/T21-problem-judge-ui` | Problem Panel, Custom Problems & Judge Results UI | `INT-4`, `INT-6` (UI), `PB-2` (picker UI), `PB-4` | 6–8 h | `T19`, `T20` |
| **T22** | `task/T22-follow-mode` | Follow Mode (Awareness Viewport Tracking & Indicators) | `FM-1`, `FM-2`, `FM-3` | 4–5 h | `T20` |
| **T23** | `task/T23-authorship` | Authorship Attribution Engine, Tooltip, Legend & Breakdown | `ATTR-1`–`ATTR-5`, `ATTR-7`, `ATTR-8` | 8–9 h | `T20` |
| **T24** | `task/T24-session-replay` | Session Replay Player, Event Markers, Byte-Exactness & Compaction | `RP-1`–`RP-6`, `ATTR-6` | 8–10 h | `T21`, `T23` |
| **T25** | `task/T25-scorecard-summary` | Interviewer Scorecard, Summary Page, Share Links, Export & Reflection | `SC-1`–`SC-5`, `ATTR-5` (UI), `RP-5` (share replay) | 7–9 h | `T21`, `T23`, `T24` |
| **T26** | `task/T26-room-account-mgmt` | Room Rename, Link Rotation, Ownership Transfer & Account Deletion | `ROOM-6` (deferred P2), `DELETE /api/v1/me` | 5–6 h | `T20`, `T25` |
| **T27** | `task/T27-phase2-gate` | Phase 2 Gate: J1 E2E, Hidden-Test Audit, Live Baseline & `v0.2.0` Release | Phase 2 Gate (§4), §19 | 6–8 h | `T18`–`T26` |

*Total rough estimate: **66–83 hours** across 10 atomic PRs (~3–4 weeks at 3–4 hours/day).*

```text
ec1a76f (v0.1.0)
  └── T18 (Problem Bank + CI Validation)
        ├── T19 (Runner OOM Fix + Per-Test Judging + INT-5 Backend)
        └── T20 (Interview Lifecycle + Lobby + Timer + Locking + UIX-9)
              ├── T21 (Problem Panel + Custom Problems + Judge UI)  <── T19
              ├── T22 (Follow Mode)
              └── T23 (Authorship Attribution Engine + UI)
                    └── T24 (Session Replay + Markers + Exactness + Compaction)  <── T21
                          └── T25 (Scorecard + Summary + Share + Export + Reflection)  <── T21, T23
                                └── T26 (Room Rename/Rotate/Transfer + DELETE /api/v1/me)
                                      └── T27 (Phase 2 Gate + Live Baseline + v0.2.0)
```

---

## T18. Problem bank schema, 8 original problems & CI reference validation

**Branch:** `task/T18-problem-bank`  
**PRD IDs:** `PB-1`, `PB-2`, `PB-3`  
**Depends on:** `ec1a76f` (`v0.1.0`).  
**Security-sensitive:** **Yes** (establishes the `problems` / `problem_tests` separation that `INT-5` relies on).

**Goal & User-Visible Outcome:** Seed at least 8 completely original, clearly licensed array and string coding problems in MongoDB with strict separation between candidate-safe statements/samples (`problems`) and secret judge test suites (`problem_tests`), expose a filterable `GET /api/v1/problems` API, and prove in CI that every bank problem's reference solution passes 100% of its tests across Python 3, C++20, and JavaScript (Node 22).

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.2):**
- `PB-1` (P0): *"At least 8 original or properly-licensed array and string problems, each with statement, constraints, 2 sample cases and at least 6 tests (3 or more hidden)"*
- `PB-2` (P1): *"Each problem is tagged easy, medium or hard and by topic; the picker can filter"*
- `PB-3` (P0): *"Every bank problem has a reference solution that passes all of its tests in CI; a failing problem blocks deployment"*

**Prerequisites & Existing Seams Extended:**
- `packages/shared/src/index.ts` (export new problem schemas & DTOs).
- `apps/server/src/models/index.ts` & `apps/server/src/repos/index.ts` (register new models/repos).
- `apps/server/src/index.ts` (mount `/api/v1/problems`).
- `apps/runner/src/executor.ts` & `apps/runner/src/images.ts` (reused by CI validation script).
- `.github/workflows/ci.yml` (`sandbox` job runs `npm run test:problem-bank` so failures block deploy).
- `THIRD_PARTY_NOTICES.md` (record PairPrep original content notice — zero scraped LeetCode/commercial statements).

**Data Model / Schema Changes:**
- **New collection `problems`** (`apps/server/src/models/problems.ts`):
  - `slug: string` (unique index, `/^[a-z0-9-]+$/`, e.g., `pair-sum-indices`)
  - `title: string` (max 120, trimmed)
  - `statementMd: string` (max 16,384 UTF-8 bytes, plain Markdown — no raw HTML)
  - `constraintsMd: string` (max 4,096 UTF-8 bytes)
  - `difficulty: "easy" | "medium" | "hard"` (indexed)
  - `topics: string[]` (1–5 lowercase kebab tags, e.g., `["arrays", "hash-map"]`, indexed)
  - `samples: Array<{ input: string; expected: string; explanation?: string }>` (exact length `>= 2` for bank problems; each `input`/`expected` `<= 4 KiB`)
  - `starterCode: { python: string; cpp: string; javascript: string }` (each `<= 8 KiB`; reads `stdin`, writes `stdout` — matches Phase 1 sandbox contract!)
  - `source: string` (e.g., `"pairprep-original-mit"` for bank, `"custom"` for user-created)
  - `license: string` (e.g., `"MIT"`)
  - `ownerId: string | null` (`null` for bank problems; user ID for custom `PB-4` problems)
  - `visibility: "bank" | "private"` (`"bank"` indexed)
  - `testCount: number` (total count, safe for UI metadata — **never** test content!)
  - `hiddenTestCount: number` (count only, safe for UI metadata)
  - `createdAt`, `updatedAt: Date`
  - **Candidate-safe fields:** ALL fields on `problems` except `ownerId` (stripped from public DTOs).
  - **Never stored on `problems`:** hidden test inputs, hidden expected outputs, or reference solutions.
- **New collection `problem_tests`** (`apps/server/src/models/problem_tests.ts`) — **SERVER-ONLY**:
  - `problemId: string` (indexed with `{ problemId: 1, order: 1 }` unique)
  - `input: string` (max `16 KiB` UTF-8)
  - `expected: string` (max `16 KiB` UTF-8)
  - `isHidden: boolean` (indexed)
  - `timeLimitMs: number` (default `2000`, min `250`, max `5000`)
  - `order: number` (`>= 0`, integer)
  - **Security invariant:** `ProblemTestModel` is **never** imported by `routes/problems.ts` (except creating/updating custom tests in `T21`) or serialized directly in any HTTP/WS response.
- **Original 8-Problem Starter Bank (`content/problems/bank/*.json` + `reference/*`):**
  1. `two-target-sum` (`easy`, `arrays`, `hash-map`) — stdin/stdout pair indices
  2. `valid-bracket-balance` (`easy`, `strings`, `stack`)
  3. `run-length-compress` (`easy`, `strings`, `two-pointers`)
  4. `rotate-slice-right` (`medium`, `arrays`, `math`)
  5. `longest-unique-window` (`medium`, `strings`, `sliding-window`)
  6. `merge-busy-intervals` (`medium`, `arrays`, `sorting`)
  7. `subarray-sum-count` (`medium`, `arrays`, `prefix-sum`)
  8. `min-covering-segment` (`hard`, `strings`, `sliding-window`)
  *(Every problem written from scratch using stdin/stdout text format so all 3 languages share exact identical test vectors without brittle AST/class wrappers. Each has `>= 2` visible samples + `>= 6` total tests with `>= 3` hidden, plus reference solutions in `python`, `cpp`, and `javascript` stored strictly under `content/problems/reference/` — excluded from DB seeding and browser bundles!)*
- **Output normalization rule (`packages/shared/src/problems/index.ts`):** Export canonical `normalizeJudgeOutput(raw: string): string` (convert `\r\n` → `\n`, trim trailing spaces per line, trim trailing blank lines — never lowercase or alter internal whitespace) so `T18` validation and `T19` judging agree byte-for-byte.

**API / Socket.IO / Yjs Contract:**
- `GET /api/v1/problems`
  - **Auth:** `requireUser` (signed-in users only; `401` for guests/anonymous).
  - **Query (Zod `.strict()`):** `?difficulty=easy|medium|hard&topic=<tag>&q=<max 60 chars>&visibility=bank|mine|all&cursor=<id>&limit=20` (max `limit=50`).
  - **Response `200`:** `{ items: ProblemSummaryDto[], nextCursor: string | null }` (omits full `statementMd` or keeps compact metadata: `id, slug, title, difficulty, topics, testCount, hiddenTestCount, visibility, source, license`).
  - **Cache:** `Cache-Control: private, max-age=30` (or `no-store` for `visibility=mine`).
- `GET /api/v1/problems/:idOrSlug`
  - **Auth:** `requireUser`. Bank problems readable by any signed-in user; `visibility: "private"` readable **only** by `ownerId === req.principal.id` (`404` otherwise — zero existence leak).
  - **Response `200`:** `ProblemDetailDto` (`id, slug, title, statementMd, constraintsMd, difficulty, topics, samples, starterCode, testCount, hiddenTestCount, source, license, visibility`). **NEVER** includes `problem_tests` or reference solutions.
- **No Socket.IO or Yjs changes in `T18`.**
- **Seed script (`scripts/seed-problems.mjs`):** Idempotent upsert by `slug` (`problems`) + sync `order` (`problem_tests`); supports `--dry-run`; never wipes unrelated rooms or custom problems. Safe to invoke from `infra/deploy.sh` or manual one-shot `docker compose exec` after deploy.

**UI / UX & Layout Spec:**
- No UI changes in `T18` (`T21` builds the picker and Problem Panel). Ensure `apps/web` bundle does not import `content/problems/*`.

**Edge Cases & Security Invariants:**
- **Originality (`PB-1`, `UIX-13`):** Zero copied sentences, examples, or titles from LeetCode/HackerRank/Codeforces. Verify every file carries MIT provenance header and list the starter bank in `THIRD_PARTY_NOTICES.md`.
- **ReDoS & regex safety:** Escape user `q` string before any Mongo regex filter (or use simple prefix/literal escaping).
- **Hidden-test isolation:** Unit test verifies `toProblemDetailDto()` strips any injected `tests` or `hiddenTests` keys (`Zod .strict()`).
- **Reference solutions fail-closed:** `scripts/validate-problem-bank.mjs` exits non-zero if ANY of the `8 × 3 = 24` reference solutions fails even 1 test (including edge cases: empty/min-length, negatives, duplicates, large boundary inputs).
- **Idempotent seeding:** Running `seed-problems.mjs` twice yields identical document counts (`8` problems, exact `problem_tests` count, `0` duplicates).
- **Mongoose 9:** Use `{ returnDocument: "after" }` everywhere (`0` deprecation warnings).

**Exact File Touchlist:**
- `[NEW]` `packages/shared/src/problems/index.ts`
- `[MOD]` `packages/shared/src/index.ts`
- `[NEW]` `apps/server/src/models/problems.ts`
- `[NEW]` `apps/server/src/models/problem_tests.ts`
- `[MOD]` `apps/server/src/models/index.ts`
- `[NEW]` `apps/server/src/repos/problemRepo.ts`
- `[NEW]` `apps/server/src/repos/problemTestRepo.ts`
- `[MOD]` `apps/server/src/repos/index.ts`
- `[NEW]` `apps/server/src/routes/problems.ts`
- `[MOD]` `apps/server/src/index.ts`
- `[NEW]` `content/problems/bank/*.json` (8 original problems)
- `[NEW]` `content/problems/reference/{python,cpp,javascript}/*.{py,cpp,js}` (24 reference solutions)
- `[NEW]` `scripts/seed-problems.mjs`
- `[NEW]` `scripts/validate-problem-bank.mjs`
- `[MOD]` `package.json` (add `"problems:seed"` and `"test:problem-bank"` scripts; **0 new npm deps**)
- `[MOD]` `.github/workflows/ci.yml` (add `npm run test:problem-bank` step inside `sandbox` job after images are pre-pulled)
- `[MOD]` `THIRD_PARTY_NOTICES.md`
- `[NEW]` `packages/shared/src/__tests__/problems.test.ts`
- `[NEW]` `apps/server/src/__tests__/problems/problemsApi.test.ts`
- `[NEW]` `docs/notes/t18-problem-bank.md`

**AGENT PROMPT**

```text
TASK T18: Problem bank schema, 8 original problems, API, and CI reference validation.
Read docs/PRD.md sections 7.2 (PB-1..PB-3), 12 (problems, problem_tests), and 13.1.
Follow docs/PHASE2-TASKS.md section T18 exactly.
1. Add strict Zod schemas and normalizeJudgeOutput() in packages/shared/src/problems/index.ts.
2. Add separate problems and problem_tests Mongoose models/repos (never return hidden tests
   from any problem route; separate findVisibleSampleTests vs findAllTestsForJudge).
3. Author 8 completely original array/string problems (stdin/stdout format, >= 2 visible
   samples, >= 6 total tests with >= 3 hidden) under content/problems/bank/ plus 24 reference
   solutions (Python 3, C++20, JavaScript Node 22) under content/problems/reference/.
   Record MIT originality notice in THIRD_PARTY_NOTICES.md.
4. Add idempotent scripts/seed-problems.mjs and GET /api/v1/problems + /:idOrSlug with
   difficulty/topic/q filtering and strict private-problem ownership isolation (404).
5. Add scripts/validate-problem-bank.mjs running all 24 reference solutions against all tests
   inside the existing apps/runner sandbox executor (T19 upgrades this to compile-once per-test judging)
   and wire it into .github/workflows/ci.yml sandbox job so failures block deploy.
6. Zero new npm dependencies. Mongoose 9 returnDocument: "after" only.
```

**REVIEW THE PLAN**
1. Are all 8 problem statements original stdin/stdout specs with `>= 2` samples and `>= 6` tests (`>= 3` hidden)?
2. Does `routes/problems.ts` have zero code paths that read `isHidden: true` rows?
3. Are reference solutions kept outside MongoDB and outside `apps/web`?
4. Does `ci.yml` fail deployment if any single problem/language fails?

**CHECK**
1. `npm run format:check; npm run lint; npm run typecheck; npm run test; npm run build; npm run perf:budget` — all exit `0`, `0` Mongoose warnings.
2. `node scripts/seed-problems.mjs && node scripts/seed-problems.mjs` — `8` bank problems, `>= 48` tests, `0` duplicates.
3. `npm run test:problem-bank` (Docker running, images pre-pulled) — **`24/24` reference solutions pass 100% of tests** (Python, C++20, JS).
4. Negative mutation check (temporarily break one output in memory/unit test) — `validate-problem-bank.mjs` exits non-zero.
5. `problemsApi.test.ts` proves: `401` unauthenticated, `difficulty`/`topic` filtering works, `q` regex metacharacters do not crash/ReDoS, private problem returns `404` to non-owner, and zero hidden test strings appear anywhere in HTTP responses.

**IF IT FAILS**
- C++20 compile mismatch: verify `g++ -std=c++20 -O2` headers (`#include <bits/stdc++.h>` works on Debian bookworm gcc, or use explicit `<iostream>`, `<vector>`, `<unordered_map>`, etc. for portability).
- CI `sandbox` job takes too long: print per-problem timing; C++20 compile × 8 problems is ~15–25s total (acceptable inside `sandbox` job).
- `perf:budget` rises: confirm `content/problems/*` is never imported from `apps/web`.

**DONE WHEN:** 8 original problems seed idempotently, `GET /api/v1/problems` filters cleanly with zero hidden-test leakage, and `npm run test:problem-bank` passes `24/24` in CI `sandbox`. **COMMIT:** `feat(server,shared): problem bank schema, 8 original problems, CI validation`. **SEND ME:** `problemsApi.test.ts` summary, `validate-problem-bank.mjs` output, and 2 sample problem JSONs for originality review.

---

## T19. Runner OOM race fix & compile-once per-test judging engine

**Branch:** `task/T19-runner-judge`  
**PRD IDs:** `INT-5`, `INT-6` (backend), `PB-3` (per-test judge runtime upgrade)  
**Depends on:** `T18`.  
**Security-sensitive:** **Yes — highest-risk security task in Phase 2 (`INT-5` hidden-test rule & `PRD.md` §14.3 container isolation).**

**Goal & User-Visible Outcome:** (1) Permanently eliminate the transient cgroup v2 OOM verdict race observed in Phase 1 CI (`'Runtime Error'` vs `'Memory Limit'` in `apps/runner/src/executor.ts`), and (2) add a hardened compile-once, fresh-container-per-test judge endpoint in `apps/runner` + `POST /api/v1/rooms/:slug/submit` in `apps/server` that grades code against visible and hidden tests (making cross-test `/tmp` or PID snooping impossible) while guaranteeing hidden test inputs/expected outputs never reach the candidate's browser.

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.1 & §7.2):**
- `INT-5` (P0): *"Hidden tests stay hidden — Hidden test inputs and expected outputs are never sent to the candidate's browser; a network inspection of a candidate session finds none of them"*
- `INT-6` (P0): *"Submit and judge — Submit runs the code against all tests in the sandbox; the candidate sees only passed count and verdict category per test; the interviewer sees input, expected output and actual output"*
- `PB-3` (P0 runtime support): upgrades `scripts/validate-problem-bank.mjs` to exercise the exact same compile-once per-test judge engine used in production.

**Root Cause of Existing OOM Verdict Race (`apps/runner/src/executor.ts:166-170, 399-410`):**
- Python currently executes as `["timeout", "-s", "KILL", "<sec>", "sh", "-c", "exec python3 -B /work/main.py < /work/stdin.txt"]`.
- `timeout` is **PID 1** and `python3` is its child. When cgroup v2 (`memory.max = 128M`, `memory.oom.group = 0` default) OOM-kills `python3`, `timeout` survives, reaps status `137`, and exits `137` — sometimes before containerd/moby propagates `State.OOMKilled = true`, or Python catches `ENOMEM` and raises `MemoryError` (exit `1`, `OOMKilled = false`).
- **Fix (in `apps/runner/src/executor.ts`):**
  1. Remove the inner `timeout` + `sh` parent wrapper for Python/JS/C++ execution so the target interpreter/binary runs directly as **PID 1** (relying on the Node watchdog + `docker kill` for wall-time enforcement). Read stdin via container/exec or direct entrypoint redirection only where PID 1 stays the runtime (for legacy single-run `/execute`, pass `sh -c "exec python3 ..."` where `exec` replaces `sh` as PID 1 — **no `timeout` parent process!**).
  2. Read cgroup v2 `memory.events` (`oom_kill` count) via Docker API or check `inspectState.OOMKilled === true` **plus** `exitCode === 137 && !watchdogFired && !deadlineReached && !outputCapExceeded` defensively, and cover Python `MemoryError` test cases deterministically in `infra/sandbox/attacks/run_escape_suite.mjs` and `apps/runner/src/__tests__/runner.integration.test.ts` (verify `10/10` consecutive runs return `"Memory Limit"`!).

**Prerequisites & Existing Seams Extended:**
- `apps/runner/src/executor.ts`, `apps/runner/src/dockerClient.ts`, `apps/runner/src/server.ts`, `apps/runner/src/sandboxOptions.ts`.
- `apps/server/src/services/runQueue.ts` (share the **exact same** `1 active + 5 waiting + MemAvailable >= 120 MiB` queue so a Run and a Submit never run concurrently on 1 GiB RAM!).
- `apps/server/src/services/runnerClient.ts`, `apps/server/src/routes/runs.ts`, `apps/server/src/repos/roomRepo.ts` (`deleteRoom` cascade).
- `packages/shared/src/runs/index.ts` (new judge schemas & DTOs).
- `infra/sandbox/attacks/run_escape_suite.mjs` & `apps/runner/src/__tests__/runner.integration.test.ts`.

**Data Model / Schema Changes:**
- **New collection `submissions`** (`apps/server/src/models/submissions.ts`):
  - `roomId: string` (indexed `{ roomId: 1, ts: -1 }`)
  - `problemId: string`
  - `userId: string` (submitting `memberId`)
  - `language: "python" | "cpp" | "javascript"`
  - `codeHash: string` (SHA-256 hex of submitted source — full source is NOT duplicated per PRD §12!)
  - `snapshotRef?: { snapshotId?: string; docSeq?: number }` (links to latest Yjs state at submit time)
  - `idempotencyKey?: string` (unique partial index `{ roomId: 1, userId: 1, idempotencyKey: 1 }` so double-clicking Submit judges **once** per PRD §19!)
  - `totalTests: number`, `passedTests: number`
  - `verdictSummary: "Accepted" | "Wrong Answer" | "Compile Error" | "Runtime Error" | "Time Limit" | "Memory Limit" | "Output Limit" | "Internal Error"`
  - `totalDurationMs: number`, `compileDurationMs?: number`
  - `perTest: Array<{ index: number; isHidden: boolean; verdict: JudgeTestVerdict; timeMs: number; memKb?: number }>` (**candidate-safe fields ONLY**)
  - `interviewerDetails?: Array<{ index: number; input: string; expected: string; actual: string; stderr: string }>` (**SERVER / INTERVIEWER ONLY** — truncated to `4 KiB` per field, `64 KiB` max total; **stripped unconditionally** by `toSubmissionCandidateDto()`!)
  - `judgedBy: "runner-per-test-v1"`
  - `ts: Date`
- Extend `apps/server/src/repos/roomRepo.ts` `deleteRoom()` to execute `SubmissionModel.deleteMany({ roomId })`.

**API / Socket.IO / Yjs Contract:**
- **Internal runner endpoint `POST /judge`** (`apps/runner/src/server.ts`, authenticated with `X-Runner-Secret` timing-safe compare, internal Docker network ONLY):
  - Request: `{ runId, language, source, tests: Array<{ index, timeLimitMs, input, expected }> }` (max `25` tests, max `64 KiB` source, max `16 KiB` input/expected per test).
  - Execution (AD-7, `PRD.md` §14.3):
    1. If `language === "cpp"`, run existing `cpp_compile` container (`192 MiB`, `10 s`) **once** → binary tar stream (if compile fails, return `Compile Error` for the batch immediately without launching any runtime container).
    2. For each test sequentially inside the **single active runner slot** (`1 active + 5 waiting`), launch **one fresh disposable runtime container** (`128 MiB`, `NetworkMode: "none"`, `ReadonlyRootfs: true`, `CapDrop: ["ALL"]`, `PidsLimit: 64`, `User: "10001:10001"`, `AutoRemove: false`), copy ONLY that test's `stdin.txt` + source/compiled binary (`0444`/`0555`) into `/work` via Docker tar API, run the language runtime directly as PID 1 (no `timeout` wrapper) with per-test wall-time limit (`test.timeLimitMs`), capture stdout/stderr up to `1 MiB` raw / `64 KiB` retained, check `inspectState.OOMKilled` + PID-1 exit `137` guard, compare `normalizeJudgeOutput(stdout)` vs `normalizeJudgeOutput(test.expected)` strictly in Node (**expected outputs NEVER enter any container**), and **force-remove the container with volumes in `finally`** (`removeContainer(id, { force: true, v: true })`) before starting the next test.
    3. Cross-test `/tmp`, `/work`, and UID `10001` PID/process snooping is **structurally impossible** because every test executes in its own destroyed container. Enforce an overall batch wall-time ceiling (e.g., `60 s` max across `<= 25` tests) and confirm `0` leftover `pairprep=sandbox` containers.
  - Note: **never** log `test.input`, `test.expected`, `source`, or `actual`!
- **Public REST `POST /api/v1/rooms/:slug/submit`** (`apps/server/src/routes/runs.ts` or new `apps/server/src/routes/submissions.ts`):
  - **Auth:** `requirePrincipal`, `requireMember`, `requireOpenRoom`, `idempotencyMiddleware`, `runRateLimiter` (shares per-user/per-room cooldown with `Run`).
  - **Role matrix:**
    - Interview room: `candidate` (when `room.status === "live"`) and `owner`/`interviewer` (for dry-running); `403` for `viewer` or `candidate` before `Start` / after `End`.
    - Practice room: `owner` and `editor` (when a `problemId` is attached); `403` for `viewer`.
  - **Body (Zod `.strict()`):** `{ language, source }` — **zero** client-supplied test cases, expected outputs, or `problemId` override (always loaded from `room.problemId` on server!).
  - **Validation:** `400 NO_PROBLEM_ATTACHED` if `room.problemId` unset; `429` if queue full or rate limited; `202 Accepted` `{ submissionId, queuePosition, status: "queued" }`.
- **Public REST `GET /api/v1/rooms/:slug/submissions` & `GET /api/v1/submissions/:id`:**
  - **Auth:** active room member (checks bans & kicks identically to `GET /api/v1/runs/:id`!).
  - **Projection / DTO:**
    - **If caller is `interviewer` in an interview room:** returns `SubmissionInterviewerDto` (includes `interviewerDetails` for both visible and hidden tests).
    - **If caller is `candidate` (or ANY role in a `practice` room for hidden tests):** returns `SubmissionCandidateDto` (visible sample tests MAY show `input`/`expected`/`actual`; **hidden tests NEVER include `input`, `expected`, `actual`, or raw `stderr`** — only `{ index, isHidden: true, verdict, timeMs, memKb }` and `passedTests`/`totalTests`/`verdictSummary`!).
  - **Cache:** `Cache-Control: no-store`.
- **Socket.IO `submit:queued`, `submit:started`, `submit:result`:**
  - `submit:queued` / `submit:started`: safe metadata only (`submissionId, roomId, queuePosition, status`).
  - `submit:result`: **per-socket targeted emission** — iterate `io.in("room:" + roomId).fetchSockets()`, re-read authoritative role from `roomMemberRepo` (never stale socket data!), send `SubmissionInterviewerDto` ONLY to sockets whose current active role is `interviewer` in an interview room, and `SubmissionCandidateDto` to everyone else. Log `eventRepo.append({ type: "submit", payload: { submissionId, verdictSummary, passedTests, totalTests } })` (zero hidden inputs/outputs in `events`!).

**UI / UX & Layout Spec:**
- Backend & runner only (`T21` wires the Submit button and Judge Results UI).

**Edge Cases & Security Invariants:**
- **Double-click Submit (`PRD §19`):** `idempotencyKey` guarantees exactly **1** `submissions` row and **1** judge run.
- **Hidden test timing/size leaks:** Never include `expectedLength` or diff character index in candidate DTOs!
- **Candidate tries to leak hidden `stdin` via `print(input())` or `stderr`:** Even though the program executes with hidden `stdin`, `actual` and `stderr` are **stripped completely** from hidden tests in candidate responses (`INT-5`).
- **Role demotion/promotion mid-judge:** `submit:result` re-queries `roomMemberRepo` at completion time, so a demoted user cannot receive interviewer details.
- **Practice room bank safety:** Even a room owner in a `practice` room cannot retrieve hidden bank `input`/`expected` (only sample tests + hidden verdict category/counts).
- **Zero-trust client payload:** Test tampering tests prove passing `tests: [...]` or `isHidden: false` in `POST /submit` body returns `400 VALIDATION_ERROR`.
- **Container memory guard:** `MemAvailable >= 120 MiB` (`RUN_BUSY_HEADROOM_MB`) enforced before dispatching the judge job (and re-checked before spawning each test container if headroom dips dangerously).

**Exact File Touchlist:**
- `[MOD]` `packages/shared/src/runs/index.ts`
- `[MOD]` `packages/shared/src/events/index.ts` (add `submit:queued`, `submit:started`, `submit:result` schemas)
- `[MOD]` `apps/runner/src/executor.ts` (remove `timeout` PID-1 wrapper; fix OOM race; add `judgeBatch` using compile-once + fresh `runContainerStep` per test)
- `[MOD]` `apps/runner/src/server.ts` (add `POST /judge`)
- `[MOD]` `apps/server/src/services/runnerClient.ts` (add `judgeBatch`)
- `[MOD]` `apps/server/src/services/runQueue.ts` (unified Run + Judge FIFO queue with `1 active + 5 waiting`)
- `[NEW]` `apps/server/src/models/submissions.ts`
- `[MOD]` `apps/server/src/models/index.ts`
- `[NEW]` `apps/server/src/repos/submissionRepo.ts`
- `[MOD]` `apps/server/src/repos/index.ts`
- `[MOD]` `apps/server/src/repos/roomRepo.ts` (cascade delete `SubmissionModel`)
- `[NEW]` `apps/server/src/routes/submissions.ts`
- `[MOD]` `apps/server/src/index.ts`
- `[MOD]` `scripts/validate-problem-bank.mjs` (switch to compile-once per-test judge)
- `[MOD]` `apps/runner/src/__tests__/runner.integration.test.ts` (10× deterministic OOM + per-test judge + cross-test `/tmp`/PID isolation tests)
- `[NEW]` `apps/server/src/__tests__/submissions/submissionsApi.test.ts` (incl. exhaustive `INT-5` negative leak tests)
- `[NEW]` `apps/server/src/__tests__/submissions/submitSocketIsolation.test.ts` (targeted per-socket `submit:result` proof)
- `[MOD]` `infra/sandbox/attacks/run_escape_suite.mjs`
- `[NEW]` `docs/notes/t19-runner-judge.md`

**AGENT PROMPT**

```text
TASK T19: Runner OOM verdict race fix and compile-once per-test judging engine.
Read docs/PRD.md sections 7.1 (INT-5, INT-6), 12 (submissions), 13.1, 13.3, and 14.3.
Follow docs/PHASE2-TASKS.md section T19 and AD-7/AD-8 exactly.
1. Fix the cgroup v2 OOM verdict race in apps/runner/src/executor.ts (drop the PID-1
   `timeout` parent wrapper so the runtime is PID 1; read cgroup oom_kill counter or handle
   exit 137 / OOMKilled deterministically). Prove 10/10 consecutive Memory Limit verdicts.
2. Add POST /judge in apps/runner using compile-once (C++20, 192 MiB / 10 s) + ONE fresh
   disposable runtime container (128 MiB, no network, force-removed in finally) per test
   case sequentially inside the single active runner slot. Copy only that test's stdin +
   source/binary into /work; expected outputs NEVER enter any container; stdout comparison
   happens strictly in Node. Cross-test /tmp and PID snooping must be impossible.
3. Add submissions model/repo (candidate-safe perTest vs interviewerDetails; codeHash only,
   no duplicate source), share RunQueue (1 active + 5 waiting + MemAvailable guard), add
   POST /api/v1/rooms/:slug/submit (idempotent), GET /rooms/:slug/submissions,
   GET /submissions/:id, and per-socket role-checked submit:result emissions.
4. Upgrade scripts/validate-problem-bank.mjs to use the compile-once per-test judge.
5. Write exhaustive negative leak tests proving NO hidden test input, expected output,
   actual output, or stderr ever reaches a candidate HTTP or Socket.IO payload (even when
   candidate code prints stdin to stdout or stderr!).
```

**REVIEW THE PLAN**
1. Does `expected` ever enter the Docker container? (**Must be NO.**)
2. Does `submit:result` emit per-socket after live DB role lookup (never `io.to(room)`)? (**Must be YES.**)
3. Does `Run` + `Submit` share ONE `1 active + 5 waiting` queue? (**Must be YES.**)
4. Does `submissions` delete cleanly on `roomRepo.deleteRoom()`? (**Must be YES.**)
5. Does every test case execute in its own fresh disposable container destroyed in `finally` (zero cross-test `/tmp` or PID sharing)? (**Must be YES.**)

**CHECK**
1. `npm run test:runner:integration` — **10/10** consecutive OOM tests return `"Memory Limit"`, per-test judge handles mixed Pass/Wrong Answer/TLE/MLE/CE cleanly, test #1 writing `/tmp/leak` is absent in test #2, `0` leftover containers.
2. `npm run test:sandbox` — all 10 escape attacks pass with `0` flakes.
3. `npm run test:problem-bank` — `24/24` reference solutions pass via compile-once per-test judge.
4. `submissionsApi.test.ts` + `submitSocketIsolation.test.ts` — canary secret string placed in hidden `input` and `expected` (`"CANARY_SECRET_9f8a"`) is verified **absent** (`!payload.includes("CANARY_SECRET")`) across every candidate REST and Socket.IO payload, **even when submitted code prints `input()` verbatim to stdout and stderr**.
5. Double-Submit with same `Idempotency-Key` yields exactly `1` DB record and `1` judge job.

**IF IT FAILS**
- C++ runtime container returns exit `126` permission denied: ensure compiled binary copied into `/work` has mode `0555` (`r-xr-xr-x`) for UID `10001:10001`.
- `memory.events` unreadable inside rootless/cgroup v1 fallback: fall back cleanly to `inspectState.OOMKilled` + `exitCode === 137 && !watchdogFired && !deadlineReached && !outputCapExceeded`, and log capability once on startup.
- Judge batch approaches `60 s` ceiling on slow host: log per-test container startup latency honestly in `phase2-baseline.md`; revisit pre-started empty container pool (PRD §14.7) only if cold start exceeds `2 s` per test.

**DONE WHEN:** `10/10` OOM deterministic, compile-once per-test judge passes `24/24` bank solutions with `0` leftover containers and verified cross-test isolation, and every `INT-5` canary test passes on both HTTP and Socket.IO. **COMMIT:** `feat(runner,server): fix OOM race, compile-once per-test judge, INT-5 isolation`. **SEND ME:** `executor.ts`, `submissions.ts`, `submitSocketIsolation.test.ts`, and `test:sandbox` output.

---

## T20. Interview mode lifecycle, lobby, server timer, locking & autocomplete

**Branch:** `task/T20-interview-lifecycle`  
**PRD IDs:** `INT-1`, `INT-2`, `INT-3`, `INT-7`, `INT-8`, `UIX-9`  
**Depends on:** `T18` (can execute right after `T18` or `T19`).  
**Security-sensitive:** **Yes** (server-authoritative role enforcement, editor write locking in Hocuspocus, server-authoritative countdown).

**Goal & User-Visible Outcome:** Unlock `type: "interview"` room creation with exactly one interviewer and one candidate, add a pre-start lobby with Ready check, server-authoritative pause/extend countdown (`HH:MM:SS` formatting past 59 min), server-enforced candidate editor locking (before Start, toggled during Live, after End), interviewer-controlled autocomplete/parameter-hints toggle (`UIX-9`), and auto-ending when the timer expires.

**PRD IDs Covered (verbatim from `docs/PRD.md` §6.8 & §7.1):**
- `INT-1` (P0): *"Creating a room offers Practice or Interview; interview rooms have exactly one interviewer and one candidate"*
- `INT-2` (P0): *"Before start, both see role, time limit and a Ready toggle; Start is enabled for the interviewer only when the candidate is Ready"*
- `INT-3` (P0): *"The countdown is computed from a server timestamp, so two browsers never differ by more than 1 second; the interviewer can pause and extend it"*
- `INT-7` (P1): *"The candidate's editor is read-only before Start and after End; the interviewer chooses whether they can edit during the session"*
- `INT-8` (P0): *"Interviewer ends the session, or the timer expires; the room becomes read-only and the summary opens for both"*
- `UIX-9` (P1): *"Autocomplete and parameter hints are on by default in practice rooms; in an interview room the interviewer can switch them off for the candidate, and the setting is visible to both"*

**Prerequisites & Existing Seams Extended:**
- `apps/server/src/models/rooms.ts` (already has `type`, `status`, `problemId`, `timeLimitSec`, `startedAt`, `endedAt`, `settings`).
- `apps/server/src/routes/rooms.ts:81` (remove hardcoded `type: "practice"`).
- `apps/server/src/sync/hocuspocus.ts` & `apps/server/src/sync/syncRegistry.ts` (enforce `readOnly` dynamically when room is pre-start `"open"`, candidate locked, or ended).
- `apps/server/src/events/roomEvents.ts` (add `timer:*`, `session:*`, `interview:*` Socket.IO events).
- `apps/web/src/components/CreateRoomDialog.tsx` (Practice vs Interview selector, time limit, optional bank problem).
- `apps/web/src/pages/RoomPage.tsx`, `apps/web/src/components/CodeEditor.tsx`, `apps/web/src/components/workspace/EditorStatusBar.tsx`.
- `apps/web/src/config/features.ts` (flip `interviewMode: true` once verified).

**Data Model / Schema Changes (`apps/server/src/models/rooms.ts` — all optional, `practice` untouched):**
- `settings` typed sub-schema (for interview rooms; defaults safe for practice):
  - `autocompleteEnabled?: boolean` (default `true`; `UIX-9`)
  - `candidateCanEdit?: boolean` (default `true` once started; `INT-7`)
  - `candidateReady?: boolean` (default `false`; `INT-2`)
- Timer state fields on `rooms` (single source of truth in MongoDB — survives server restart!):
  - `timerState?: "idle" | "running" | "paused" | "expired"`
  - `timerEndsAt?: Date` (set when `running` → `remaining = max(0, timerEndsAt - serverNow)`)
  - `timerRemainingMs?: number` (frozen remaining time when `paused` or `idle`)
  - `timerPausedAt?: Date`
  - `timeLimitSec` (existing field; interview rooms require `300..10800` sec, default `2700` = `45 min`)
- **Role assignment rule (`INT-1`, strict max 2 participants — see Decision `C-9` for optional observers):**
  - Creator of an `interview` room automatically receives `role: "interviewer"` (also treated as room owner via `room.ownerId === principal.id` so owner-only actions like Delete/Rotate continue to work seamlessly; ownership transfer is blocked on interview rooms in `T26`).
  - First non-creator joining an `interview` room receives `role: "candidate"`.
  - Any 3rd+ joiner in an `interview` room is rejected atomically with **`409 INTERVIEW_ROOM_FULL`** (`memberCount` cap `2` for `type === "interview"` vs `6` for `type === "practice"`), enforced under `roomMutationBarrier.withAdmission` to prevent dual-candidate or 3-person join races! *(Optional `viewer` observers 3rd–6th are deferred pending Decision `C-9`.)*
- **Atomic `starterCode` seeding (`doc_snapshots` `seq: 0`):**
  - When `POST /api/v1/rooms` creates an `interview` room with `problemId` set, the server seeds `problem.starterCode[language]` atomically into `doc_snapshots` (`seq: 0`, valid Yjs `Y.encodeStateAsUpdate` binary `state` + raw `text` via `docSnapshotRepo.createSnapshot`). Hocuspocus `loadDocument()` loads this snapshot before any client connects, so two simultaneous client connections **never** race or duplicate starter code!
  - *(Note: `T21`'s `PATCH /api/v1/rooms/:slug/problem` applies the same atomic seeding when swapping problems while `status === "open"` and the document is still unmodified.)*
- **No `UserSettings` schema change:** `UIX-9` is room-scoped (controlled by interviewer, visible to both).

**API / Socket.IO / Yjs Contract:**
- `POST /api/v1/rooms` (updated): accepts `type: "practice" | "interview"` (default `"practice"`), `problemId?: string` (validated against bank or caller-owned custom problem), `timeLimitSec?: number` (required/defaulted `2700` for interview). Returns `serverNow` ISO timestamp alongside `room`.
- `GET /api/v1/rooms/:slug`: returns `serverNow` ISO timestamp + `interview` sub-object (`timerState`, `timerEndsAt`, `timerRemainingMs`, `candidateReady`, `candidateCanEdit`, `autocompleteEnabled`) when `type === "interview"`.
- `POST /api/v1/rooms/:slug/interview/ready` (candidate only, `status === "open"`): `{ ready: boolean }`; broadcasts `interview:state`.
- `POST /api/v1/rooms/:slug/interview/start` (interviewer only, `status === "open"`): rejects `409 CANDIDATE_NOT_READY` unless `candidateReady === true`; atomically sets `status: "live"`, `startedAt: now`, `timerState: "running"`, `timerEndsAt: now + timeLimitSec * 1000`; unlocks candidate's Yjs connection if `candidateCanEdit`; broadcasts `session:start` + `timer:sync` + logs `events` (`type: "timer"`).
- `POST /api/v1/rooms/:slug/interview/timer` (interviewer only, `status === "live"`): `{ action: "pause" | "resume" | "extend", extendSec?: 60..3600 }`; updates MongoDB atomically; broadcasts `timer:pause` / `timer:start` / `timer:extend` + `timer:sync` (`serverNow`, `timerState`, `timerEndsAt`, `timerRemainingMs`).
- `PATCH /api/v1/rooms/:slug/interview/settings` (interviewer only): `{ candidateCanEdit?: boolean, autocompleteEnabled?: boolean }`; updates `room.settings`; immediately calls `syncRegistry.setMemberReadOnly(...)` (`< 1s` enforcement on candidate Hocuspocus connection!); broadcasts `interview:settings_changed`.
- `POST /api/v1/rooms/:slug/end` (extended): allows `interviewer` (in interview rooms) as well as `owner` (in practice rooms); sets `status: "ended"`, `endedAt: now`, `timerState: "expired"` (or stopped), locks Hocuspocus room read-only, broadcasts `session:end` + `room:status_changed` (opens Summary View once `T25` ships; shows ended banner + links in `T20`).
- **Server-side expiry sweeper:** lightweight `setInterval` (`1000 ms`, unreferenced, in-process querying only in-memory active live interview map — **zero** Atlas polling when 0 interview rooms are live!) + startup recovery query for any `live` interview whose `timerEndsAt <= now` → auto-ends session identically to `POST /end`.
- **Hocuspocus write guard (`apps/server/src/sync/hocuspocus.ts`):**
  - On connect AND on every role/lock transition, compute `readOnly`:
    - `practice`: `role === "viewer" || status in ["ended", "archived"]`
    - `interview`: `role === "viewer" || status in ["ended", "archived"] || (role === "candidate" && (status !== "live" || !room.settings.candidateCanEdit))`
  - **Enforce on the server** — a candidate modifying client JS cannot push Yjs updates before `Start`, while locked, or after `End`!

**UI / UX & Layout Spec:**
- **`CreateRoomDialog.tsx`:** Segmented toggle (`Practice` / `Interview`), conditionally showing Time Limit (`15 / 30 / 45 / 60 / 90 min` or custom `5–180 min`) and optional Problem selector (loaded lazily from `GET /api/v1/problems` only when `Interview` is selected — preserves `perf:budget`!). Uses semantic tokens (`bg-surface`, `border-border-subtle`, `text-text-primary`) — zero hardcoded slate/dark classes.
- **Pre-Start Lobby Card (`InterviewLobby.tsx`):** Shown inside the room above/overlaying the locked workspace while `type === "interview" && status === "open"`:
  - Role badge (`Interviewer` / `Candidate`), Problem title/difficulty (no hidden tests), Time limit (`HH:MM:SS` formatted when `>= 60 min`, e.g., `01:00:00`), `Ready` toggle button for candidate (`data-testid="candidate-ready-toggle"`), `Start Interview` button for interviewer (`data-testid="start-interview-button"`, disabled until `candidateReady === true`).
- **Header Timer Pill (`InterviewTimerPill.tsx`):** Uses server offset (`clientReceivedAt - Date.parse(serverNow)`) so two browsers with skewed system clocks stay within `< 1 s`. Format: `MM:SS` under 60 min, **`HH:MM:SS` at `>= 60 min`** (closes Phase 1 baseline note!). Urgent visual warning at `<= 5 min` (`--warning`) and `<= 1 min` (`--destructive-text`), never color alone (adds clock/alert icon + `aria-live="polite"` milestones at 5m, 1m, 0m). Interviewer popover/controls: `Pause`/`Resume`, `+5 min` / `+15 min`.
- **Interviewer Controls (compact toolbar/menu in room header):** `Candidate can edit` toggle (`INT-7`), `Autocomplete` toggle (`UIX-9`, **visible as a status pill to both** e.g. `Autocomplete: Off` in `EditorStatusBar`).
- **`CodeEditor.tsx` (`UIX-9`):** Dynamically updates Monaco options via `editor.updateOptions(...)` (never remounting!):
  - `autocompleteEnabled: true`: `quickSuggestions: true`, `suggestOnTriggerCharacters: true`, `parameterHints: { enabled: true }`
  - `autocompleteEnabled: false`: `quickSuggestions: false`, `suggestOnTriggerCharacters: false`, `parameterHints: { enabled: false }`, `wordBasedSuggestions: "off"` — AND blocks `Ctrl+Space` suggestion trigger for candidate (interviewer keeps personal preference or mirrors clearly — follow PRD `UIX-9`: *"in an interview room the interviewer can switch them off for the candidate, and the setting is visible to both"*).
- **`360 px` mobile:** Lobby stacks cleanly vertically; timer pill fits inside the responsive header without overlapping `Dashboard`/language badge.

**Edge Cases & Security Invariants:**
- **Clock skew (`INT-3`):** Playwright test injects `+10 min` system clock skew (or mocks `Date.now()`) on Browser B → displayed timers still match Browser A within `<= 1 s`!
- **Concurrent Start / Dual Candidate / 3rd Joiner:** Under `roomMutationBarrier`, two guests joining an empty interview room simultaneously result in **exactly one** `candidate` and **one `409 INTERVIEW_ROOM_FULL`** rejection (never 2 candidates or 3 participants unless Decision `C-9` enables observers).
- **No duplicate starter code on simultaneous connect:** Both interviewer and candidate connecting simultaneously on a freshly created interview room load the server-seeded `seq: 0` `doc_snapshots` state containing exactly **1** copy of `starterCode[language]`.
- **Candidate bypass attempt:** Attempting to send Yjs binary frames or `POST /interview/start` or `PATCH /interview/settings` as candidate returns `403` / silently rejected read-only update.
- **Pause while timer approaches 0:** Atomic conditional update (`status: "live", timerState: "running", timerEndsAt: { $gt: now }`) prevents negative remaining ms or resurrecting an expired session.
- **Server restart during live interview:** On boot, hydrate active `live` interview timers from MongoDB (`status: "live"`) so auto-expiry still fires cleanly.
- **Practice rooms 100% untouched:** `CreateRoomDialog` defaults to `Practice`; practice rooms have `autocompleteEnabled: true` and show no lobby/timer.

**Exact File Touchlist:**
- `[NEW]` `packages/shared/src/interview/index.ts` (Zod schemas, `computeRemainingMs`, `formatTimerLabel`)
- `[MOD]` `packages/shared/src/index.ts`
- `[MOD]` `packages/shared/src/events/index.ts`
- `[MOD]` `apps/server/src/models/rooms.ts`
- `[MOD]` `apps/server/src/repos/roomRepo.ts`
- `[MOD]` `apps/server/src/repos/roomMemberRepo.ts` (atomic single-candidate role assignment)
- `[MOD]` `apps/server/src/routes/rooms.ts` (unlock `type: "interview"`, add lobby/start/timer/settings routes, allow `interviewer` on `/end`)
- `[MOD]` `apps/server/src/sync/syncRegistry.ts` & `apps/server/src/sync/hocuspocus.ts` (dynamic `readOnly` enforcement)
- `[NEW]` `apps/server/src/services/interviewTimerService.ts` (in-memory active map + boot recovery + auto-end)
- `[MOD]` `apps/server/src/index.ts` (start/stop timer sweeper cleanly)
- `[MOD]` `apps/server/src/events/roomEvents.ts`
- `[MOD]` `apps/web/src/config/features.ts` (`interviewMode: true`)
- `[MOD]` `apps/web/src/components/CreateRoomDialog.tsx`
- `[NEW]` `apps/web/src/components/workspace/InterviewLobby.tsx`
- `[NEW]` `apps/web/src/components/workspace/InterviewTimerPill.tsx`
- `[MOD]` `apps/web/src/components/workspace/EditorStatusBar.tsx` (`Autocomplete: On/Off` badge)
- `[MOD]` `apps/web/src/components/CodeEditor.tsx` (dynamic `autocompleteEnabled` options)
- `[MOD]` `apps/web/src/pages/RoomPage.tsx`
- `[NEW]` `apps/server/src/__tests__/interview/interviewLifecycle.test.ts`
- `[NEW]` `test/e2e/interview-lifecycle.spec.ts`
- `[NEW]` `docs/notes/t20-interview-lifecycle.md`

**AGENT PROMPT**

```text
TASK T20: Interview mode lifecycle, lobby, server-authoritative timer, editor locking,
and UIX-9 autocomplete toggle. Read docs/PRD.md sections 6.8 (UIX-9), 7.1 (INT-1..3, 7, 8),
13.1, 13.2, and 13.3. Follow docs/PHASE2-TASKS.md section T20 exactly.
1. Unlock type: "interview" in POST /api/v1/rooms (keep "practice" default & untouched).
   Creator gets role "interviewer" (also room owner); first joiner gets "candidate"; any
   3rd+ joiner gets 409 INTERVIEW_ROOM_FULL atomically under roomMutationBarrier (strict
   INT-1 max 2 participants; see Decision C-9). Seed starterCode[language] server-side into
   doc_snapshots (seq: 0) at creation so simultaneous clients never duplicate starter code.
2. Add lobby Ready toggle + Start (409 CANDIDATE_NOT_READY if unready), server-authoritative
   timer (pause/resume/extend, HH:MM:SS past 59m, in-memory active sweeper + boot recovery,
   auto-end on expiry), and PATCH /interview/settings (candidateCanEdit, autocompleteEnabled).
3. Enforce candidate read-only in Hocuspocus server-side before Start, while locked, and
   after End (< 1s revocation via syncRegistry).
4. Wire CreateRoomDialog, InterviewLobby, InterviewTimerPill (server-offset clock math),
   EditorStatusBar Autocomplete pill, and CodeEditor dynamic autocomplete options.
5. Add unit, integration (incl. concurrent dual-candidate join & unauthorized Yjs write),
   and Playwright E2E (incl. clock-skew <= 1s proof and 360px layout + axe check).
```

**REVIEW THE PLAN**
1. Are `practice` rooms byte-for-byte unchanged in default behavior?
2. Is `timerEndsAt` persisted in MongoDB (surviving restart) while the 1s sweeper avoids Atlas polling when 0 interview rooms are live?
3. Can a candidate ever bypass `candidateCanEdit: false` or pre-start lock by modifying browser JS? (**Must be NO.**)
4. Does `timer:sync` handle skewed browser clocks (`serverNow` offset)?

**CHECK**
1. Standard commands (`format:check`, `lint`, `typecheck`, `test`, `build`, `perf:budget`) all pass.
2. `interviewLifecycle.test.ts` proves: strict atomic 1-interviewer / 1-candidate cap (3rd joiner = `409 INTERVIEW_ROOM_FULL`), server-seeded `seq: 0` `starterCode` appears exactly once on concurrent connect, `409 CANDIDATE_NOT_READY`, `403` on candidate start/pause/extend/settings, Hocuspocus rejects candidate update before Start & when locked & after End, auto-end fires at expiry.
3. `interview-lifecycle.spec.ts` proves: create Interview → candidate sees locked editor + Ready → interviewer Start unlocks → timers match `<= 1 s` across skewed clocks → Pause/Extend → toggle `Autocomplete: Off` (`Ctrl+Space` suppressed for candidate, badge visible to both) → End locks both read-only → `0` axe violations + `360 px` zero overflow.

**IF IT FAILS**
- Timer jumps back after browser tab sleeps: compute remaining time strictly from `timerEndsAt - (Date.now() + serverOffsetMs)`, never decrementing a `count -= 1` state counter!
- `Ctrl+Space` still pops suggestions when `autocompleteEnabled: false`: guard Monaco's `editor.action.triggerSuggest` keybinding inside `CodeEditor.tsx` when `isAutocompleteDisabled`.
- `RoomPage.tsx` `perf:budget` exceeds `480 KiB`: lazy-load `InterviewLobby` / `InterviewTimerPill` when `room.type === "interview"`.

**DONE WHEN:** Full interview lifecycle (`INT-1..3`, `INT-7..8`, `UIX-9`) works end-to-end with server-enforced locks and `< 1 s` timer agreement. **COMMIT:** `feat(server,web): interview lifecycle, lobby, server timer, locking, UIX-9`. **SEND ME:** `interviewLifecycle.test.ts` output + screenshot of Lobby and Live Timer + `Autocomplete: Off` badge.

---

## T21. Problem panel, custom problems & judge results UI

**Branch:** `task/T21-problem-judge-ui`  
**PRD IDs:** `INT-4`, `INT-6` (UI), `PB-2` (picker UI), `PB-4`  
**Depends on:** `T19`, `T20`.  
**Security-sensitive:** **Yes** (Markdown XSS under strict CSP `script-src 'self'`, custom problem test size caps, candidate UI hidden-test stripping).

**Goal & User-Visible Outcome:** Replace `ProblemPlaceholderPanel.tsx` with a real Problem Panel showing Markdown statements, constraints, visible samples, and bank/custom problem picker (`PB-2`), allow interviewers/users to author private custom problems with size-validated tests (`PB-4`), and add the `Submit` button + Judge Results tab inside `TerminalConsole` showing candidate-safe verdict categories/counts vs full interviewer I/O details (`INT-6`).

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.1 & §7.2):**
- `INT-4` (P0): *"Statement, constraints and sample cases render in a side panel with Markdown formatting; visible to both"*
- `INT-6` (P0 UI): *"Submit runs the code against all tests in the sandbox; the candidate sees only passed count and verdict category per test; the interviewer sees input, expected output and actual output"*
- `PB-2` (P1 picker UI): *"Each problem is tagged easy, medium or hard and by topic; the picker can filter"*
- `PB-4` (P1): *"An interviewer can paste their own statement and add tests (input and expected output); custom tests are validated for size limits"*

**Prerequisites & Existing Seams Extended:**
- `apps/web/src/components/workspace/ProblemPlaceholderPanel.tsx` (`data-testid="problem-panel"`, replaced cleanly while preserving collapse/expand/resize hooks & `data-testid="problem-panel"`).
- `apps/web/src/components/workspace/TerminalConsole.tsx` (add `Results` / `Submissions` tab alongside `Output`, `Errors`, `Input`).
- `apps/web/src/pages/RoomPage.tsx` (auto-open Problem Panel on desktop when an interview room has a `problemId` attached, while respecting manual collapse).
- `apps/server/src/index.ts` (route-scoped `express.json({ limit: "256kb", inflate: false })` on `POST /api/v1/problems`, keeping global `100 KB` cap unchanged on every other route).
- `apps/server/src/routes/problems.ts` (add `POST /api/v1/problems` and `DELETE /api/v1/problems/:id` for custom problems).
- `apps/server/src/routes/rooms.ts` (add `PATCH /api/v1/rooms/:slug/problem` so interviewer can attach/swap a problem before `Start`!).
- `apps/server/src/repos/docSnapshotRepo.ts` & `apps/server/src/sync/persistence.ts` (atomic `starterCode[language]` seeding helper reused from `T20`).

**Data Model / Schema Changes:**
- Reuses `problems` and `problem_tests` from `T18` (`ownerId: req.principal.id`, `visibility: "private"`, `source: "custom"`, `license: "user-owned"`).
- **Custom problem limits (strictly enforced by Zod `.strict()`):**
  - `title`: 3–120 chars; `statementMd`: `<= 16 KiB`; `constraintsMd`: `<= 4 KiB`
  - `tests`: min `1`, max `25` tests total; per-test `input` `<= 16 KiB`, `expected` `<= 16 KiB`; total combined test bytes `<= 128 KiB` per problem; max `20` custom problems per user (Atlas free-tier guard!).
  - `isHidden`: boolean per test (must have `>= 1` visible sample OR explicitly mark `samples` separately; default first 2 tests visible if user omits flags).
- No new collection required.

**API / Socket.IO / Yjs Contract:**
- `POST /api/v1/problems` (`requireUser`, rate limited `20/hr`, CSRF protected):
  - **Body size parser (fixes `T01` `100 KB` global limit mismatch):** Register a route-scoped `express.json({ limit: "256kb", inflate: false })` specifically for `POST /api/v1/problems` **before** the global `app.use(express.json({ limit: "100kb", inflate: false }))` in `apps/server/src/index.ts:100` (Express skips re-parsing when `req._body` is already set; every other route keeps the strict `100 KB` limit!). Without this, `128 KiB` custom tests + `16 KiB` statement + JSON escaping would falsely hit `413 Payload Too Large`.
  - Creates custom problem + `problem_tests` atomically (deletes `problems` doc on `problem_tests` write failure if non-replica-set MongoDB). Returns `201 ProblemDetailDto` (**without** hidden test contents in GET list; creator can verify count).
- `DELETE /api/v1/problems/:id` (`requireUser`, owner-only `404` otherwise): deletes custom problem + its `problem_tests`.
- `PATCH /api/v1/rooms/:slug/problem` (`interviewer` in `open` interview OR `owner` in `open` practice): `{ problemId: string | null }`, validates bank or caller-owned custom problem (cannot attach another user's private problem — `404`!). **Atomic `starterCode` seeding:** while `status === "open"` and the room document is unmodified (no user `doc_updates`, or current text is empty / matches the previous problem's untouched starter code), replace `doc_snapshots` `seq: 0` (and reset loaded unmodified Yjs doc if open) with the new problem's `starterCode[language]` server-side — never overwriting user edits and never letting two simultaneous clients duplicate starter code! Broadcasts `room:problem_changed` (no hidden tests).
- Consumes `POST /api/v1/rooms/:slug/submit`, `GET /api/v1/rooms/:slug/submissions`, `submit:result` from `T19`.

**UI / UX & Layout Spec:**
- **Zero-dependency safe Markdown renderer (`apps/web/src/lib/safeMarkdown.tsx`)** *(recommended default — see Appendix C, Decision C-2)*: renders headings (`#`–`###`), paragraphs, fenced code blocks, inline `` `code` ``, bold/italic, ordered/unordered lists, and safe `https://` links **strictly as React JSX elements** — zero `dangerouslySetInnerHTML`, zero raw HTML passthrough, zero new npm deps, zero CSP issues, tiny bundle impact (`~3 KiB`)! Rejects `javascript:` / `data:` URLs.
- **`ProblemPanel.tsx` (`data-testid="problem-panel"`, lazy-loaded):**
  - Header: title, Difficulty pill (`Easy`/`Medium`/`Hard` with WCAG AA semantic tokens + text label, never color alone), topic chips, `Change` button (interviewer/owner when `open`), Collapse button.
  - Body: scrollable Markdown statement, Constraints section, copyable Sample Cases (`Sample 1`, `Sample 2` with `Input` / `Expected` / `Use as stdin` quick button!).
  - Footer notice when `hiddenTestCount > 0`: `"Includes N hidden test cases graded on Submit."`
- **`ProblemPickerModal.tsx` (lazy-loaded):** Search input, Difficulty filter pills, Topic dropdown, `Bank` / `My Custom` tabs, `Create Custom Problem` button opening **`CustomProblemForm.tsx`** (title, difficulty, topics, Markdown preview tab, dynamic test-case rows with `Hidden` checkbox and live byte-size meter showing `XX / 128 KiB`).
- **`TerminalConsole.tsx` (`Submit` & `Results` tab):**
  - `Submit` button (`data-testid="submit-code-button"`, distinct from `Run`, visible when `room.problemId` is set, disabled when viewer / pre-start / ended).
  - `Results` tab (`data-testid="judge-results-tab"`): auto-focuses + auto-expands console on submit. Shows overall verdict badge (`Accepted` / `Wrong Answer` / etc.), `X / Y passed`, elapsed time, and per-test cards:
    - **Candidate view:** Visible samples show `Input` / `Expected` / `Actual`. Hidden tests render **locked rows** (`Hidden test #3 · Passed`, `Hidden test #4 · Wrong Answer`) — zero I/O text, zero diff leak.
    - **Interviewer view:** Expandable rows for BOTH visible and hidden tests showing `Input`, `Expected`, `Actual`, `Stderr` (with clear `"Hidden from candidate"` badge!).
  - Recent submission history strip (`last 10` per room).
- **`360 px` mobile:** `Problem` sits cleanly as a tab alongside `Editor` / `Console` / `People` / `Chat` (`hidden` CSS toggle never unmounts Monaco!).

**Edge Cases & Security Invariants:**
- **XSS test payload in Markdown:** `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `[click](javascript:alert(1))` render as inert literal text / stripped link (`0` script execution, `0` CSP violations).
- **Custom test limit bypass:** Attempting `26` tests, `17 KiB` single input, or `129 KiB` total bytes returns `400 VALIDATION_ERROR`.
- **Cross-user custom problem theft:** User B cannot read or attach User A's private custom problem (`404`).
- **Auto-reset `Use as stdin` safety:** Clicking `Use as stdin` populates only the local Console Input box (never mutating Yjs shared code).

**Exact File Touchlist:**
- `[NEW]` `apps/web/src/lib/safeMarkdown.tsx`
- `[NEW]` `apps/web/src/components/workspace/ProblemPanel.tsx`
- `[NEW]` `apps/web/src/components/workspace/ProblemPickerModal.tsx`
- `[NEW]` `apps/web/src/components/workspace/CustomProblemForm.tsx`
- `[NEW]` `apps/web/src/components/workspace/JudgeResultsView.tsx`
- `[MOD]` `apps/web/src/components/workspace/ProblemPlaceholderPanel.tsx` (re-export or swap usage in `RoomPage.tsx`)
- `[MOD]` `apps/web/src/components/workspace/TerminalConsole.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx`
- `[MOD]` `apps/server/src/index.ts` (route-scoped `256kb` JSON parser for `POST /api/v1/problems` ahead of global `100kb`)
- `[MOD]` `apps/server/src/routes/problems.ts`
- `[MOD]` `apps/server/src/routes/rooms.ts` (`PATCH /:slug/problem` + unmodified `seq: 0` `starterCode` re-seed)
- `[MOD]` `packages/shared/src/problems/index.ts`
- `[MOD]` `apps/server/src/__tests__/problems/problemsApi.test.ts` (add `PB-4` tests)
- `[NEW]` `apps/web/src/lib/__tests__/safeMarkdown.test.tsx`
- `[NEW]` `apps/web/src/components/__tests__/JudgeResultsView.test.tsx`
- `[NEW]` `test/e2e/problem-and-judge.spec.ts` (includes Playwright network-interception `INT-5` audit!)
- `[NEW]` `docs/notes/t21-problem-judge-ui.md`

**AGENT PROMPT**

```text
TASK T21: Problem panel, bank picker, custom problems (PB-4), and Judge Results UI (INT-6).
Read docs/PRD.md sections 7.1 (INT-4, INT-5, INT-6) and 7.2 (PB-2, PB-4).
Follow docs/PHASE2-TASKS.md section T21 exactly.
1. Add POST /api/v1/problems (route-scoped express.json({ limit: "256kb", inflate: false })
   registered before global 100kb parser in apps/server/src/index.ts; size caps: <= 25 tests,
   <= 16 KiB/field, <= 128 KiB total, max 20/user) + DELETE /api/v1/problems/:id +
   PATCH /api/v1/rooms/:slug/problem (atomically seeding starterCode[language] into
   doc_snapshots seq: 0 only when status === "open" and document is unmodified).
2. Build a zero-dependency React JSX Markdown renderer (apps/web/src/lib/safeMarkdown.tsx)
   with zero dangerouslySetInnerHTML and strict https-only link sanitization.
3. Replace ProblemPlaceholderPanel with lazy-loaded ProblemPanel, ProblemPickerModal
   (difficulty/topic/search filters + Bank vs My Custom tabs), and CustomProblemForm.
4. Add Submit button and Results tab in TerminalConsole using JudgeResultsView (candidate
   sees verdict category + counts only for hidden tests; interviewer sees input/expected/
   actual with "Hidden from candidate" badge).
5. Write safeMarkdown XSS tests, PB-4 limit tests, and Playwright E2E intercepting ALL
   HTTP + WS frames on the candidate browser to verify zero hidden test leakage.
```

**REVIEW THE PLAN**
1. Is `safeMarkdown.tsx` 100% free of `dangerouslySetInnerHTML`, `innerHTML`, and `eval`?
2. Does `npm run perf:budget` remain comfortably below `480 KiB` `roomNonEditorDeltaJs`?
3. Are custom problems strictly private to their owner (`404` for everyone else)?
4. Are visible sample tests clickable (`Use as stdin`) while hidden tests never render I/O on candidate UI?

**CHECK**
1. All standard commands pass (`format:check`, `lint`, `typecheck`, `test`, `build`, `perf:budget`).
2. `safeMarkdown.test.tsx` proves XSS vectors render inertly; `0` CSP violations in Chromium; `problemsApi.test.ts` proves a valid `~128 KiB` custom-test + `16 KiB` statement payload succeeds (`201`, NOT `413`) while other routes remain capped at `100 KB`, and swapping problems on an unmodified `open` room atomically updates `starterCode` once without duplicating or clobbering edited code.
3. `problem-and-judge.spec.ts` passes: filter picker by `medium` + `arrays`, create custom problem with a hidden canary `"HIDDEN_CANARY_42"`, attach to interview room, candidate submits solution (both failing and passing), **Playwright asserts zero HTTP responses AND zero Socket.IO/WS frames in candidate context contain `"HIDDEN_CANARY_42"`**, interviewer sees full I/O for hidden test, `0` axe violations, `360 px` zero overflow.

**IF IT FAILS**
- Hidden test leaks in `GET /api/v1/rooms/:slug` or `POST /problems`: inspect exact serialized payload; always pass through `Zod .strict()` DTO mappers (`toProblemDetailDto`, `toSubmissionCandidateDto`).
- Problem panel cramped at `1024 px`: verify `minSize="18%"` and scrollable Markdown container (`min-h-0 overflow-y-auto`).

**DONE WHEN:** Markdown problem panel, filter picker, custom problems, and Submit/Judge UI work cleanly across desktop & `360 px` with verified zero hidden-test leakage on wire. **COMMIT:** `feat(web,server): problem panel, custom problems, submit & judge UI`. **SEND ME:** `problem-and-judge.spec.ts` output + screenshots of Candidate vs Interviewer `Results` view.

---

## T22. Follow mode

**Branch:** `task/T22-follow-mode`  
**PRD IDs:** `FM-1`, `FM-2`, `FM-3`  
**Depends on:** `T20` (can be built in parallel conceptually after `T20`, merged sequentially).  
**Security-sensitive:** Low (client-side awareness viewport sync + notification-only Socket.IO events).

**Goal & User-Visible Outcome:** Clicking any online participant's name in `MembersPanel` makes your editor smoothly track their cursor line and viewport scroll within `300 ms`; scrolling or clicking manually inside the editor immediately stops following with a brief dismissible notice; the followed participant sees a subtle badge indicating someone is following them.

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.5):**
- `FM-1` (P1): *"Clicking a participant's name makes the local view track their cursor and scroll position within 300 ms"*
- `FM-2` (P1): *"Scrolling or clicking in the editor stops following and shows a brief notice"*
- `FM-3` (P1): *"The followed user sees a small indicator that someone is following them"*

**Prerequisites & Existing Seams Extended:**
- `apps/web/src/components/workspace/MembersPanel.tsx` (participant click handler & `"Follow"` / `"Following"` / `"followed by N"` badges).
- `apps/web/src/components/CollaborativeEditor.tsx` & `apps/web/src/components/CodeEditor.tsx` (publish local `viewportTopLine` via Yjs awareness throttled at `100 ms`; expose `scrollToLine` & manual scroll/mouse/key exit detection).
- `apps/server/src/events/roomEvents.ts` (add notification-only `follow:start` and `follow:stop` events matching PRD §13.3).
- `apps/web/src/components/workspace/EditorStatusBar.tsx` (small `"Following <Name>"` pill with `Stop` button + `"Followed by <Name>"` indicator).

**Data Model / Schema Changes:**
- **Zero MongoDB collections or fields!** Follow state is ephemeral (Yjs awareness + in-memory Socket.IO relay only).

**API / Socket.IO / Yjs Contract:**
- **Yjs awareness extension** (ephemeral, never persisted):
  - `viewportTopLine?: number` (1-indexed integer, updated on scroll throttled `<= 10 Hz` / `100 ms` leading+trailing).
  - Existing `cursor` field continues carrying cursor position.
- **Socket.IO events (`PRD §13.3`, `packages/shared/src/events/index.ts`):**
  - Client → Server (with ack, `requireRoomAuth: true`, rate-limited `10/10s`):
    - `follow:start`: `{ roomId, targetMemberId }` (validates target is active member in same room and `targetMemberId !== caller.memberId`).
    - `follow:stop`: `{ roomId, targetMemberId }`.
  - Server → Target participant's sockets ONLY:
    - `follow:updated`: `{ roomId, followerMemberId, followerName, active: boolean }`.
  - Disconnect cleanup: when a follower socket disconnects, clear their active follow entry from an in-memory `Map<roomId, Map<followerSocketId, targetMemberId>>` and notify the target (`active: false`) so stale `"Someone is following you"` badges never get stuck!

**UI / UX & Layout Spec:**
- Clicking an online other participant row in `MembersPanel` toggles follow (`aria-pressed`, keyboard `Enter`/`Space` accessible).
- While following:
  - Programmatic scroll calls set a short `isProgrammaticScrollRef` guard (`120 ms`) so our own `revealLineTop` / `setScrollTop` does NOT trigger `FM-2` exit!
  - Real user interaction (`onMouseDown`, `onKeyDown` navigation/edit, wheel/pointer scroll while not guarded) immediately stops following, emits `follow:stop`, and displays a polite, non-blocking pill/toast `"Stopped following <Name>"` (`3 s` auto-dismiss, respects `prefers-reduced-motion`).
  - Smooth reveal honoring `prefers-reduced-motion`: instant jump if reduced motion is enabled, `ScrollType.Smooth` otherwise; update arrival latency target **`<= 300 ms`** (`FM-1`).
- **Followed indicator (`FM-3`):** Subtle pill in `EditorStatusBar` & `MembersPanel` (`Eye` icon from `lucide-react` + `"<Name> is following you"` or `"2 following you"`, semantic `--primary` tokens, accessible `aria-label`).

**Edge Cases & Security Invariants:**
- **Followed user disconnects / goes offline:** Automatically stop following with polite notice (`"<Name> left"`).
- **Self-follow blocked:** Server and UI reject following yourself.
- **No recursive follow loop / infinite scroll fight:** Client never alters remote viewport; only local viewport moves.
- **Guest with same display name:** Tracked strictly by `memberId` / `clientId`, never display name.
- **Tab hidden/mobile tab switch (`< 1024 px`):** Pausing programmatic scroll while `Editor` tab is hidden is fine; calling `editor.layout()` + snapping to target line when returning to `Editor`.
- **Zero shared state mutation:** Follow mode never changes Yjs document text or personal `UserSettings`.

**Exact File Touchlist:**
- `[MOD]` `packages/shared/src/events/index.ts` (add `follow:start`, `follow:stop`, `follow:updated`)
- `[MOD]` `apps/server/src/events/roomEvents.ts` (relay + disconnect cleanup)
- `[NEW]` `apps/web/src/hooks/useFollowMode.ts`
- `[MOD]` `apps/web/src/components/workspace/MembersPanel.tsx`
- `[MOD]` `apps/web/src/components/workspace/EditorStatusBar.tsx`
- `[MOD]` `apps/web/src/components/CollaborativeEditor.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx`
- `[NEW]` `apps/server/src/__tests__/events/followMode.test.ts`
- `[NEW]` `apps/web/src/hooks/__tests__/useFollowMode.test.ts`
- `[NEW]` `test/e2e/follow-mode.spec.ts`
- `[NEW]` `docs/notes/t22-follow-mode.md`

**AGENT PROMPT**

```text
TASK T22: Follow mode (FM-1, FM-2, FM-3). Read docs/PRD.md sections 7.5 and 13.3.
Follow docs/PHASE2-TASKS.md section T22 exactly.
1. Add notification-only Socket.IO events follow:start, follow:stop, and follow:updated
   (target sockets only; reject self-follow; clean up stale followers on disconnect).
2. Publish throttled (100 ms) local viewportTopLine in Yjs awareness (never persisted).
3. Add useFollowMode hook tracking target's cursor & viewport within 300 ms, using a
   programmatic-scroll guard so auto-scroll never exits itself while real user wheel/click/
   keypress immediately stops following and shows a brief notice.
4. Wire click/Enter toggle on MembersPanel rows + "Following <Name>" / "<Name> is following
   you" badges in EditorStatusBar (semantic tokens, prefers-reduced-motion aware).
5. Write server event tests, hook unit tests, and 2-browser Playwright E2E verifying <= 300ms
   tracking, manual scroll exit notice, and followed indicator appearing + clearing.
```

**REVIEW THE PLAN**
1. Is follow state 100% ephemeral (zero Mongo writes)?
2. Does `isProgrammaticScrollRef` prevent self-cancelling loops on `Smooth` scroll?
3. Are stale follower indicators cleared on disconnect/tab close?

**CHECK**
1. All standard commands pass.
2. `followMode.test.ts` verifies self-follow rejected, cross-room rejected, target receives `follow:updated`, disconnect clears indicator.
3. `follow-mode.spec.ts` (2 Chromium contexts with 120-line file; remember to expand `members-panel` if collapsed!): click User A in User B's `MembersPanel` → User A scrolls to line 90 → User B arrives at line 90 within `300 ms` + User A sees indicator → User B manually scrolls up → stops following + notice visible + User A indicator clears. `0` axe violations.

**IF IT FAILS**
- Smooth scroll triggers `FM-2` manual exit: switch exit listener from raw `onDidScrollChange` to `wheel` / `mousedown` / `touchmove` / keyboard navigation (`pointerdown`/`wheel` never fire for programmatic `setScrollTop`).
- Indicator doesn't appear on User A: verify `useRoomSocket` subscribed to `follow:updated` and target `memberId` matches `presenceTracker`.

**DONE WHEN:** Follow tracks within `300 ms`, exits cleanly on manual interaction, and displays/clears target indicator reliably. **COMMIT:** `feat(web,server): follow mode awareness tracking and indicators`. **SEND ME:** `follow-mode.spec.ts` output + screenshot showing both Follow badges.

---

## T23. Authorship attribution engine, tooltip, legend & breakdown

**Branch:** `task/T23-authorship`  
**PRD IDs:** `ATTR-1`, `ATTR-2`, `ATTR-3`, `ATTR-4`, `ATTR-5` (shared calc + read-only gutter component), `ATTR-7`, `ATTR-8`  
**Depends on:** `T20`.  
**Security-sensitive:** **Yes** (`ATTR-1` server-trusted `client_map` mapping — browser cannot forge authorship).

**Goal & User-Visible Outcome:** Show accurately **who wrote every character and line** of the shared code, both live in Monaco (`Show authors` toggle persisted per user, hover/keyboard tooltip within `200 ms`, Okabe-Ito legend with initials) and via a verified character/line contribution breakdown calculation reused by the Summary Page (`T25`) and Replay (`T24`).

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.6):**
- `ATTR-1` (P0): *"The server maps every sync connection's Yjs client ID to the authenticated user or guest and stores it (client_map in section 12); a browser that claims another identity or client ID cannot change attribution, proven by a test"*
- `ATTR-2` (P0): *"A toggle tints each participant's text in their color and shows their initial in the gutter; with 3 users each typing a separate block, every block shows the correct author in an automated check; the choice persists per user"*
- `ATTR-3` (P0): *"Hovering or focusing text shows the author's name in a tooltip within 200 ms; also reachable by keyboard"*
- `ATTR-4` (P1): *"A legend lists each participant with their color; colors come from a color-blind-safe palette and are always paired with initials, never color alone"*
- `ATTR-5` (P0): *"The summary shows each author's share of the final characters and lines (shares sum to 100% within 1 point) and a per-line author column on the read-only final code, verified against a reference calculation"*
- `ATTR-7` (P1): *"Pasted text counts for the person who pasted; automatic formatting counts for the person who triggered it; the help text states both rules"*
- `ATTR-8` (P0): *"One user with two tabs, or after a reconnect, is one author with one color; two guests with the same display name stay separate authors"*

**Prerequisites & Existing Seams Extended:**
- `apps/server/src/models/client_map.ts` & `apps/server/src/repos/clientMapRepo.ts` (already exists with unique `{ roomId: 1, clientId: 1 }`; lines 39, 59, 79 emit `"Conflicting Yjs clientId claim detected; retaining original author attribution"` — **investigate and harden**).
- `apps/server/src/sync/hocuspocus.ts` (lines 718–731 & 810–820 already register `clientId` on connect/update — **verify forgery defense** when a malicious socket tries sending an update claiming another connection's `clientId` or embedding a fake `awareness.user.memberId`!).
- `apps/web/src/hooks/useLiveChangeIndicators.ts` (reuse its `Y.createRelativePositionFromTypeIndex` pattern and `PARTICIPANT_PALETTE` / `getReadableForeground` from `@pairprep/shared`).
- `packages/shared/src/settings/index.ts` (add `editor.showAuthors: z.boolean().default(false)` keeping `USER_SETTINGS_VERSION = 1` + field-by-field `mergeUserSettings()` compatibility!).
- `apps/web/src/components/workspace/EditorStatusBar.tsx` / `CollaborativeEditor.tsx` (`Show authors` toggle + help tooltip stating `ATTR-7` paste/format rules).

**Known Phase 1 Log Noise to Fix (`clientMapRepo.ts:39,59,79`):**
- Diagnose why `"Conflicting Yjs clientId claim detected"` appeared in live/test logs:
  - Normal reconnects create a fresh `Y.Doc` with a new random 32-bit `clientID` — zero conflict.
  - Conflicts happen when (a) a client explicitly reuses a cached `clientID`, (b) Hocuspocus's `meta.from` replays an existing update originated by User A through User B's connection during `SyncStep2` catch-up (false positive warning when User B syncs historical items written by User A!), or (c) an attacker attempts to forge User A's `clientID`.
  - **Fix in `hocuspocus.ts`:** Distinguish *new* updates (`beforeState` → `afterState` delta belonging to the sending socket) from *already-known* historical `clientId` entries during initial `SyncStep2` sync! Keep strict first-claim-wins in `clientMapRepo.ts`, **reject/quarantine** forged new items using a server-checked `clientId` claim map per connection, and emit a structured `security_event` log only on actual unauthorized forgery attempts (silencing false-positive `SyncStep2` noise).

**Data Model / Schema Changes:**
- **Existing `client_map`:** `{ roomId, clientId, actorId, connectedAt }` (unique `{ roomId: 1, clientId: 1 }`). Add no breaking fields; keep `client_map` rows alive until `roomRepo.deleteRoom()` (PRD §12).
- **`UserSettings` (`packages/shared/src/settings/index.ts`):** Add `editor.showAuthors: boolean` (default `false`), keeping `USER_SETTINGS_VERSION = 1` and ensuring T14/T15/T20 MongoDB docs merge cleanly via `mergeUserSettings()`.
- **Shared authorship helper (`packages/shared/src/authorship/index.ts`):**
  - `AuthorshipSegmentSchema`, `AuthorInfoSchema`, `ContributionBreakdownSchema`
  - `computeContributionBreakdown(segments, authors)`: pure deterministic function returning each author's `{ actorId, displayName, color, initial, chars, lines, charPct, linePct }`. Uses largest-remainder rounding so `charPct` sum and `linePct` sum are **always `100` (within `<= 1` point, exact `100.0` rounded to 1 decimal when non-empty)**! Empty doc returns empty/0% cleanly (no `NaN`!).
  - Multi-tab / duplicate-name invariant (`ATTR-8`): group strictly by **`actorId`** (`memberId` — Mongo user ID or guest ID), assigning deterministic color via `getParticipantColor(actorId)` from `@pairprep/shared`'s Okabe-Ito WCAG AA palette. Two guests named `"Alex"` have distinct `guestId`s → distinct `actorId`s, distinct initials/badges (`"A · #1"`, `"A · #2"` or suffix in legend), and separate attribution rows!

**API / Socket.IO / Yjs Contract:**
- `GET /api/v1/rooms/:slug/authorship`
  - **Auth:** active room member (or valid `summary` share token once `T25` ships — pass share-token hook cleanly!).
  - **Response `200`:** `{ authors: Array<{ actorId, displayName, isGuest, color, initial, labelSuffix? }>, clientMap: Record<string, string> }` (maps stringified Yjs `clientId` → server-verified `actorId`; **never** trusts browser `awareness` names/IDs for mapping!). Returns `Cache-Control: no-store`.
- Socket.IO event `authorship:author_joined` (optional lightweight push when a new `clientId` maps in `client_map`, payload `{ roomId, clientId, actorId, displayName, isGuest }`) so live clients learn newly joined tabs/users immediately without polling!
- **Forgery test (`ATTR-1`):** Server tests prove:
  1. Sending an update forged with User A's `clientId` from User B's WebSocket connection **cannot** reassign `client_map[clientId]` away from User A (first-claim-wins + conflict logged / blocked!).
  2. Spoofing `awareness.setLocalStateField("user", { memberId: userA.id, name: "Fake" })` has **zero** effect on `GET /authorship` or `computeContributionBreakdown()`.

**UI / UX & Layout Spec:**
- **New hook `apps/web/src/hooks/useAuthorship.ts`:**
  - Walks the Yjs `Y.Text("code")` linked list (`_start` → `item.right`, skipping deleted items) **only when `showAuthors === true`**, coalescing consecutive non-deleted characters from the same `actorId` (via server `clientMap`) into compact ranges — fast even on 10,000-char files (`< 10 ms` per frame via `requestAnimationFrame` batching!).
  - Handles unknown/unmapped `clientId` gracefully with neutral `"Unknown"` fallback while fetching updated `GET /authorship` once (debounced, never loops!).
- **`Show authors` toggle (`ATTR-2`):** Placed in editor toolbar / `EditorStatusBar` (`data-testid="show-authors-toggle"`, `aria-pressed`), persisted in `UserSettings.editor.showAuthors` (Mongo for signed-in users, `localStorage` for guests) and exposed in Command Palette (`UIX-8`).
- **Tinted ranges & gutter initials (`ATTR-2`):** Subtle background tint (`alpha ~0.16` light / `~0.20` dark via theme-aware CSS tokens so syntax contrast stays readable!) + gutter initial badge (`getReadableForeground(color)`); mixed lines show the dominant line author's initial + `"Mixed"` accessible tooltip.
- **Hover AND Keyboard tooltip (`ATTR-3`):** Registers a lightweight Monaco `HoverProvider` (triggers within `<= 200 ms`) AND updates a polite status region / inline floating readout when the user moves the editor caret (`onDidChangeCursorPosition`) while `showAuthors` is on (so keyboard-only users inspect authorship without a mouse!).
- **Legend & `ATTR-7` Help Text (`ATTR-4`, `ATTR-7`):** Collapsible `Authors` legend strip/popover listing every `actorId` with Okabe-Ito swatch + initial + display name (disambiguating duplicate guest names!) + explicit rule text: *"Pasted text counts for the person who pasted. Auto-formatting counts for the person who triggered it."*
- **Reusable Read-Only Per-Line Code Viewer (`apps/web/src/components/workspace/AuthoredCodeView.tsx`):** Accepts `{ code, lineAuthors, authors }` and renders accessible final code with per-line author column + percentage contribution bars (mounted directly in `T25` Summary Page and verified independently by component tests in `T23`!).

**Edge Cases & Security Invariants:**
- **Deleted text (`PRD §7.6`):** Deleted Yjs items are excluded from live view & final contribution breakdown (`Replay` in `T24` shows history).
- **Same user, 2 tabs + reconnect (`ATTR-8`):** User A opens Tab 1 (`clientId=101`) and Tab 2 (`clientId=202`), reconnects Tab 1 (`clientId=303`) → ALL 3 map to `actorId=userA.id` → **1** legend row, **1** color, **1** combined percentage!
- **Two guests with identical name (`ATTR-8`):** Guest 1 (`"Sam"`, `guestId=g1`) and Guest 2 (`"Sam"`, `guestId=g2`) → **2** distinct legend rows with distinct colors/disambiguators (`Sam (1)`, `Sam (2)`).
- **Paste & format (`ATTR-7`):** Naturally attributed to the pasting/formatting client's Yjs `clientID` — covered by Playwright test + explicit help text.
- **Performance:** When `showAuthors === false`, linked-list walk runs `0` times (zero typing overhead!).

**Exact File Touchlist:**
- `[NEW]` `packages/shared/src/authorship/index.ts`
- `[MOD]` `packages/shared/src/index.ts`
- `[MOD]` `packages/shared/src/settings/index.ts` (`editor.showAuthors`)
- `[MOD]` `apps/server/src/repos/clientMapRepo.ts` & `apps/server/src/sync/hocuspocus.ts` (fix `SyncStep2` conflict noise + strict forgery guard)
- `[MOD]` `apps/server/src/routes/rooms.ts` (add `GET /:slug/authorship`)
- `[MOD]` `packages/shared/src/events/index.ts` (add `authorship:author_joined`)
- `[NEW]` `apps/web/src/hooks/useAuthorship.ts`
- `[NEW]` `apps/web/src/components/workspace/AuthorshipLegend.tsx`
- `[NEW]` `apps/web/src/components/workspace/AuthoredCodeView.tsx`
- `[MOD]` `apps/web/src/components/CollaborativeEditor.tsx` & `apps/web/src/components/workspace/EditorStatusBar.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx` & `apps/web/src/lib/CommandPaletteContext.tsx`
- `[NEW]` `packages/shared/src/__tests__/authorship.test.ts` (reference breakdown calc + `100%` rounding check)
- `[NEW]` `apps/server/src/__tests__/authorship/clientMapSecurity.test.ts` (`ATTR-1` forgery test + `ATTR-8`)
- `[NEW]` `apps/web/src/components/__tests__/AuthoredCodeView.test.tsx`
- `[NEW]` `test/e2e/authorship.spec.ts` (3-user block check, tooltip `<= 200 ms`, persistence, multi-tab & duplicate guest name)
- `[NEW]` `docs/notes/t23-authorship.md`

**AGENT PROMPT**

```text
TASK T23: Authorship attribution engine and UI (ATTR-1..5, ATTR-7, ATTR-8).
Read docs/PRD.md sections 7.6, 12 (client_map), and 19 (Authorship attribution row).
Follow docs/PHASE2-TASKS.md section T23 exactly.
1. Add packages/shared/src/authorship/index.ts with pure computeContributionBreakdown()
   (shares sum to 100% within 1 point via largest-remainder rounding).
2. Add editor.showAuthors (default false) to UserEditorSettingsSchema (version 1, .strict(),
   mergeUserSettings compatible).
3. Audit & harden clientMapRepo.ts + hocuspocus.ts: eliminate false-positive SyncStep2
   conflict logs while strictly enforcing server-trusted first-claim-wins attribution
   against forged clientId or spoofed awareness claims. Expose GET /api/v1/rooms/:slug/authorship.
4. Implement useAuthorship (linked-list walk only when enabled), Show authors toggle,
   gutter initials + color-blind-safe Okabe-Ito legend (disambiguating duplicate guest
   names), hover + keyboard tooltip (<= 200 ms), ATTR-7 help text, and AuthoredCodeView.
5. Prove ATTR-1 forgery fails, ATTR-2 3-user block accuracy, ATTR-5 matches reference math,
   and ATTR-8 same-user multi-tab + duplicate-name guest separation.
```

**REVIEW THE PLAN**
1. Does `GET /authorship` read strictly from `client_map` + `room_members` (never browser awareness)?
2. Are deleted Yjs items excluded from live attribution and `computeContributionBreakdown()`?
3. Does `showAuthors: false` incur zero Yjs linked-list walk cost on keystrokes?
4. Are colors always paired with initials/text (`ATTR-4`, WCAG AA)?

**CHECK**
1. Standard commands pass (`0` Mongoose warnings, `perf:budget` green).
2. `authorship.test.ts` matches hand-computed reference percentages across multi-author + empty + mixed-line cases.
3. `clientMapSecurity.test.ts` proves forged `clientId` update and spoofed `awareness.user.memberId` cannot change attribution.
4. `authorship.spec.ts` (3 browser contexts): each types a distinct block → toggle `Show authors` → all 3 blocks match author color + initial; hover + caret focus shows author within `200 ms`; reload persists toggle; User A with 2 tabs = 1 author/color; 2 guests named `"Sam"` = 2 separate authors; `0` axe violations.

**IF IT FAILS**
- Wrong author right after joining before `GET /authorship` resolves: trigger one debounced refetch on seeing an unknown `clientId` in `Y.Text` linked list.
- Duplicate-initial confusion in legend: append `#1`/`#2` suffix ONLY when two distinct `actorId`s share the same display name.
- Tinted text fails contrast on Light / High-Contrast themes: tune tint alpha per theme polarity via CSS custom property in `apps/web/src/styles/tokens.css`.

**DONE WHEN:** Server-trusted attribution cannot be forged, 3-user blocks match 100%, multi-tab/duplicate-name cases pass, and `AuthoredCodeView` is ready for `T25`. **COMMIT:** `feat(server,web,shared): authorship attribution engine, legend, tooltip, breakdown`. **SEND ME:** `clientMapSecurity.test.ts` output, `authorship.spec.ts` output, and a 3-author screenshot.

---

## T24. Session replay player, event markers, byte-exactness & compaction

**Branch:** `task/T24-session-replay`  
**PRD IDs:** `RP-1`, `RP-2`, `RP-3`, `RP-4`, `RP-5` (auth + deleted room), `RP-6`, `ATTR-6`  
**Depends on:** `T21`, `T23`.  
**Security-sensitive:** **Yes** (`RP-5` access control & deleted-room lockout; bounded Atlas reads; crash-safe `RP-6` compaction).

**Goal & User-Visible Outcome:** Let participants scrub through the full recorded history of any room at `1x`, `2x`, or `4x` speed with timeline markers (`run`, `submit`, `chat`, `join`, `timer`) and live per-author coloring (`ATTR-6`), prove byte-exact equality between the final replay frame and the saved document (`RP-4`), and compact `doc_updates` older than 30 days into crash-safe periodic snapshots inside `archiveJob.ts` (`RP-6`).

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.3 & §7.6):**
- `RP-1` (P0): *"Every document update is stored with a server timestamp and author, in an append-only log"*
- `RP-2` (P0): *"A scrubber, play and pause, and 1x, 2x and 4x speed reproduce the code as it was at any moment"*
- `RP-3` (P1): *"Run, submit, chat and join events appear as markers on the scrubber"*
- `RP-4` (P0): *"The final replay frame equals the saved final document, byte for byte, in an automated test"*
- `RP-5` (P0): *"Only participants (and holders of a share link) can replay; replay of a deleted room is impossible"* *(share-link token auth hook wired cleanly for `T25`)*
- `RP-6` (P1): *"Update logs older than 30 days compact into periodic snapshots to control storage; replay of compacted ranges still works at snapshot granularity"*
- `ATTR-6` (P1): *"During replay, text added at each step is tinted by author and the legend stays visible"*

**Prerequisites & Existing Seams Extended:**
- `apps/server/src/models/doc_updates.ts` & `apps/server/src/repos/docUpdateRepo.ts` (`doc_updates` already append-only with `{ roomId, seq, authorId, ts, update, size }`!).
- `apps/server/src/models/doc_snapshots.ts` & `apps/server/src/repos/docSnapshotRepo.ts` (already `{ roomId, seq, ts, state, text }`).
- `apps/server/src/models/events.ts` & `apps/server/src/repos/eventRepo.ts` (verify `join`, `run`, `submit`, `chat`, `timer` events are consistently recorded — add missing hooks in `roomEvents.ts` / `runs.ts` without storing code/chat secrets!).
- `apps/server/src/services/archiveJob.ts` (add `RP-6` compaction step on the existing daily `24h` interval — zero new daemon!).
- `apps/server/src/sync/persistence.ts` (verify `authorId` recorded per update matches authenticated `actorId`).
- `apps/web/src/config/features.ts` (flip `sessionReplay: true`).
- `apps/web/src/App.tsx` (lazy route `/r/:slug/replay` — zero entry-chunk bloat!).

**Data Model / Schema Changes:**
- **Optional additive index on `doc_updates`:** `{ roomId: 1, ts: 1 }` (speeds up compaction cutoff queries on Atlas without collection scans).
- **Optional additive field on `doc_snapshots`:** `kind?: "periodic" | "final" | "compacted"` (distinguishes compacted checkpoints during replay scrubbing!).
- **Zero unbounded MongoDB documents:** Keep snapshot `state` binary well below `16 MiB` BSON cap (warn & skip/log metric if any anomalous snapshot exceeds `8 MiB`).
- **Append-only guarantee (`RP-1`):** `docUpdateRepo` exposes NO `updateOne` or `deleteOne`; only `compactUpdatesBefore(roomId, maxSeq, cutoffDate)` called exclusively by `archiveJob.ts` AFTER verifying the newly inserted compacted snapshot reads back cleanly!

**API / Socket.IO / Yjs Contract:**
- `GET /api/v1/rooms/:slug/replay`
  - **Auth:** active room member (or `?share=<token>` verified via `T25`'s `summaryShareService` once added — return `404` for deleted rooms and `403` for non-members!).
  - **Query (Zod `.strict()`):** `?afterSeq=<int >= 0>&limit=200` (max `limit=500`, soft byte ceiling `2 MiB` encoded base64 per response).
  - **Response `200`:**
    ```json
    {
      "roomId": "...",
      "roomTitle": "...",
      "language": "python",
      "mode": "raw" | "mixed" | "compacted",
      "baseSnapshot": { "seq": 0, "ts": "...", "stateB64": "..." } | null,
      "compactedSnapshots": [{ "seq": 120, "ts": "...", "stateB64": "..." }],
      "updates": [{ "seq": 121, "ts": "...", "authorId": "...", "updateB64": "..." }],
      "markers": [{ "id": "...", "type": "join|run|submit|chat|timer", "ts": "...", "label": "..." }],
      "authors": [...],
      "clientMap": { "12345": "actorId" },
      "finalTextSha256": "...",
      "hasMore": false,
      "nextAfterSeq": 121
    }
    ```
    *(On `afterSeq > 0` subsequent pages, omit `baseSnapshot`/`markers`/`authors` so pagination stays lean! Zero hidden test inputs/outputs in `markers`!)*
  - **Cache:** `Cache-Control: no-store`.
- **Deleted room check (`RP-5`):** Deleted room returns `404 ROOM_NOT_FOUND` (and `doc_updates`, `doc_snapshots`, `events`, `client_map` are already deleted on `roomRepo.deleteRoom()`).

**UI / UX & Layout Spec:**
- **Lazy-loaded page `apps/web/src/pages/ReplayPage.tsx`** (`/r/:slug/replay`, plus optional `/r/:slug/replay?share=<token>` support in `T25`), linked from ended rooms & room controls menu. **Strictly lazy-loaded** so `entryJs` & `roomNonEditorDeltaJs` stay under `perf:budget`!
- **Lightweight Replay Engine (`apps/web/src/lib/replayEngine.ts`):**
  - Replays Yjs updates incrementally into a dedicated local `Y.Doc` (never connects to Hocuspocus!).
  - Builds sparse client-side checkpoints every `50` updates so scrubbing backwards feels instant (`< 50 ms`) without replaying 10,000 updates from scratch on every drag tick!
  - Respects `mode === "compacted"`: jumps cleanly across compacted snapshots when raw updates older than 30 days are pruned (`RP-6`).
- **Scrubber & Controls:**
  - Range slider scrubber with accessible `aria-label="Replay timeline"`, `aria-valuetext` (timestamp + author).
  - Play/Pause button (`Space` shortcut), Speed selector (`1x`, `2x`, `4x`), Step Back / Forward buttons, elapsed time / total time (`HH:MM:SS`).
  - **Event marker ticks (`RP-3`):** Color- + icon-coded pins on the scrubber bar (`Play` = run, `CheckCircle` = submit, `MessageSquare` = chat, `UserPlus` = join, `Timer` = timer); hovering/focusing a tick displays concise label (`"Run · Completed"`, `"Join · Sam"`); clicking seeks immediately!
- **Attribution in replay (`ATTR-6`):** Renders `AuthoredCodeView` (from `T23`) or read-only Monaco reusing `computeLineAuthors` + persistent `AuthorshipLegend` showing newly added characters tinted in the author's Okabe-Ito color at each step!
- **`360 px` mobile:** Controls wrap cleanly, legend collapses to a horizontal pill strip, `scrollWidth <= innerWidth`.

**Edge Cases & Security Invariants:**
- **Byte-exactness (`RP-4`):** Automated CI test compares `Buffer.from(finalReplayText, "utf8")` vs saved document text byte-for-byte (including Unicode/emojis, CRLF/LF, trailing newline, empty doc, concurrent edits, deletions!).
- **Crash-safe compaction (`RP-6`):** Test injects failure after snapshot creation and before `deleteMany` → zero data loss! Next run completes cleanly; replaying a compacted room produces identical final text and scrubs cleanly across 5-minute snapshot boundaries!
- **Event marker privacy:** `chat` markers store only `{ type: "chat", label: "<Author> sent a message" }` (NO raw chat message bodies in `events` per PRD §12 Rule 4!). `submit` markers contain only `{ verdictSummary, passedTests, totalTests }` (NO hidden inputs/outputs!).
- **No replay of deleted room (`RP-5`):** Returns `404` and renders clean `NotFound` / `Deleted` screen.
- **Large room pagination:** Room with `1,200` updates loads page 1 quickly (`<= 2 MiB`) and pages seamlessly while playback runs.
- **Idle-gap compression:** During playback (`1x`), cap pauses between sparse edits (e.g. offer optional `"Skip idle > 3s"` toggle defaulting on/clearly labeled) while scrubber timeline stays honest to timestamps.

**Exact File Touchlist:**
- `[NEW]` `packages/shared/src/replay/index.ts`
- `[MOD]` `packages/shared/src/index.ts`
- `[MOD]` `apps/server/src/models/doc_updates.ts` (add `{ roomId: 1, ts: 1 }` index)
- `[MOD]` `apps/server/src/models/doc_snapshots.ts` (add `kind`)
- `[MOD]` `apps/server/src/repos/docUpdateRepo.ts` (`getUpdatesPage`, `compactUpdatesBefore`)
- `[MOD]` `apps/server/src/repos/docSnapshotRepo.ts`
- `[NEW]` `apps/server/src/services/replayCompactionService.ts`
- `[MOD]` `apps/server/src/services/archiveJob.ts` (invoke compaction after archive/purge)
- `[MOD]` `apps/server/src/events/roomEvents.ts`, `apps/server/src/routes/runs.ts`, `apps/server/src/routes/rooms.ts` (ensure `join`/`run`/`chat`/`timer` events appended safely)
- `[NEW]` `apps/server/src/routes/replay.ts` (mount `GET /api/v1/rooms/:slug/replay`)
- `[MOD]` `apps/server/src/index.ts`
- `[MOD]` `apps/web/src/config/features.ts` (`sessionReplay: true`)
- `[MOD]` `apps/web/src/App.tsx` (lazy `/r/:slug/replay` route)
- `[NEW]` `apps/web/src/lib/replayEngine.ts`
- `[NEW]` `apps/web/src/pages/ReplayPage.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx` (add `Replay` link in controls/ended banner)
- `[NEW]` `apps/server/src/__tests__/replay/replayExactness.test.ts` (`RP-1`, `RP-4`, `RP-5`, `RP-6`)
- `[NEW]` `apps/web/src/lib/__tests__/replayEngine.test.ts`
- `[NEW]` `test/e2e/session-replay.spec.ts` (`RP-2`, `RP-3`, `ATTR-6`, `RP-5`, `360px`, axe)
- `[NEW]` `docs/notes/t24-session-replay.md`

**AGENT PROMPT**

```text
TASK T24: Session replay player, event markers, byte-exactness, ATTR-6, and RP-6 compaction.
Read docs/PRD.md sections 7.3 (RP-1..RP-6), 7.6 (ATTR-6), 12, and 19.
Follow docs/PHASE2-TASKS.md section T24 and AD-9 exactly.
1. Ensure doc_updates records server ts + authoritative authorId (RP-1) and events logs
   join/run/submit/chat/timer metadata safely (NO chat text, NO code, NO hidden tests).
2. Add paginated GET /api/v1/rooms/:slug/replay (afterSeq cursor, limit <= 500, <= 2 MiB/
   page, Cache-Control: no-store, 403 non-member, 404 deleted room, share-token hook ready
   for T25).
3. Implement crash-safe RP-6 compaction inside archiveJob.ts: compact doc_updates older
   than 30 days into periodic doc_snapshots (write + read-verify snapshot BEFORE deleting
   superseded updates), keeping client_map intact until room deletion.
4. Build lazy-loaded ReplayPage (/r/:slug/replay) and replayEngine.ts (sparse checkpoints
   for fast scrubbing, 1x/2x/4x speed, event marker ticks, ATTR-6 per-author tint + legend).
5. Write replayExactness.test.ts proving byte-exact final frame == saved doc (RP-4),
   access control & deleted room 404 (RP-5), and compacted range playback (RP-6).
```

**REVIEW THE PLAN**
1. Is replay strictly paginated (`<= 2 MiB`/page) so a long room can't OOM the `1 GiB` VM?
2. Does `compactUpdatesBefore` write + verify the snapshot before deleting any old update?
3. Are `ReplayPage` and `replayEngine` lazy-loaded in a separate Vite chunk (not inflating `entryJs`)?
4. Do `chat` and `submit` event markers exclude raw message text and hidden test data?

**CHECK**
1. All standard commands pass (`perf:budget` green, `0` Mongoose warnings).
2. `replayExactness.test.ts` passes: final replayed `Buffer` === saved final document `Buffer` byte-for-byte (incl. UTF-8 emojis, concurrent edits, deletions); compacted 35-day-old room replays cleanly at snapshot granularity; non-member `403`, deleted room `404`.
3. `session-replay.spec.ts` passes: play/pause at `1x`/`2x`/`4x`, scrubber seeking, clickable event markers (`join`, `run`, `submit`, `chat`), visible `ATTR-6` author tint + legend, `0` axe violations, `360 px` zero overflow.

**IF IT FAILS**
- `RP-4` differs by 1 byte (`\r\n` vs `\n`): ensure `doc_snapshots.text` stores raw Yjs `ytext.toString()` without calling `normalizeJudgeOutput()`!
- Scrubbing backwards feels sluggish: lower client checkpoint interval from `50` to `25` updates.
- Memory spike during compaction: compact **one room at a time**, cursoring updates in batches of `250` docs (never loading all rooms into RAM).

**DONE WHEN:** Byte-exact replay, event markers, `ATTR-6` attribution tinting, `RP-5` locks, and crash-safe `RP-6` compaction all pass. **COMMIT:** `feat(server,web): session replay player, event markers, compaction, ATTR-6`. **SEND ME:** `replayExactness.test.ts` output + screenshot of `ReplayPage` showing markers and author legend.

---

## T25. Interviewer scorecard, summary page, share links, export & reflection

**Branch:** `task/T25-scorecard-summary`  
**PRD IDs:** `SC-1`, `SC-2`, `SC-3`, `SC-4`, `SC-5`, `CONC-3` (scorecard idempotency), `ATTR-5` (Summary Page UI), `RP-5` (share-link replay), `INT-8` (auto-open Summary Page)  
**Depends on:** `T21`, `T23`, `T24`.  
**Security-sensitive:** **Yes** (revocable share token entropy + instant revocation + private candidate self-reflection isolation + zero hidden-test leak on share links!).

**Goal & User-Visible Outcome:** Deliver the complete post-interview workflow: autosaving interviewer scorecard (`1–5` rubric + comments), unified Summary Page auto-opening when an interview ends (final authored code + contribution breakdown, test results, time used, scores, comments, replay button), revocable read-only share links (instant `404` on revoke, **zero** hidden test content on public share links!), one-click Markdown export, and private candidate self-reflection notes visible only to the candidate.

**PRD IDs Covered (verbatim from `docs/PRD.md` §7.4 & §7.1/§7.3/§7.6):**
- `SC-1` (P0): *"Interviewer rates problem solving, code quality, communication and edge-case handling from 1 to 5 and adds free-text comments; the form autosaves"*
- `SC-2` (P0): *"After the session, both see final code, test results, time used, scores and comments"*
- `SC-3` (P1): *"The interviewer can create or revoke a read-only summary link; a revoked link returns not-found immediately"*
- `SC-4` (P1): *"The summary downloads as a Markdown file"*
- `SC-5` (P1): *"The candidate can add private notes to their own copy of the summary"*
- `CONC-3` (P0, `docs/PRD.md` §6.6, scorecard write): *"Create room, submit, save scorecard and change role accept an idempotency key; repeating a request with the same key within 24 hours returns the first result and creates no second record or judging job"*
- `INT-8` (completion): ending the interview or timer expiry now auto-navigates both participants cleanly to `/r/:slug/summary`.
- `ATTR-5` (UI integration): Summary Page mounts `AuthoredCodeView` + contribution percentage bars.
- `RP-5` (share-link replay): valid unrevoked share token grants read-only access to `GET /api/v1/rooms/:slug/replay?share=<token>`.

**Prerequisites & Existing Seams Extended:**
- `apps/web/src/components/workspace/AuthoredCodeView.tsx` (from `T23`).
- `apps/server/src/routes/replay.ts` (wire `summaryShareService.verifyShareToken()` for `?share=<token>`).
- `apps/web/src/config/features.ts` (flip `scorecard: true`).
- `apps/server/src/repos/roomRepo.ts` (`deleteRoom` cascade deletes `ScorecardModel` and `CandidateReflectionModel`).
- `apps/web/src/App.tsx` (lazy routes `/r/:slug/summary` and public read-only `/s/:shareToken`).
- `infra/Caddyfile`: extend `@app_routes` (`X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`) to cover `/s/*` share links so secret share tokens are never indexed by search engines or leaked via `Referer`!

**Data Model / Schema Changes:**
- **New collection `scorecards`** (`apps/server/src/models/scorecards.ts`, PRD §12):
  - `roomId: string` (unique index `{ roomId: 1 }` — 1 scorecard per interview room)
  - `interviewerId: string`
  - `candidateId?: string`
  - `scores: { problemSolving?: 1..5, codeQuality?: 1..5, communication?: 1..5, edgeCases?: 1..5 }`
  - `comments: string` (max `8,000` chars)
  - `shareTokenHash?: string` (SHA-256 hex of raw 256-bit `crypto.randomBytes(32).toString("base64url")` token — **store only hash in DB!** Unique sparse index)
  - `shareCreatedAt?: Date`
  - `shareRevokedAt?: Date`
  - `submittedAt?: Date`
  - `updatedAt: Date`
  - *(Note: raw share token is returned once on `POST /share` — or stored encrypted if display-again desired? Returning once on create + showing "Active link created on <date> · Regenerate / Revoke" avoids storing plaintext bearer tokens in Atlas! See Appendix C, Decision C-5.)*
- **New collection `candidate_reflections`** (`apps/server/src/models/candidate_reflections.ts`) — **strictly private to `candidateMemberId`**:
  - `roomId: string`, `candidateMemberId: string` (unique compound `{ roomId: 1, candidateMemberId: 1 }`)
  - `notes: string` (max `8,000` chars)
  - `updatedAt: Date`
  - **Privacy rule:** NEVER returned to interviewer, observers, or share-link holders — **not even to room owner!**

**API / Socket.IO / Yjs Contract:**
- `PUT /api/v1/rooms/:slug/scorecard` (`interviewer` only, `403` for candidate/viewer/non-member, CSRF protected, **`idempotencyMiddleware` wired for `CONC-3`**):
  - Accepts optional/recommended `Idempotency-Key` header via existing `apps/server/src/middleware/idempotency.ts`: repeating the exact same key + payload within 24 hours returns the first cached result with no second write; reusing the same key with a **different** payload returns **`422 IDEMPOTENCY_KEY_REUSED`**.
  - Body (Zod `.strict()`): `{ scores: { problemSolving?, codeQuality?, communication?, edgeCases? }, comments?: string }`.
  - Uses atomic `findOneAndUpdate(..., { returnDocument: "after", upsert: true })`. Returns `200` with saved scorecard + `updatedAt`.
- `GET /api/v1/rooms/:slug/summary`:
  - **Auth:** active participant (`interviewer`, `candidate`, `owner`, `editor`, `viewer`).
  - **Response `200` (`Cache-Control: no-store`):** `{ room, timeUsedSec, finalCode, lineAuthors, authors, contributionBreakdown, latestSubmission (candidate-safe DTO unless interviewer!), scorecard (scores + comments — visible to both post-end per SC-2; hidden from candidate while `status === "live"` so candidate doesn't peek live!), shareStatus: { active: boolean, createdAt? }, myReflection (ONLY when caller is candidate — omitted for everyone else!) }`.
  - **Important privacy note on `SC-2`:** Wait — while the interview is still `live`, interviewer may draft comments privately; `scorecard` is returned to candidate **only once `room.status === "ended"`** (matching PRD `SC-2`: *"After the session, both see final code, test results, time used, scores and comments"*!).
- `PUT /api/v1/rooms/:slug/reflection` (`candidate` only, `403` for interviewer/viewer): `{ notes: string }` (max `8,000` chars), returns `200 { notes, updatedAt }`.
- `POST /api/v1/rooms/:slug/share` (`interviewer` only): generates 256-bit `base64url` token, stores SHA-256 hash (`shareTokenHash`), clears `shareRevokedAt`, returns `201 { shareUrl, shareToken, createdAt }`.
- `DELETE /api/v1/rooms/:slug/share` (`interviewer` only): clears `shareTokenHash` & sets `shareRevokedAt = now` → **immediate `404`** on next request (zero cache!).
- `GET /api/v1/share/:token` (public read-only, rate-limited `60/min/IP`, `Cache-Control: no-store`):
  - Looks up SHA-256(`token`) in `scorecards` where `shareRevokedAt` is unset and room `status !== "deleted"`. Missing/revoked/deleted → **`404 SHARE_NOT_FOUND`**.
  - **CRITICAL:** Returns **candidate-safe** `latestSubmission` (zero hidden test inputs/expected outputs!), **NO** `candidate_reflections`, **NO** emails or internal IDs!
- `GET /api/v1/rooms/:slug/replay?share=<token>`: verifies same hash lookup → read-only replay access (`RP-5`).
- Socket.IO: `session:end` already broadcast by `T20` — `RoomPage.tsx` now navigates interview participants automatically to `/r/:slug/summary` (with a clear fallback button if navigation cancelled).

**UI / UX & Layout Spec:**
- **In-room Scorecard Drawer/Tab (`ScorecardPanel.tsx`, interviewer only during `live`):** accessible from right dock or header button (`Ctrl+Shift+S` or button, non-colliding with existing shortcuts). Radio-group star/number buttons `1`–`5` for Problem Solving, Code Quality, Communication, Edge-Case Handling + Comments textarea with **debounced autosave (`800 ms` + flush on `pagehide`/close)** and explicit `"Saving..."` / `"Saved HH:MM"` status indicator (`aria-live="polite"`).
- **Summary Page (`apps/web/src/pages/SummaryPage.tsx`, lazy-loaded on `/r/:slug/summary` & `/s/:shareToken`):**
  - Hero header: Room title, Problem badge, Time used (`HH:MM:SS`), Verdict pill, Action buttons (`Download Markdown` `SC-4`, `Watch Replay` `RP-2`, `Share Summary` `SC-3` interviewer-only).
  - Scores grid (4 accessible rubric cards showing `X / 5` + bar + label, never color alone) + Interviewer Comments card.
  - Judge Results summary (respecting `INT-5`: interviewer sees hidden I/O; candidate & share-link holders see counts/verdicts only!).
  - Final Code + Per-Line Author Column (`AuthoredCodeView` from `T23`) + Contribution % Breakdown bars (`ATTR-5`).
  - **Private Self-Reflection card (`SC-5`, candidate ONLY):** clearly labeled `"Private — only visible to you"` with autosaving textarea (`800 ms` debounce).
  - **Share Modal (`SC-3`):** Create Link (copy-once notice), Revoke Link (destructive confirmation → instant `404`), Regenerate Link.
- **Markdown Export (`apps/web/src/lib/exportSummaryMarkdown.ts`, `SC-4`):** Pure client generator outputting clean `.md` (`<sanitized-room-title>-summary.md`) containing title, date, time used, rubric table, comments, test verdict summary (never leaking hidden tests for candidates!), contribution breakdown table, and fenced final code block (plus private reflection notes ONLY if exporting as the candidate!).
- **`360 px` mobile:** Cards stack cleanly, code scrolls inside its own container (`overflow-x-auto`), page `scrollWidth <= innerWidth`.

**Edge Cases & Security Invariants:**
- **Immediate revocation (`SC-3`):** `DELETE /share` followed immediately by `GET /api/v1/share/:token` AND `GET /api/v1/rooms/:slug/replay?share=:token` MUST return `404`.
- **No hidden test leak on share link:** Even though the **interviewer** created the share link, `GET /api/v1/share/:token` strips `interviewerDetails` so sharing a report with a hiring panel or candidate never leaks secret bank tests!
- **Candidate reflection privacy (`SC-5`):** Integration test proves interviewer calling `GET /summary` AND share-link caller calling `GET /share/:token` receive **zero** trace of candidate's private notes.
- **Candidate live peek blocked:** Candidate calling `GET /summary` while `status === "live"` gets `scorecard: null` (wait until `ended` per `SC-2`!).
- **Deleted room:** Revokes/returns `404` for both `/summary` and `/share/:token`; `roomRepo.deleteRoom()` removes `scorecards` and `candidate_reflections`.
- **Caddy `/s/*` headers:** `X-Robots-Tag: noindex, nofollow` + `Referrer-Policy: no-referrer` prevent share token leakage!

**Exact File Touchlist:**
- `[NEW]` `packages/shared/src/scorecards/index.ts`
- `[MOD]` `packages/shared/src/index.ts`
- `[NEW]` `apps/server/src/models/scorecards.ts`
- `[NEW]` `apps/server/src/models/candidate_reflections.ts`
- `[MOD]` `apps/server/src/models/index.ts`
- `[NEW]` `apps/server/src/repos/scorecardRepo.ts`
- `[NEW]` `apps/server/src/repos/candidateReflectionRepo.ts`
- `[MOD]` `apps/server/src/repos/index.ts`
- `[MOD]` `apps/server/src/repos/roomRepo.ts` (cascade delete `ScorecardModel` + `CandidateReflectionModel`)
- `[NEW]` `apps/server/src/services/summaryShareService.ts`
- `[NEW]` `apps/server/src/routes/scorecards.ts` (scorecard, summary, reflection, share)
- `[MOD]` `apps/server/src/routes/replay.ts` (accept `?share=<token>`)
- `[MOD]` `apps/server/src/index.ts`
- `[MOD]` `infra/Caddyfile` (add `/s/*` to `@app_routes` `noindex` + `no-referrer`)
- `[MOD]` `apps/web/src/config/features.ts` (`scorecard: true`)
- `[MOD]` `apps/web/src/App.tsx` (lazy `/r/:slug/summary` and `/s/:shareToken`)
- `[NEW]` `apps/web/src/components/workspace/ScorecardPanel.tsx`
- `[NEW]` `apps/web/src/lib/exportSummaryMarkdown.ts`
- `[NEW]` `apps/web/src/pages/SummaryPage.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx` (auto-open `/summary` on `session:end` for interview rooms; Scorecard button)
- `[NEW]` `apps/server/src/__tests__/scorecards/scorecardSummary.test.ts`
- `[NEW]` `apps/web/src/lib/__tests__/exportSummaryMarkdown.test.ts`
- `[NEW]` `test/e2e/scorecard-summary.spec.ts`
- `[NEW]` `docs/notes/t25-scorecard-summary.md`

**AGENT PROMPT**

```text
TASK T25: Scorecard, Summary Page, Share Links, Markdown Export, and Self-Reflection.
Read docs/PRD.md sections 7.4 (SC-1..SC-5), 7.1 (INT-8), 7.3 (RP-5), 7.6 (ATTR-5), and 12.
Follow docs/PHASE2-TASKS.md section T25 exactly.
1. Add scorecards (storing SHA-256 hash of 256-bit shareToken) and candidate_reflections
   collections/repos; cascade delete both in roomRepo.deleteRoom().
2. Add PUT /scorecard (interviewer only, autosave, idempotencyMiddleware for CONC-3 with
   Idempotency-Key replay & 422 IDEMPOTENCY_KEY_REUSED), GET /summary (interviewer sees full
   judge details; candidate gets scorecard only after end; reflection returned ONLY to
   candidate), PUT /reflection (candidate only), POST/DELETE /share (interviewer only,
   instant 404 on revoke), GET /api/v1/share/:token (public read-only, candidate-safe
   judge DTO, NO reflections, NO emails), and wire ?share=<token> into GET /replay.
3. Add /s/* to infra/Caddyfile @app_routes (noindex, no-referrer).
4. Build lazy-loaded ScorecardPanel (800ms autosave + pagehide flush), SummaryPage (mounts
   AuthoredCodeView + ATTR-5 breakdown + Replay link + Share modal), and exportSummaryMarkdown.
5. Auto-open /r/:slug/summary on session:end for interview rooms.
6. Test revocation instant 404, reflection privacy, zero hidden-test leak on share links,
   Markdown export, 360px overflow, and 0 axe violations.
```

**REVIEW THE PLAN**
1. Are raw share tokens hashed (`SHA-256`) in MongoDB and excluded from `events`/logs?
2. Does `GET /api/v1/share/:token` strip hidden tests AND candidate private notes?
3. Does `DELETE /share` cause the very next `GET /share/:token` and `GET /replay?share=` to return `404`?
4. Does `infra/Caddyfile` apply `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` to `/s/*`?

**CHECK**
1. All standard commands pass (`perf:budget` green, `0` Mongoose warnings).
2. `scorecardSummary.test.ts` proves: autosave persistence, **`CONC-3` `Idempotency-Key` replay returns first result (no second write) and mismatched payload returns `422 IDEMPOTENCY_KEY_REUSED`**, candidate `403` on `PUT /scorecard`, interviewer `403` on `PUT /reflection`, candidate gets `scorecard: null` while `live`, share link returns `200` before revoke and `404` immediately after `DELETE /share`, zero hidden canary strings and zero reflection text in share response.
3. `scorecard-summary.spec.ts` passes: End Interview auto-opens Summary for both → `AuthoredCodeView` + contribution % sum to `100` → download `.md` filename & contents verified → create & revoke share link → incognito opens `/s/:token` (`200`), revokes, reloads (`404`) → candidate private note invisible to interviewer → `0` axe violations + `360 px` zero overflow.

**IF IT FAILS**
- Caddy syntax error after editing `@app_routes`: validate with `docker run --rm -v ./infra/Caddyfile:/etc/caddy/Caddyfile caddy:2 caddy validate --config /etc/caddy/Caddyfile`.
- Scorecard loses last typed character on End Session: flush pending autosave `PUT /scorecard` before calling `POST /end` (with `keepalive: true` on `pagehide`).

**DONE WHEN:** End-to-end interview concludes cleanly on a rich Summary Page with autosaved scores, safe revocable share links, replay access, Markdown export, and private candidate notes. **COMMIT:** `feat(server,web): scorecard, summary page, share links, export, reflection`. **SEND ME:** `scorecardSummary.test.ts` output + screenshots of Summary Page and Share modal.

---

## T26. Room management completion & account deletion

**Branch:** `task/T26-room-account-mgmt`  
**PRD IDs:** `ROOM-6` deferred sub-items (§6.2 / §13.1: room rename, invite link rotation, ownership transfer), `DELETE /api/v1/me` (§13.1 Phase 2 / immediate account deletion portion of `OPS-4`)  
**Depends on:** `T20`, `T25`.  
**Security-sensitive:** **Yes** (destructive account deletion cascade, ownership transfer race safety, instant old-slug invalidation).

**Goal & User-Visible Outcome:** Complete the remaining Phase 2 items listed in `docs/PRD.md` §6.2 & §13.1: let room owners rename a room, rotate its unguessable invite link (immediately invalidating the old URL while smoothly redirecting already-connected members), transfer ownership to another signed-in room member, and permanently delete their account and owned room data (`DELETE /api/v1/me`) from a safe confirmation modal.

**PRD IDs Covered (verbatim from `docs/PRD.md` §6.2 & §13.1):**
- `ROOM-6` deferred sub-items (§6.2): *"Invite link rotation, room rename, and ownership transfer are deferred to Phase 2"*
- §13.1 `PATCH /api/v1/rooms/:slug` (rename / transfer) & `POST /api/v1/rooms/:slug/rotate-link` (*"Owner | Phase 2"*)
- §13.1 `DELETE /api/v1/me` (*"Delete account and data | Signed in | Phase 2"* — see Appendix B for Phase 3 `OPS-4` 30-day external backup purge note)

**Prerequisites & Existing Seams Extended:**
- `apps/server/src/routes/rooms.ts` (`PATCH /:slug`, `POST /:slug/rotate-link`).
- `apps/server/src/repos/roomRepo.ts` (`renameRoom`, `rotateSlug`, `transferOwnership`, `deleteRoom`).
- `apps/server/src/routes/me.ts` (`DELETE /`).
- `apps/server/src/repos/userRepo.ts` (`deleteAccountCascade`).
- `apps/web/src/pages/RoomPage.tsx` (Owner `Room Settings` popover/modal).
- `apps/web/src/components/ProfileModal.tsx` (Danger Zone: `Delete Account` confirmation requiring typing `"DELETE"`).

**Data Model / Schema Changes:**
- Zero new collections. Uses existing `rooms`, `room_members`, `users`, `sessions` (Mongo session store collection), `problems`, `problem_tests`, `messages`, `events`, `submissions`, `scorecards`, `candidate_reflections`, `doc_updates`, `doc_snapshots`, `client_map`.

**API / Socket.IO / Yjs Contract:**
- `PATCH /api/v1/rooms/:slug` (`requireUser`, `requireMember`, owner check `room.ownerId === req.principal.id`, `requireOpenRoom`):
  - Body (Zod `.strict()`): `{ title?: string (1..100 chars trimmed), newOwnerMemberDocId?: string }`.
  - Rename: updates `room.title`, broadcasts `room:updated` (`{ roomId, title }`).
  - Transfer ownership (**`practice` rooms only** — rejects `type === "interview"` with **`400 CANNOT_TRANSFER_INTERVIEW_ROOM`** so an interview room can never lose its sole candidate!): inside `roomMutationBarrier.withAdmission`, target MUST be an **active, non-guest, non-tombstoned** member in the same `practice` room! Atomically flips `room.ownerId = target.memberId`, promotes target to `"owner"`, demotes previous owner to `"editor"`, broadcasts `room:role_changed` + `room:ownership_transferred`.
- `POST /api/v1/rooms/:slug/rotate-link` (`requireUser`, owner check):
  - Generates new 128-bit base64url `slug` (`roomRepo.generateSlug()`), updates `room.slug` atomically (`returnDocument: "after"`).
  - Old slug immediately returns **`404 ROOM_NOT_FOUND`** for any new HTTP/join request.
  - Broadcasts `room:link_rotated` (`{ roomId, newSlug }`) to already-connected room sockets → clients call `navigate("/r/" + newSlug, { replace: true })` **without disconnecting Yjs** (because Hocuspocus uses `roomId`, NOT `slug`!).
- `DELETE /api/v1/me` (`requireUser`, CSRF protected, rate limited `5/hr`):
  - Body (Zod `.strict()`): `{ confirm: z.literal("DELETE") }`.
  - Cascade cleanup (safe sequential order):
    1. Find all rooms owned by `user.id` → call `roomRepo.deleteRoom(...)` on each (disconnecting active sockets + cascading ALL Phase 1 & Phase 2 child docs!).
    2. Delete user's custom private problems (`visibility: "private", ownerId: user.id`) + their `problem_tests`.
    3. Remove user's `room_members` rows from **other people's** rooms (`memberCount` decremented safely) and delete their `candidate_reflections`. Anonymize or leave `messages.authorName` tombstone (`"Deleted User"`) without corrupting other owners' rooms.
    4. Delete all `sessions` matching `user.id` in the MongoDB session store (`connect-mongo`).
    5. Delete `users` document (`UserModel.findByIdAndDelete`).
    6. Clear `pairprep.sid` cookie and return `204 No Content`.

**UI / UX & Layout Spec:**
- **`RoomSettingsModal.tsx`** (lazy-loaded, triggered from owner gear/menu inside `RoomPage.tsx`):
  - Rename room input + Save
  - Rotate Invite Link button (warning: *"Old invite link stops working immediately"*) + copy new URL
  - Transfer Ownership dropdown (`practice` rooms only — hidden/disabled with explanatory hint on `interview` rooms; lists eligible **signed-in** active members only, excluding guests) + confirmation step
- **`ProfileModal.tsx` Danger Zone:** Collapsible red-accented section (`--destructive-text`, `--destructive`) → `Delete Account` button opens modal summarizing what will be permanently deleted (owned rooms, custom problems, profile) → requires typing `DELETE` verbatim to enable submit → redirects to `/` on `204`.
- **`360 px` mobile:** Both modals fit cleanly within viewport width with accessible focus traps and `Escape` close.

**Edge Cases & Security Invariants:**
- **Old invite link rejected immediately:** `GET /api/v1/rooms/<oldSlug>` and `POST /api/v1/rooms/<oldSlug>/join` return `404`.
- **Transfer on interview room blocked:** Returns `400 CANNOT_TRANSFER_INTERVIEW_ROOM` so an interview room can never lose its sole candidate.
- **Transfer to guest blocked:** Returns `400 CANNOT_TRANSFER_TO_GUEST`.
- **Concurrent transfer vs delete:** Serialized cleanly via `roomMutationBarrier.withAdmission`.
- **Account deletion without confirmation:** Missing or wrong `confirm` string returns `400 VALIDATION_ERROR`; unauthenticated returns `401`.
- **Other users' rooms survive account deletion:** If User A joined User B's room and then deletes User A's account, User B's room, code, and chat remain intact (`authorName` handled cleanly, `memberCount` decremented).
- **Session invalidated immediately:** Replaying User A's old `pairprep.sid` cookie against `GET /api/v1/me` after `DELETE /me` returns `401`.

**Exact File Touchlist:**
- `[MOD]` `packages/shared/src/index.ts` & `packages/shared/src/events/index.ts`
- `[MOD]` `apps/server/src/repos/roomRepo.ts` (`renameRoom`, `rotateSlug`, `transferOwnership`)
- `[MOD]` `apps/server/src/repos/userRepo.ts` (`deleteAccountCascade`)
- `[MOD]` `apps/server/src/routes/rooms.ts` (`PATCH /:slug`, `POST /:slug/rotate-link`)
- `[MOD]` `apps/server/src/routes/me.ts` (`DELETE /`)
- `[NEW]` `apps/web/src/components/workspace/RoomSettingsModal.tsx`
- `[MOD]` `apps/web/src/pages/RoomPage.tsx` (listen for `room:link_rotated` & `room:updated`)
- `[MOD]` `apps/web/src/components/ProfileModal.tsx` (Danger Zone `Delete Account`)
- `[NEW]` `apps/server/src/__tests__/rooms/roomManagementP2.test.ts`
- `[NEW]` `apps/server/src/__tests__/auth/accountDeletion.test.ts`
- `[NEW]` `test/e2e/room-and-account-mgmt.spec.ts`
- `[NEW]` `docs/notes/t26-room-account-mgmt.md`

**AGENT PROMPT**

```text
TASK T26: Room rename, invite link rotation, ownership transfer (ROOM-6 P2) and account
deletion (DELETE /api/v1/me). Read docs/PRD.md sections 6.2 (ROOM-6) and 13.1.
Follow docs/PHASE2-TASKS.md section T26 exactly.
1. Add PATCH /api/v1/rooms/:slug (rename; ownership transfer restricted to practice rooms
   only — 400 CANNOT_TRANSFER_INTERVIEW_ROOM on interview rooms — active non-guest member
   under roomMutationBarrier) and POST /api/v1/rooms/:slug/rotate-link (old slug 404
   immediately; emit room:link_rotated so connected clients replace URL without dropping Yjs).
2. Add DELETE /api/v1/me requiring { confirm: "DELETE" }, cascading owned rooms, custom
   problems + tests, personal reflections, memberships in other rooms, sessions, and user
   doc while leaving other owners' rooms intact.
3. Add lazy RoomSettingsModal in RoomPage and Danger Zone Delete Account flow in ProfileModal.
4. Add roomManagementP2.test.ts, accountDeletion.test.ts, and Playwright E2E verifying
   old slug 404, connected client URL update, ownership transfer, and full account wipe.
```

**REVIEW THE PLAN**
1. Does rotating the link keep connected Yjs editors alive (`roomId` unchanged) while blocking the old slug with `404`?
2. Does `DELETE /api/v1/me` delete all `sessions` rows so old cookies immediately return `401`?
3. Are guests blocked from becoming room owners?

**CHECK**
1. Standard commands pass (`0` Mongoose warnings, `perf:budget` green).
2. `roomManagementP2.test.ts`: rename works, old slug `404` immediately after rotate, non-owner `403`, interview room transfer `400 CANNOT_TRANSFER_INTERVIEW_ROOM`, transfer to guest `400 CANNOT_TRANSFER_TO_GUEST`, transfer to signed-in member in `practice` room flips owner cleanly.
3. `accountDeletion.test.ts`: wrong `confirm` → `400`; `DELETE /me` → `204`; old cookie → `401`; owned rooms, custom problems, submissions, scorecards, reflections all gone (`0` docs); another owner's room still loads cleanly.
4. `room-and-account-mgmt.spec.ts`: E2E rename, rotate (incognito old URL → 404, connected tabs stay synced at new URL), transfer, delete account → redirected to `/`. `0` axe violations.

**IF IT FAILS**
- `connect-mongo` session deletion misses records: check actual session document schema in `sessions` collection (`session` is JSON string containing `passport.user` — delete using exact stored `userId` field or regex matching exact ObjectId JSON pattern safely!).
- Connected browser navigates and remounts `RoomPage`: make sure React Router key on `<Route path="/r/:slug">` doesn't tear down `RoomPage` if `room.id` stays the same!

**DONE WHEN:** All deferred `ROOM-6` controls and `DELETE /api/v1/me` pass cleanly with verified cascades and zero broken cross-user rooms. **COMMIT:** `feat(server,web): room rename, link rotation, ownership transfer, account deletion`. **SEND ME:** `accountDeletion.test.ts` + `roomManagementP2.test.ts` output.

---

## T27. Phase 2 gate: J1 E2E, hidden-test wire audit, live baseline & `v0.2.0` release

**Branch:** `task/T27-phase2-gate` (Stage 1) → `chore/T27-finalize-v0.2.0` (Stage 2 release docs/tag)  
**PRD IDs:** Phase 2 Gate (`docs/PRD.md` §4: *"An interviewer can run a complete mock interview end to end"*), §19 verification suite, all Phase 2 IDs (`T18`–`T26`).  
**Depends on:** `T18`–`T26`.

**Goal & User-Visible Outcome:** Mirror Phase 1's battle-tested **two-stage `T17` rigor**: prove on CI AND on the real deployed `1 GiB` Azure VM that an interviewer and candidate complete a full mock interview end to end with **zero hidden-test leakage on the wire**, `24/24` bank reference solutions passing in Docker, stable VM RAM `< 85%` during concurrent k6 + judge submission, Mozilla HTTP Observatory `A+` intact, `0 NOT PROVEN` rows in `docs/notes/phase2-traceability.md`, recorded `docs/notes/phase2-baseline.md`, and release tag **`v0.2.0`**.

**Stage 1 — Automated Gate & CI Verification (`task/T27-phase2-gate`):**
1. **Full J1 Mock Interview E2E (`test/e2e/phase2-gate.spec.ts`):**
   - Two Chromium contexts (`Interviewer` signed in + `Candidate` guest):
     - Interviewer creates `Interview` room with a custom problem containing a unique hidden canary string (`"P2_GATE_HIDDEN_SECRET_99"`).
     - Candidate joins → sees locked editor & lobby → toggles `Ready`.
     - Interviewer verifies `Start` enabled → clicks `Start` → timers agree `<= 1 s` → tests `Pause`/`Resume`/`Extend`.
     - Interviewer toggles `Autocomplete: Off` (`UIX-9`) → both see badge, candidate cannot trigger `Ctrl+Space`.
     - Candidate pastes multi-line solution via `ClipboardEvent("paste")`, clicks `Submit` → **Playwright intercepts ALL HTTP responses + ALL WebSocket frames in candidate context and asserts `"P2_GATE_HIDDEN_SECRET_99"` appears `0` times** (`INT-5`).
     - Interviewer sees full `input`/`expected`/`actual` for the hidden test (`INT-6`).
     - Follow mode: Candidate follows Interviewer (`<= 300 ms`), Interviewer sees indicator, manual scroll exits with notice (`FM-1..3`).
     - Authorship: `Show authors` tints both blocks, tooltip works, legend visible (`ATTR-2..4`).
     - Interviewer opens Scorecard, sets all 4 ratings (`1–5`) + comment (autosaves), clicks `End Session` → Summary Page opens for both (`INT-8`, `SC-1`, `SC-2`).
     - Summary verifies `ATTR-5` breakdown sums to `100%`, exports `.md` (`SC-4`), candidate saves private note (invisible to interviewer, `SC-5`), interviewer creates & opens share link (zero hidden canary, zero private note!), revokes share link → instant `404` (`SC-3`), opens Replay & verifies markers + author tint (`RP-2`, `RP-3`, `ATTR-6`).
     - End cleanup: deletes throwaway room (verifies replay returns `404`, `RP-5`).
2. **Traceability & Docs Draft:**
   - Create `docs/notes/phase2-traceability.md` mapping **every single active Phase 2 requirement** (`INT-1..8`, `PB-1..4`, `RP-1..6`, `SC-1..5`, `FM-1..3`, `ATTR-1..8`, `UIX-9`, `ROOM-6` deferred, `DELETE /api/v1/me`) to exact test file/name or live evidence. Anything unproven MUST be marked **`NOT PROVEN`** (never deleted or rubber-stamped!).
   - Draft `docs/releases/v0.2.0.md`.
3. **CI Gates Confirmed Green:** `verify` (incl. `>= 70%` coverage overall / `> 90%` roles & judging per PRD §19, `perf:budget`), `e2e` (0 flakes), `sandbox` (escape suite + `npm run test:problem-bank` `24/24`!), `secret-scan` (`gitleaks` 0 leaks), `nightly-fuzz` (`100 × 60s` green, `0` divergences).

**Stage 2 — Live Azure VM Verification & Release (`v0.2.0`):**
1. **Seed starter problem bank on live Atlas (once, idempotent):** `node scripts/seed-problems.mjs` (verify `8` bank problems, `0` duplicates, `0` hidden tests exposed by `GET /api/v1/problems`).
2. **Online Security Header Scan + Live Strict-CSP Check:**
   - Mozilla HTTP Observatory v2 scan against `https://pairprep-live.eastasia.cloudapp.azure.com` → confirm Grade **`A+`** (`>= 100`, including `/s/*` `noindex` + `no-referrer` verified via `curl.exe -sI`).
   - Live Chrome Console check across `/`, `/dashboard`, interview room, `/replay`, `/summary`, `/s/:token` → `0` CSP violations.
3. **Live `phase2-gate.spec.ts` + Deployed Sandbox & Judge Check:**
   - Run `phase2-gate.spec.ts` against `https://pairprep-live.eastasia.cloudapp.azure.com` (respecting `10 rooms/user/hr`!).
   - Run `node infra/sandbox/verify_deployed_sandbox.mjs` (confirm `8/8` + `0` leftover `pairprep=sandbox` containers).
4. **Live k6 Smoke + Concurrent Per-Test Judge VM Telemetry (`standard B2ats v2`, 1 GiB RAM):**
   - Capture **Idle**, **Mid-Load** (10 rooms × 2 connections × 5 min k6 + periodic Python & C++20 `Submit` calls against the live server!), and **Post-Teardown** `free -h`, `MemAvailable`, `docker stats --no-stream`, and `sudo docker ps -aq --filter label=pairprep=sandbox | wc -l` (`0`).
   - **Auto-abort guard:** abort immediately if VM RAM exceeds **`85%`**; clean up all throwaway rooms (split `5 + 5` across 2 accounts).
   - Compare honestly against Phase 1 baseline (`61.5%` peak RAM, `173 ms` RTT Pune → East Asia).
5. **Manual Full Mock Interview (YOU DO — 20–30 minutes):**
   - You (Interviewer on laptop Wi-Fi) + a friend (Candidate on separate network / mobile data) run a **complete realistic mock interview** from Create Interview → Ready → Start → solve 1 bank problem (`Submit` fails once, then passes!) → Follow mode → `Show authors` → Scorecard → End → Summary → Watch Replay → Share link & revoke → Delete room. Record date, duration, devices, bugs (`None` or logged issues).
6. **Finalize Baseline, Traceability & Tag `v0.2.0`:**
   - Record all real measured numbers in **`docs/notes/phase2-baseline.md`** (zero invented numbers!).
   - Flip remaining manual rows in `docs/notes/phase2-traceability.md` to `PASS` (**`0 NOT PROVEN`**, **`0 PENDING`**).
   - Open & merge PR → `main` → wait for deploy `/healthz` `200` → `git tag -a v0.2.0 -m "PairPrep v0.2.0 — Phase 2 Differentiators"` → push tag → publish GitHub Release `v0.2.0` using `docs/releases/v0.2.0.md`.

**Exact File Touchlist:**
- `[NEW]` `test/e2e/phase2-gate.spec.ts`
- `[NEW]` `scripts/load/k6-phase2-smoke.src.mjs` (built cleanly reusing `scripts/load/build-k6-bundle.mjs` pattern)
- `[NEW]` `docs/notes/phase2-traceability.md`
- `[NEW]` `docs/notes/phase2-baseline.md`
- `[NEW]` `docs/releases/v0.2.0.md`

**AGENT PROMPT**

```text
TASK T27: Phase 2 gate, J1 E2E, hidden-test wire audit, live baseline, and v0.2.0 release.
Read docs/PRD.md sections 4 (Phase 2 gate), 7 (all), 19, and 20.
Follow docs/PHASE2-TASKS.md section T27 (Stage 1 then Stage 2) exactly.
1. Stage 1: build test/e2e/phase2-gate.spec.ts covering the complete J1 mock interview
   journey (incl. candidate HTTP+WS canary zero-leak check, timer skew, UIX-9, Follow,
   Authorship, Scorecard, Summary, Share create/revoke 404, Reflection privacy, Replay
   markers, delete 404). Draft docs/notes/phase2-traceability.md (mark anything unproven
   NOT PROVEN) and docs/releases/v0.2.0.md. Verify all 4 CI jobs + 100x60s fuzz green.
2. Stage 2 (after PR merges & deploys): seed live bank idempotently, re-check Mozilla
   Observatory A+ + /s/* headers, run deployed sandbox + phase2-gate.spec.ts + 10x2x5m
   k6 with concurrent Python/C++ Submit telemetry (auto-abort > 85% RAM, 0 leftover
   containers/rooms). Record exact numbers in docs/notes/phase2-baseline.md.
3. After human completes the 20–30 min manual mock interview, flip traceability to 0 NOT
   PROVEN, merge final docs PR, tag v0.2.0, and publish GitHub Release v0.2.0.
```

**REVIEW THE PLAN**
1. Does `phase2-gate.spec.ts` intercept **both** HTTP responses and WebSocket frames on the candidate context to check hidden canary absence?
2. Is live k6 split across two accounts (`5 + 5` rooms) and guarded by an `85%` RAM abort?
3. Are zero `NOT PROVEN` rows hidden or removed from `phase2-traceability.md`?

**CHECK**
1. Stage 1 CI: all 4 PR jobs green (`0` flakes), `test:problem-bank` `24/24`, `gitleaks` clean, `perf:budget` green, `100 × 60s` nightly fuzz `0` divergences.
2. Live Mozilla HTTP Observatory v2: **`A+`**, `/s/*` headers show `noindex, nofollow` & `no-referrer`.
3. Live VM telemetry: peak RAM `< 85%` during k6 + concurrent compile-once per-test judge Submit; `0` leftover `pairprep=sandbox` containers; `0` leftover throwaway rooms.
4. `phase2-traceability.md`: **`0 NOT PROVEN`**, **`0 PENDING`**.
5. Manual mock interview passed end-to-end with zero blocking bugs.

**IF IT FAILS**
- Live RAM exceeds `85%` during concurrent C++ Submit + 10 rooms k6: lower Node heap (`--max-old-space-size`), raise `RUN_BUSY_HEADROOM_MB` slightly (e.g., `120 → 160`), or lower `RUN_QUEUE_WAIT_CAP` (`5 → 3`); record honestly in `phase2-baseline.md`.
- Any `INT-5` canary hit in candidate network capture: **HARD RELEASE BLOCKER** — stop release immediately, fix DTO/socket filtering, add regression test, re-run full gate!
- Latency `> 200 ms` P95 from Pune → East Asia: record honestly alongside `WS Ping RTT` (same geographic breakdown as Phase 1 baseline).

**DONE WHEN:** Every active Phase 2 requirement has verified evidence, live baseline is committed, manual full mock interview passes, and **`v0.2.0`** is tagged and released. **COMMIT:** `chore: phase 2 gate, traceability, baseline, v0.2.0`. **SEND ME:** `phase2-traceability.md`, `phase2-baseline.md`, live k6 + judge telemetry, Observatory scan link, and `v0.2.0` Release URL.

---

## Appendix A. Complete Phase 2 PRD traceability matrix

Covers **all 34 §7 requirements**, **`UIX-9`** (§6.8 deferred from Phase 1), and **Phase 2-tagged items in §6.2 & §13.1** (**0 orphaned IDs**):

| PRD ID | Requirement Summary | Pri | Owning Task(s) | Primary Verification Evidence |
| :--- | :--- | :---: | :--- | :--- |
| `INT-1` | Interview room type (1 interviewer, 1 candidate) | P0 | `T20` | `interviewLifecycle.test.ts`, `interview-lifecycle.spec.ts` |
| `INT-2` | Lobby and ready check | P0 | `T20` | `interviewLifecycle.test.ts`, `interview-lifecycle.spec.ts` |
| `INT-3` | Server-authoritative timer (`<= 1 s` diff, pause/extend, `HH:MM:SS`) | P0 | `T20` | `interviewLifecycle.test.ts`, clock-skew `interview-lifecycle.spec.ts` |
| `INT-4` | Problem panel (Markdown, constraints, samples) | P0 | `T21` | `safeMarkdown.test.tsx`, `problem-and-judge.spec.ts` |
| `INT-5` | Hidden tests stay hidden (zero network leakage) | P0 | `T19`, `T21`, `T27` | `submissionsApi.test.ts`, `submitSocketIsolation.test.ts`, `phase2-gate.spec.ts` wire capture |
| `INT-6` | Submit and judge (role-scoped detail) | P0 | `T19` (BE), `T21` (UI) | `runner.integration.test.ts`, `submissionsApi.test.ts`, `problem-and-judge.spec.ts` |
| `INT-7` | Editor locking (pre-start, toggleable live, post-end) | P1 | `T20` | `interviewLifecycle.test.ts` (Hocuspocus server rejection), `interview-lifecycle.spec.ts` |
| `INT-8` | End session (read-only + open summary for both) | P0 | `T20`, `T25` | `interview-lifecycle.spec.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts` |
| `PB-1` | Starter problem set (8 original array/string problems) | P0 | `T18` | `content/problems/bank/*.json`, `seed-problems.mjs`, `THIRD_PARTY_NOTICES.md` |
| `PB-2` | Difficulty and topic tags + picker filter | P1 | `T18` (API), `T21` (UI) | `problemsApi.test.ts`, `problem-and-judge.spec.ts` |
| `PB-3` | Reference solution validation in CI (blocks deploy) | P0 | `T18`, `T19`, `T27` | `npm run test:problem-bank` (`24/24`) in CI `sandbox` job |
| `PB-4` | Custom problems with size-validated tests | P1 | `T21` | `problemsApi.test.ts`, `problem-and-judge.spec.ts` |
| `RP-1` | Record changes with server timestamp & author | P0 | `T24` | `doc_updates` schema + `replayExactness.test.ts` |
| `RP-2` | Replay player (scrubber, play/pause, `1x`/`2x`/`4x`) | P0 | `T24` | `replayEngine.test.ts`, `session-replay.spec.ts` |
| `RP-3` | Event markers (run, submit, chat, join, timer) | P1 | `T24` | `session-replay.spec.ts` |
| `RP-4` | Exactness (final frame byte-for-byte == saved doc) | P0 | `T24` | `replayExactness.test.ts` (CI every PR) |
| `RP-5` | Access control & no replay of deleted rooms | P0 | `T24`, `T25` | `replayExactness.test.ts`, `scorecardSummary.test.ts` |
| `RP-6` | Log compaction (`> 30 days` into snapshots) | P1 | `T24` | `replayExactness.test.ts` (incl. crash-safety test) |
| `SC-1` | Scorecard form (`1–5` rubric, comments, autosave) + `CONC-3` idempotency | P0 | `T25` | `scorecardSummary.test.ts` (incl. `422 IDEMPOTENCY_KEY_REUSED`), `scorecard-summary.spec.ts` |
| `SC-2` | Summary page (code, results, time, scores, comments) | P0 | `T25` | `scorecard-summary.spec.ts`, `phase2-gate.spec.ts` |
| `SC-3` | Revocable share link (instant `404` on revoke) | P1 | `T25` | `scorecardSummary.test.ts`, `scorecard-summary.spec.ts` |
| `SC-4` | Markdown export | P1 | `T25` | `exportSummaryMarkdown.test.ts`, `scorecard-summary.spec.ts` |
| `SC-5` | Candidate private self-reflection | P1 | `T25` | `scorecardSummary.test.ts`, `scorecard-summary.spec.ts` |
| `FM-1` | Follow participant (cursor + scroll `<= 300 ms`) | P1 | `T22` | `follow-mode.spec.ts` |
| `FM-2` | Exit on manual scroll/click with brief notice | P1 | `T22` | `useFollowMode.test.ts`, `follow-mode.spec.ts` |
| `FM-3` | Followed user indicator | P1 | `T22` | `followMode.test.ts`, `follow-mode.spec.ts` |
| `ATTR-1` | Trusted server `client_map` (anti-forgery test) | P0 | `T23` | `clientMapSecurity.test.ts` |
| `ATTR-2` | Show authors toggle (3-user check, persists/user) | P0 | `T23` | `authorship.spec.ts` |
| `ATTR-3` | Hover or keyboard focus tooltip (`<= 200 ms`) | P0 | `T23` | `authorship.spec.ts` |
| `ATTR-4` | Color-blind-safe legend + initials | P1 | `T23` | `AuthoredCodeView.test.tsx`, `authorship.spec.ts` |
| `ATTR-5` | Contribution breakdown (`100% ± 1 pt`) + per-line col | P0 | `T23`, `T25` | `authorship.test.ts`, `scorecard-summary.spec.ts` |
| `ATTR-6` | Attribution tint & legend during replay | P1 | `T24` | `session-replay.spec.ts` |
| `ATTR-7` | Pasted & auto-formatted attribution + help text | P1 | `T23` | `authorship.spec.ts` |
| `ATTR-8` | Same user multi-tab/reconnect = 1; dup guest names = 2 | P0 | `T23` | `clientMapSecurity.test.ts`, `authorship.spec.ts` |
| `UIX-9` | Autocomplete & parameter hints toggle (interview) | P1 | `T20` | `interview-lifecycle.spec.ts` |
| `ROOM-6` *(P2)* | Room rename, invite link rotation, ownership transfer | P1 | `T26` | `roomManagementP2.test.ts`, `room-and-account-mgmt.spec.ts` |
| `DELETE /me` *(§13.1)* | Delete account and owned data (immediate DB cascade) | P1 | `T26` | `accountDeletion.test.ts`, `room-and-account-mgmt.spec.ts` |

*(Total tracked rows: **37** — 34 §7 IDs + `UIX-9` + deferred `ROOM-6` + §13.1 `DELETE /api/v1/me`.)*

---

## Appendix B. Deferred to Phase 3 / Explicitly Out of Scope

| Item | PRD Reference | Reason Deferred / Notes |
| :--- | :--- | :--- |
| Owner metrics page (`GET /api/v1/admin/metrics`) | `MET-1` (§8.4 = **Phase 3**, §13.1 table says **Phase 2**) | **PRD discrepancy flagged** — recommend keeping in Phase 3 alongside observability stack (`OBS-1`..`OBS-4`). See Decision C-8. |
| Full `25-room / 50-conn / 10-min` load & `2-hr` soak | `PERF-1` (§19) | Phase 2 runs a `10×2×5m` smoke + concurrent judge telemetry; full Phase 3 load/soak runs on hardening. |
| Sentry error tracking, alert emails & structured metrics | `OBS-1`..`OBS-3` (§8.4) | Phase 3 observability pass. |
| Automated daily MongoDB Atlas backup + restore drill | `OPS-1` (§8.3) | Phase 3 DR milestone (includes full `OPS-4` 30-day backup-retention deletion SLA). |
| Operational runbook & chaos/kill-server drill | `DOC-5`, §19 | Phase 3 production hardening. |
| Azure region move (`East Asia` → `Central/South India`) | `docs/notes/phase1-baseline.md` | Revisit only if free/B-series VM quota becomes available in India; measure RTT honestly until then. |
| Video calling, WebRTC, whiteboard, AI hints | §9 Phase 4 | Explicitly out of scope for Phase 2. |

---

## Appendix C. Open architectural decisions for human sign-off

Review and confirm these **9 decisions** before starting `T18` (each lists a concrete recommended default):

| # | Decision | Options | Recommended Default |
| :-: | :--- | :--- | :--- |
| **C-1** | **Per-test judging transport (`T19`, AD-7)** | **(A)** Compile-once (C++20, `192 MiB` / `10 s`) + **one fresh disposable runtime container per test case** (sequential inside single active slot, `128 MiB`, `expected` never enters container)<br>**(B)** Shared container + `docker exec` per test (lower spawn overhead, weaker inter-test PID/UID isolation) | **Option A** — satisfies `PRD.md` §14.3 100%, makes cross-test `/tmp` and UID `10001` PID snooping impossible, zero spoofable stdout framing, low RAM footprint. Evaluate a pre-started empty container pool (`PRD.md` §14.7) only if live cold start exceeds `2 s`/test. |
| **C-2** | **Markdown renderer (`T21`, `INT-4`)** | **(A)** Zero-dependency React JSX AST renderer (`safeMarkdown.tsx`, `~3 KiB`)<br>**(B)** Exact-pinned `react-markdown` + `remark-gfm` + `rehype-sanitize` | **Option A** — `0` new npm deps, zero audit surface, zero `dangerouslySetInnerHTML`, strict `script-src 'self'` compatible, tiny bundle. |
| **C-3** | **Hidden bank tests in `practice` rooms (`T19`, AD-8)** | **(A)** Keep hidden tests hidden even from the owner in `practice` rooms (only `interviewer` in `interview` rooms sees hidden I/O)<br>**(B)** Show hidden I/O to practice room owners | **Option A** — prevents anyone from dumping the starter problem bank by opening a free practice room. |
| **C-4** | **`UIX-9` autocomplete scope (`T20`)** | **(A)** When interviewer turns autocomplete off, it disables for the candidate (interviewer can keep personal setting or follow)<br>**(B)** Disables for both participants | **Option A** — matches verbatim `UIX-9` wording (*"switch them off for the candidate, and the setting is visible to both"*). |
| **C-5** | **Share token DB storage (`T25`, `SC-3`)** | **(A)** Store only SHA-256 hash in MongoDB; display copy-once link on create (can revoke or regenerate anytime)<br>**(B)** Store reversible encrypted token to re-display link later | **Option A** — zero bearer-token leak even on DB dump; matches standard API key / password-reset hygiene. |
| **C-6** | **Candidate seeing `scorecard` (`T25`, `SC-2`)** | **(A)** Candidate sees scores & comments **only after `room.status === "ended"`** (never while `live`)<br>**(B)** Candidate sees live updates | **Option A** — prevents candidate from reading interviewer's notes mid-interview while honoring `SC-2` (*"After the session, both see..."*). |
| **C-7** | **Replay idle-gap compression (`T24`, `RP-2`)** | **(A)** Default playback skips pauses `> 3 s` (with a toggle to `"Real-time pauses"`), scrubber timestamps remain exact<br>**(B)** Always play real wall-clock pauses | **Option A** — dramatically better UX for reviewing 45-minute interviews while preserving exact timestamps and byte-exactness (`RP-4`). |
| **C-8** | **`MET-1` / `GET /api/v1/admin/metrics` discrepancy** | **(A)** Defer `MET-1` to **Phase 3** (following §8.4) and document the §13.1 table discrepancy<br>**(B)** Pull a minimal `GET /api/v1/admin/metrics` into Phase 2 | **Option A** — keeps Phase 2 focused on its core gate (*"complete mock interview end to end"*), pairing metrics cleanly with Phase 3 observability. |
| **C-9** | **Interview room participant cap (`T20`, `INT-1`)** | **(A)** Strict max **2 participants** (1 interviewer + 1 candidate; 3rd joiner receives `409 INTERVIEW_ROOM_FULL`)<br>**(B)** Allow optional read-only `viewer` observers (3rd–6th participants) | **Option A** — matches verbatim `INT-1` (*"exactly one interviewer and one candidate"*), simplifies lobby/privacy/follow/authorship UX, and avoids unrequested observer edge cases during the Phase 2 gate. Add opt-in observers later only if requested. |

---

## Appendix D. Security, Windows & review checklists

### D.1 When to stop and review raw code before pushing

Pause for a full raw-diff security review after:
- **`T18`** (`problems` vs `problem_tests` split + sample originality review)
- **`T19`** (`executor.ts` PID-1 OOM fix + `POST /judge` + `submit:result` per-socket isolation + `INT-5` canary tests)
- **`T20`** (Hocuspocus server-side `readOnly` enforcement + single-candidate atomic join)
- **`T21`** (`safeMarkdown.tsx` XSS check + `PB-4` byte/count caps + wire capture)
- **`T23`** (`clientMapRepo` + `hocuspocus.ts` anti-forgery proof)
- **`T24`** (compaction crash-safety + replay pagination bounds + deleted-room `404`)
- **`T25`** (`shareTokenHash` + instant revoke `404` + reflection privacy + Caddy `/s/*` headers)
- **`T26`** (`DELETE /api/v1/me` cascade + old-slug `404` + transfer barrier)

### D.2 Windows PowerShell reminders

- PowerShell 5.1 does not support `&&` or `||` — chain commands with `;` and inspect `$LASTEXITCODE`.
- Always use `curl.exe` (not `curl`, which aliases `Invoke-WebRequest`) when inspecting live response headers.
- Docker Desktop must be running for `test:runner:integration`, `test:sandbox`, and `test:problem-bank`.
- Never commit `.env`, `.pem`, test cookies, share tokens, or the 13 pre-existing untracked `docs/notes/*.md` files.

### D.3 Quick diff-review checklist before every PR

- [ ] No new service, daemon, open port, or Docker socket mount on `apps/server`.
- [ ] Every new write endpoint has `requirePrincipal`/`requireUser`, server-side role check, CSRF (`X-Requested-With: pairprep`), Zod `.strict()`, rate limit, and Mongoose `{ returnDocument: "after" }`.
- [ ] Zero hidden test inputs/outputs in client DTOs, Socket.IO broadcasts, `events`, logs, or share links.
- [ ] Zero hardcoded dark/slate Tailwind classes (semantic tokens from `apps/web/src/styles/tokens.css` only).
- [ ] Zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or inline `<script>` (Mozilla Observatory `A+` preserved).
- [ ] `npm run perf:budget`, `0` axe violations, `360 px` `scrollWidth <= innerWidth`, and `gitleaks` all pass.

End of Phase 2 task guide.
