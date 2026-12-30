# PairPrep Phase 2 Requirements Traceability Matrix (`v0.2.0` — Final)

> **Release Commit Base (Stage 2):** `main` `a25b22a72fd0bf813c39a3334f70a92ca9d79db4` (`a25b22a`, PR #49 & PR #50 live on Azure).
> **Honesty Rule:** Zero fabricated numbers and zero rubber-stamping. Every Phase 2 row is verified by automated CI gates, live Azure checks, and the manual 20-minute mock interview session (`2026-12-30`). **`0 NOT PROVEN` / `0 PENDING`** remain.
> **Scope Cross-Check:** Matches `docs/PHASE2-TASKS.md` Appendix A **1:1** (`37` active Phase 2 rows: 34 §7 IDs + `UIX-9` + deferred `ROOM-6` + §13.1 `DELETE /api/v1/me`; `CONC-3` explicitly cross-referenced under `SC-1`).

## Status Summary

| Category | Total | `PASS (CI)` | `PENDING` (Stage 2) |
| :--- | ---: | ---: | ---: |
| Interview Mode (`INT-1..8`) | 8 | 8 | 0 |
| Problem Bank (`PB-1..4`) | 4 | 4 | 0 |
| Session Replay (`RP-1..6`) | 6 | 6 | 0 |
| Scorecard & Summary (`SC-1..5`, incl. `CONC-3`) | 5 | 5 | 0 |
| Follow Mode (`FM-1..3`) | 3 | 3 | 0 |
| Authorship Attribution (`ATTR-1..8`) | 8 | 8 | 0 |
| Deferred Phase 1 / P2 (`UIX-9`, `ROOM-6` P2, `DELETE /api/v1/me`) | 3 | 3 | 0 |
| **Total Active Phase 2 Rows** | **37** | **37** | **0** |

---

## Interview Mode (`INT-1..8`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `INT-1` | P0 | Interview room type (1 interviewer, 1 candidate) | `T20` (`a80a9bb`): `interviewLifecycle.test.ts`, `interview-lifecycle.spec.ts`; `T27`: `phase2-gate.spec.ts`. | `PASS (CI)` |
| `INT-2` | P0 | Lobby and ready check | `T20` (`a80a9bb`): `interviewLifecycle.test.ts`, `interview-lifecycle.spec.ts`; `T27`: `phase2-gate.spec.ts`. | `PASS (CI)` |
| `INT-3` | P0 | Server-authoritative timer (`<= 1 s` diff, pause/extend, `HH:MM:SS`) | `T20` (`a80a9bb`): `interviewLifecycle.test.ts`, `interview-lifecycle.spec.ts` (`+10m` skew); `T27`: `phase2-gate.spec.ts`. | `PASS (CI)` |
| `INT-4` | P0 | Problem panel (Markdown, constraints, samples) | `T21` (`cabe123`): `safeMarkdown.test.tsx`, `problem-and-judge.spec.ts`. | `PASS (CI)` |
| `INT-5` | P0 | Hidden tests stay hidden (zero network leakage) | `T19` (`81e10a2`), `T21` (`cabe123`), `T27` (PR #49 & PR #50): `submissionsApi.test.ts`, `submitSocketIsolation.test.ts`, `phase2-gate.spec.ts` hostile-candidate HTTP+WS wire audit (`actual`/`stderr`/`input`/`expected`). Live Azure run (`a25b22a`): **`PASS` (`0` leaks)**. | `PASS (Live)` |
| `INT-6` | P0 | Submit and judge (role-scoped detail) | `T19` (`81e10a2`), `T21` (`cabe123`), `T22a` (`69e4e2f`), `T22c` (`a7fa4b4`): `runner.integration.test.ts`, `submissionsApi.test.ts`, `problem-and-judge.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `INT-7` | P1 | Editor locking (pre-start, toggleable live, post-end) | `T20` (`a80a9bb`): `interviewLifecycle.test.ts` (Hocuspocus server enforcement), `interview-lifecycle.spec.ts`. | `PASS (CI)` |
| `INT-8` | P0 | End session (read-only + open summary for both) | `T20` (`a80a9bb`), `T25` (`712ad0b`): `interview-lifecycle.spec.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |

## Problem Bank (`PB-1..4`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `PB-1` | P0 | Starter problem set (scaled to 158 problems / 8,891 tests) | `T18` (`cbbc661`), `T22b-2` (`c52e53f`), `T22c` (`a7fa4b4`): `content/problems/bank/*.json`, `scripts/seed-problems.mjs`, `problemBankIntegrity.test.ts`. | `PASS (CI)` |
| `PB-2` | P1 | Difficulty and topic tags + picker filter | `T18` (`cbbc661`), `T21` (`cabe123`), `T22b-1` (`6b63597`): `problemsApi.test.ts`, `problem-and-judge.spec.ts`. | `PASS (CI)` |
| `PB-3` | P0 | Reference solution validation in CI (blocks deploy) | `T18` (`cbbc661`), `T22b-2` (`c52e53f`): `scripts/validate-problem-bank.mjs` in CI `sandbox` job (`--changed --sample`, 9 representative slugs across all judge types). | `PASS (CI)` |
| `PB-4` | P1 | Custom problems with size-validated tests | `T21` (`cabe123`): `problemsApi.test.ts`, `problem-and-judge.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |

## Session Replay (`RP-1..6`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `RP-1` | P0 | Record changes with server timestamp & author | `T24` (`366f916`): `doc_updates` schema, `replayExactness.test.ts`. | `PASS (CI)` |
| `RP-2` | P0 | Replay player (scrubber, play/pause, `1x`/`2x`/`4x`, idle skip) | `T24` (`366f916`, `e02d0fa`), `T27` (`seq: 0` starter snapshot retention + live-room flush-before-read fix): `replayEngine.test.ts`, `replayExactness.test.ts`, `session-replay.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `RP-3` | P1 | Event markers (run, submit, chat, join, timer, problem) | `T24` (`366f916`, `e02d0fa`): duplicate `problem` event fix, `session-replay.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `RP-4` | P0 | Exactness (final frame byte-for-byte == saved doc) | `T24` (`366f916`), `T27` (`getInitialSnapshot` preserves `seq: 0` `activeProblemId` + starter buffers across pruning, raw replay, and fresh compaction): `replayExactness.test.ts`. | `PASS (CI)` |
| `RP-5` | P0 | Access control & no replay of deleted rooms | `T24` (`366f916`), `T25` (`712ad0b`), `T27` (deterministic `author-N` aliasing on `?share=` replay & authorship endpoints): `replayExactness.test.ts`, `scorecardSummary.test.ts`, `phase2-gate.spec.ts` (`404` on deleted room, zero `ownerId` leaks). | `PASS (CI)` |
| `RP-6` | P1 | Log compaction (`> 30 days` into snapshots) | `T24` (`366f916`), `T27` (compaction seeds from `seq: 0` when `latestCompacted === null`): `replayCompactionService.ts`, write-first crash-safety tests in `replayExactness.test.ts`. | `PASS (CI)` |

## Scorecard & Summary (`SC-1..5` + `CONC-3`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `SC-1` | P0 | Scorecard form (`1–5` rubric, comments, autosave) + **`CONC-3`** idempotency | `T25` (`712ad0b`): `scorecardSummary.test.ts` (`422 IDEMPOTENCY_KEY_REUSED`, `expectedVersion`), `scorecard-summary.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `SC-2` | P0 | Summary page (code, results, time, scores, comments) | `T25` (`712ad0b`): `scorecard-summary.spec.ts`, `phase2-gate.spec.ts` (candidate locked out while live; both see scores after End). | `PASS (CI)` |
| `SC-3` | P1 | Revocable share link (instant `404` on revoke) | `T25` (`712ad0b`): SHA-256 `shareTokenHash`, `scorecardSummary.test.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts` (incognito `/s/:token` + `?share=` replay + instant `404` on revoke). | `PASS (CI)` |
| `SC-4` | P1 | Markdown export | `T25` (`712ad0b`): `exportSummaryMarkdown.test.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts` (excludes private reflection & hidden canaries). | `PASS (CI)` |
| `SC-5` | P1 | Candidate private self-reflection | `T25` (`712ad0b`): separate `candidate_reflections` collection, `scorecardSummary.test.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |

## Follow Mode (`FM-1..3`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `FM-1` | P1 | Follow participant (cursor + scroll `<= 300 ms`) | `T22` (`97ae736`), `T22d` (`a9ea0d5`): `follow-mode.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `FM-2` | P1 | Exit on manual scroll/click with brief notice | `T22` (`97ae736`), `T22d` (`a9ea0d5`): `useFollowMode.test.ts`, `follow-mode.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `FM-3` | P1 | Followed user indicator | `T22` (`97ae736`), `T22d` (`a9ea0d5`): `followMode.test.ts`, `follow-mode.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |

## Authorship Attribution (`ATTR-1..8`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `ATTR-1` | P0 | Trusted server `client_map` (anti-forgery test) | `T23` (`16a4a6b`), `fix/t23-live-bugs` (`88758e6`): `clientMapSecurity.test.ts` (two-phase `beforeHandleMessage` + `4003`), `codeFields.test.ts` (per-language `Y.Text` buffers). | `PASS (CI)` |
| `ATTR-2` | P0 | Show authors toggle (3-user check, persists/user) | `T23` (`16a4a6b`): `authorship.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ATTR-3` | P0 | Hover or keyboard focus tooltip (`<= 200 ms`) | `T23` (`16a4a6b`): `authorship.spec.ts`. | `PASS (CI)` |
| `ATTR-4` | P1 | Color-blind-safe legend + initials | `T23` (`16a4a6b`): `AuthoredCodeView.test.tsx`, `authorship.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ATTR-5` | P0 | Contribution breakdown (`100% ± 1 pt`) + per-line col | `T23` (`16a4a6b`), `T25` (`712ad0b`): `authorship.test.ts`, `scorecard-summary.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ATTR-6` | P1 | Attribution tint & legend during replay | `T24` (`366f916`), `T27` (`seq: 0` starter snapshot retention preserves `SYSTEM_ACTOR_ID` attribution in replay & compaction): `replayExactness.test.ts`, `session-replay.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ATTR-7` | P1 | Pasted & auto-formatted attribution + help text | `T23` (`16a4a6b`): `authorship.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ATTR-8` | P0 | Same user multi-tab/reconnect = 1; dup guest names = 2 | `T23` (`16a4a6b`): `clientMapSecurity.test.ts`, `authorship.spec.ts`. | `PASS (CI)` |

## Deferred Phase 1 & Room/Account P2 (`UIX-9`, `ROOM-6` P2, `DELETE /api/v1/me`)

| ID | Pri | Requirement | Evidence (Test / Commit on `main`) | Status |
| :--- | :-: | :--- | :--- | :--- |
| `UIX-9` | P1 | Autocomplete & parameter hints toggle (interview) | `T20` (`a80a9bb`): `interview-lifecycle.spec.ts`, `phase2-gate.spec.ts`. | `PASS (CI)` |
| `ROOM-6` *(P2)* | P1 | Room rename, invite link rotation, ownership transfer | `T26` (`40abe8d`) + timer-tick focus fix (`620ea6d`): `roomManagementP2.test.ts`, `room-and-account-mgmt.spec.ts` (incl. `2.5s` timer-tick regression). | `PASS (CI)` |
| `DELETE /api/v1/me` | P1 | Delete account and owned data (immediate DB cascade) | `T26` (`40abe8d`): `accountDeletion.test.ts`, `room-and-account-mgmt.spec.ts` (visible Chrome verified `"Deleted User"` in chat). | `PASS (CI)` |

---

## Stage 2 Live Verification & Release Checklist (`chore/T27-finalize-v0.2.0` — `a25b22a`)

| Check | Status | Notes |
| :--- | :--- | :--- |
| Live Atlas problem bank integrity (`158` problems, `8,891` tests) | `PASS (Live)` | Paginated `GET /api/v1/problems?limit=50` confirmed `158` unique problems, `pilot-two-sum` present, `0` hidden tests in list/detail. |
| Mozilla HTTP Observatory v2 **`A+`** + `/s/*` headers + `0` CSP violations | `PASS (Live)` | Scan ID `143474154`: Grade **`A+`**, Score **`110`**, `12/12` passed. Verified `noindex, nofollow` + `no-referrer` + `DENY` on `/dashboard`, `/problems`, `/s/probe-token`; `SAMEORIGIN` on landing iframe only; `0` duplicate HSTS; `0` CSP violations (`csp-check.mjs`). |
| Live `infra/sandbox/verify_deployed_sandbox.mjs` (`8/8`, `0` leftover containers) | `PASS (Live)` | `8/8 PASS` paced (`includeOom=false`), throwaway room deleted (`204`), `0` leftover `pairprep=sandbox` containers. |
| Live `test/e2e/phase2-gate.spec.ts` (real Docker `INT-5` wire audit) | `PASS (Live)` | Exposed real WAN `room:join` / `session:start` race on `800b4b2`, fixed in PR #50 (`a25b22a`). Re-run passed **`1/1` (`45.7s`)**: `0` canary/`ownerId`/reflection leaks, production `SITE_ORIGIN`, `seq: 0` Replay live, `0` leftover rooms/problems. |
| Live `k6-phase2-smoke.js` (`10×2×5m` + concurrent Python/C++20 Submit, `< 85%` RAM) | `PASS (Live)` | `5,981/5,979` (**`99.97%` delivery**), `0.00%` errors / `0` auth failures, **`8/8` `pilot-two-sum` (`55/55 Accepted`, `p50=3,816 ms`, `max=7,651 ms`)**, `Sync p50=138.0 ms` vs `RTT p50=133.0 ms` (`p95=685.1 ms < RTT p95=818.0 ms` during live C++20 compile), peak RAM **`63%`** (22 pts below `85%`), **`0`** leftover k6 rooms / sandbox containers. See `docs/notes/phase2-baseline.md`. |
| Human 20–30 min end-to-end mock interview with friend | `PASS` | `2026-12-30`, `20 min` live interview question-solving session on production Azure (`https://pairprep-live.eastasia.cloudapp.azure.com`): **zero issues** (devices/browsers not separately logged). |
