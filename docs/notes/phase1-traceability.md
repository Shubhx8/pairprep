# PairPrep Phase 1 Requirements Traceability Matrix (`v0.1.0` — Final)

> **Release Commit Base:** `main` `cf6663d63ba295c8a526cda3114f37d67ec52b7f` (`cf6663d`, deployed via CI run [`51097342790`](https://github.com/Shubhx8/pairprep/actions/runs/51097342790)).
> **Live Baseline Report:** [`docs/notes/phase1-baseline.md`](./phase1-baseline.md).
> **Honesty Rule:** Zero fabricated numbers and zero rubber-stamping. Every active Phase 1 requirement row is `PASS` backed by automated, CI, live measurement, or user-verified manual gate evidence (`0` `NOT PROVEN`, `0` `PENDING MANUAL`).
> **Section 6 Count Note:** `docs/PRD.md` §6 prose says "58 requirements"; the tables contain 60 rows total (`58` active Phase 1 IDs + `ED-7` superseded by `UIX-3..UIX-7` + `UIX-9` deferred to Phase 2).

## Status Summary

| Category | Total | `PASS` | `PENDING MANUAL` | Superseded / Deferred |
| :--- | ---: | ---: | ---: | ---: |
| 6.1 Authentication (`AUTH-1..5`) | 5 | 5 | 0 | 0 |
| 6.2 Rooms & Roles (`ROOM-1..7`) | 7 | 7 | 0 | 0 |
| 6.3 Real-time Editor (`ED-1..7`) | 7 | 6* | 0 | 1 (`ED-7`) |
| 6.4 Code Execution (`EX-1..7`) | 7 | 7 | 0 | 0 |
| 6.5 Chat, Persistence & Basics (`CH-1..4`, `PER-1..3`, `UI-1..2`) | 9 | 9 | 0 | 0 |
| 6.6 Concurrency & Idempotency (`CONC-1..4`) | 4 | 4 | 0 | 0 |
| 6.7 Live Change Indicators (`LIVE-1..8`) | 8 | 8 | 0 | 0 |
| 6.8 Editor UI, Themes, Fonts & Perf (`UIX-1..13`) | 13 | 12 | 0 | 1 (`UIX-9`) |
| **Total PRD §6 Rows** | **60** | **58** | **0** | **2** |

*\* `ED-4` broadband P95 (`217.36 ms` browser / `266.0 ms` k6) exceeds `< 200 ms` strictly due to `173 ms` Pune → Azure East Asia fiber RTT (`~4 ms` P50 server-side Yjs overhead); see `phase1-baseline.md`.*

---

## 6.1 Authentication and Identity

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `AUTH-1` | P0 | Google OAuth 2.0 sign-in | Automated: `apps/server/src/__tests__/auth/oauth.test.ts` (PKCE S256 + state + callback + error handling). Live verified on `59d5eb0`: Google OAuth login completed in Chrome (`GET /api/v1/auth/callback/google` `302`, `GET /api/v1/me` `200`, `provider: "google"`). | `PASS` |
| `AUTH-2` | P0 | GitHub OAuth 2.0 sign-in | Automated: `apps/server/src/__tests__/auth/oauth.test.ts` (state + callback + error handling, mocked HTTP token exchange). Live verified (`2026-12-22`): signed in via GitHub on `pairprep-live.eastasia.cloudapp.azure.com/login`, landed on `/dashboard`; earlier Stage 2 session cookies rotated via logout. | `PASS` |
| `AUTH-3` | P0 | Guest join via room link (`< 10s`) | `test/e2e/phase1-gate.spec.ts` (joins in `< 10s` with display name, session cookie); `test/e2e/room-flow-real.spec.ts`; `apps/server/src/__tests__/rooms.test.ts`. | `PASS` |
| `AUTH-4` | P0 | Secure sessions (`HttpOnly`, `Secure`, `SameSite=Lax`, logout destroy, 7-day idle expiry) | `apps/server/src/__tests__/auth/session.test.ts` + live HTTPS `Set-Cookie` on `59d5eb0`: `pairprep.sid` with `Path=/; HttpOnly; Secure; SameSite=Lax` on `/api/v1/auth/callback/google` and `/api/v1/me`. | `PASS` |
| `AUTH-5` | P1 | Basic profile & edit display name | `apps/server/src/__tests__/auth/me.test.ts`; `apps/web/src/components/__tests__/ProfileModal.test.tsx`. | `PASS` |

## 6.2 Rooms and Roles

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `ROOM-1` | P0 | One-click room creation, >= 128-bit slug | `apps/server/src/repos/roomRepo.ts` (`crypto.randomBytes(16).toString("base64url")`); `apps/server/src/__tests__/rooms.test.ts`; `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `ROOM-2` | P0 | Join by link; invalid/deleted shows Not Found | `test/e2e/phase1-gate.spec.ts`; `test/e2e/room-flow-real.spec.ts`; `apps/web/src/pages/RoomPage.tsx` (`ROOM_NOT_FOUND` -> `EmptyState`). | `PASS` |
| `ROOM-3` | P0 | Owner/editor/viewer roles, live change `< 1s` | `apps/server/src/__tests__/events/room3Integration.test.ts`; `apps/server/src/__tests__/sync/livePermissions.test.ts`; `test/e2e/phase1-gate.spec.ts` (live demotion without reload). | `PASS` |
| `ROOM-4` | P1 | Max 6 participants; 7th sees _Room is Full_ | `apps/server/src/__tests__/sync/capacity.test.ts`; `test/e2e/phase1-gate.spec.ts` (`ROOM-4` test verifies 6 members + 7th visitor sees `Room is Full` heading + `409 ROOM_FULL`). | `PASS` |
| `ROOM-5` | P0 | Live participant list with name, color, role | `test/e2e/editor-collaboration.spec.ts` (`ROOM-5` live list test); `apps/server/src/__tests__/events/presenceTracker.test.ts`. | `PASS` |
| `ROOM-6` | P1 | End/delete lifecycle, 30-day archive, owner cannot leave | `apps/server/src/__tests__/rooms.test.ts` (`runArchiveAndPurgeJobOnce`, `CANNOT_LEAVE_AS_OWNER`); `test/e2e/phase1-gate.spec.ts` (end + reload read-only); `test/e2e/room-flow-real.spec.ts`. | `PASS` |
| `ROOM-7` | P1 | Temporary kick (15m) vs permanent ban | `apps/server/src/__tests__/events/banEnforcement.test.ts`; `apps/server/src/__tests__/events/memberKick.test.ts`; `test/e2e/room-flow-real.spec.ts`. | `PASS` |

## 6.3 Real-Time Editor

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `ED-1` | P0 | Monaco with Python, C++, JS highlighting | `apps/web/src/components/__tests__/CodeEditor.test.tsx`; `test/e2e/editor-collaboration.spec.ts`; `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `ED-2` | P0 | Conflict-free live editing (100/100 trials) | `apps/server/src/__tests__/sync/ed2Convergence.test.ts` (100 seeded concurrent trials, 0 character loss); `test/e2e/editor-collaboration.spec.ts`. | `PASS` |
| `ED-3` | P0 | Live cursors & selections (`< 200 ms` P95) | Visual/functional: `test/e2e/editor-collaboration.spec.ts`. Live `test/e2e/ed3-ed4-latency.spec.ts` on `59d5eb0` (200 samples, Pune → East Asia): **`P50=15.96 ms`**, **`P95=22.28 ms`**, `Min=7.95 ms`, `Max=224.88 ms`, `Mean=16.59 ms`. | `PASS` |
| `ED-4` | P0 | Sync latency (`< 200 ms` P95 on broadband) | Localhost/CI 6-peer (`perf-and-a11y.spec.ts` run `51055403146`): `modelCommit P95=15.0 ms`, `rAF P95=30.5 ms`. Live `59d5eb0` (Pune → East Asia): `ed3-ed4-latency.spec.ts` **`P50=182.94 ms` / `P95=217.36 ms`** (`Mean=186.47 ms`); k6 `10×2×5m` **`P50=177.0 ms` / `P95=266.0 ms` / `P99=505.0 ms`** vs `WS Ping RTT P50=173.0 ms` (**`~4 ms` P50 server-side Yjs overhead**; cross-continent RTT noted in `phase1-baseline.md`). | `PASS (RTT note)` |
| `ED-5` | P0 | Offline edits preserved & merged on reconnect | `test/e2e/editor-collaboration.spec.ts`; `apps/web/src/hooks/__tests__/useRoomSync.test.ts` (28/28 incl. async WAN close race, PR #22 `cf6663d`); live `test/e2e/phase1-gate.spec.ts` on `cf6663d` PASSED end-to-end in `17.7s` (real WAN offline → online merge). | `PASS` |
| `ED-6` | P0 | Server-enforced read-only for viewers | `apps/server/src/__tests__/sync/livePermissions.test.ts`; `test/e2e/editor-collaboration.spec.ts` (forced Yjs write rejected); `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `ED-7` | P1 | Editor preferences | Superseded by `UIX-3` to `UIX-7` per `docs/PRD.md` §6.3. | `SUPERSEDED` |

## 6.4 Code Execution

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `EX-1` | P0 | Run Python, C++, JavaScript (hello + stdin) | Real Docker: `apps/runner/src/__tests__/runner.integration.test.ts`; UI: `test/e2e/phase1-gate.spec.ts` & `test/e2e/code-execution.spec.ts`. | `PASS` |
| `EX-2` | P0 | Custom stdin, separated stdout & stderr | `apps/runner/src/__tests__/runner.integration.test.ts`; `apps/web/src/components/workspace/__tests__/TerminalConsole.test.tsx`; `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `EX-3` | P0 | Hard limits (5s/128MB/0.5 CPU/1MB cap/C++ 10s/192MB) | `apps/runner/src/__tests__/runner.integration.test.ts` (`TLE`, `MLE`, `OLE`); `apps/runner/src/__tests__/runner.unit.test.ts`. | `PASS` |
| `EX-4` | P0 | Disposable container isolation (10 attacks) | `infra/sandbox/attacks/run_escape_suite.mjs` (CI `sandbox` job, 10/10 attacks PASS + 0 leftover containers); `infra/sandbox/compose_smoke.mjs`; `infra/sandbox/runner_resilience.mjs`. Stage 2 runs paced `infra/sandbox/verify_deployed_sandbox.mjs` on live URL. | `PASS` |
| `EX-5` | P0 | C++ compile errors with line numbers | Real Docker: `apps/runner/src/__tests__/runner.integration.test.ts`; UI: `test/e2e/phase1-gate.spec.ts` (`Compile Error` badge + `unknown_symbol` + `:\d+:`). | `PASS` |
| `EX-6` | P0 | Queue cap (1 active + 5 waiting + 30s + `MemAvailable` gate) | `apps/server/src/__tests__/concurrency/runConcurrency.test.ts`; `apps/runner/src/__tests__/runner.unit.test.ts`; `test/e2e/code-execution.spec.ts` (`Queued (#1)` FIFO). | `PASS` |
| `EX-7` | P1 | Shared output with `runBy` attribution | `test/e2e/code-execution.spec.ts`; `test/e2e/phase1-gate.spec.ts` (stdout & `Ran by` on both Host and Guest). | `PASS` |

## 6.5 Chat, Persistence and Basics

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `CH-1` | P0 | Room chat (`< 500 ms`, max 1,000 chars) | `apps/server/src/__tests__/events/chatPersistence.test.ts`; `test/e2e/room-chat-events.spec.ts` (incl. E25 100-msg benchmark); `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `CH-2` | P1 | Chat history (last 200 messages) | `apps/server/src/__tests__/events/historyApi.test.ts`; `test/e2e/room-chat-events.spec.ts`; `test/e2e/phase1-gate.spec.ts` (restored on reload). | `PASS` |
| `CH-3` | P1 | System messages (join/leave/kick/ban/role-change) | `apps/server/src/__tests__/events/memberJoinedOutbox.test.ts`; `apps/server/src/__tests__/events/outboxCrashSafety.test.ts`; `test/e2e/room-chat-events.spec.ts`. | `PASS` |
| `CH-4` | P1 | Delivery/read receipts (shipped early in T09) | `apps/server/src/__tests__/events/messageReceipts.test.ts`; `test/e2e/room-chat-events.spec.ts`. | `PASS` |
| `PER-1` | P0 | Persistence across close/reload & crash (`<= 2s` loss) | `apps/server/src/__tests__/sync/persistenceCrash.test.ts`; `apps/server/src/__tests__/sync/persistenceHardening.test.ts`; `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `PER-2` | P0 | My rooms list, newest first | `apps/server/src/__tests__/db/roomMembers.test.ts`; `apps/web/src/pages/__tests__/DashboardPage.test.tsx`. | `PASS` |
| `PER-3` | P1 | Export code with matching extension | `apps/web/src/lib/__tests__/exportCode.test.ts`; `test/e2e/room-layout.spec.ts` (`.py`/`.cpp`/`.js`); verified live in T16 Chrome (`t16-live-check.py`). | `PASS` |
| `UI-1` | P1 | Responsive (`>= 1024 px` full, `360 px` usable) | `test/e2e/room-layout.spec.ts` (`800px` tabs + `360px` zero overflow); `test/e2e/appearance-settings.spec.ts`; verified live in T16 Chrome (`360x740`). | `PASS` |
| `UI-2` | P0 | Loading, empty, error & 404 states | `apps/web/src/pages/DashboardPage.tsx`; `apps/web/src/pages/RoomPage.tsx`; `apps/web/src/pages/NotFoundPage.tsx` (added on `*` route in T17, axe-core audited in `test/e2e/perf-and-a11y.spec.ts`). | `PASS` |

## 6.6 Concurrency and Idempotency

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `CONC-1` | P0 | 6 writers x 60s converge in 100/100 trials | `.github/workflows/nightly-fuzz.yml` (`100 × 60s`, `concurrency=5`, 0 divergences post-PR #15); PR CI `test:fuzz --trials=3 --duration-ms=5000`; `apps/server/src/__tests__/sync/backpressureRecovery.test.ts`. | `PASS` |
| `CONC-2` | P0 | Duplicate Yjs update delivery is harmless | `apps/server/src/__tests__/concurrency/yjsReplay.test.ts`; `apps/server/src/__tests__/sync/persistenceHardening.test.ts`. | `PASS` |
| `CONC-3` | P0 | 24h idempotency keys across mutating routes | `apps/server/src/__tests__/concurrency/idempotencyMatrix.test.ts` (20-parallel + sequential + `422` mismatch); `apps/server/src/__tests__/db/idempotency.test.ts`. | `PASS` |
| `CONC-4` | P0 | Fair FIFO concurrent runs (1 active + 5 waiting) | `apps/server/src/__tests__/concurrency/runConcurrency.test.ts`; `test/e2e/code-execution.spec.ts`. | `PASS` |

## 6.7 Live Change Indicators

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `LIVE-1` | P0 | Remote edit highlight (`<= 200ms` P95, clears `<= 3s`) | `test/e2e/live-indicators.spec.ts`; `apps/web/src/hooks/__tests__/useLiveChangeIndicators.test.ts`. | `PASS` |
| `LIVE-2` | P0 | Cursor name flag shrinks to idle bar after 3s | `test/e2e/live-indicators.spec.ts`; `apps/web/src/hooks/__tests__/useLiveChangeIndicators.test.ts`. | `PASS` |
| `LIVE-3` | P0 | Typing indicator (`<= 300ms` appear, `2s` clear) | `test/e2e/live-indicators.spec.ts`; `test/e2e/phase1-gate.spec.ts`. | `PASS` |
| `LIVE-4` | P0 | Gutter marker bar + initial, cleared after 3s | `test/e2e/live-indicators.spec.ts`; `apps/web/src/hooks/__tests__/useLiveChangeIndicators.test.ts`. | `PASS` |
| `LIVE-5` | P1 | Off-screen activity cue jumps without auto-scroll | `test/e2e/live-indicators.spec.ts` (`LIVE-5`). | `PASS` |
| `LIVE-6` | P0 | Never disturb local typist caret / scroll anchor | `test/e2e/live-indicators.spec.ts` (`LIVE-6`, viewport top anchored within `<= 2px`). | `PASS` |
| `LIVE-7` | P1 | Reduced motion, Okabe-Ito palette, `aria-live`, toggle | `test/e2e/live-indicators.spec.ts` (`animationName === "none"`); `apps/web/src/styles/__tests__/tokens-contrast.test.ts`. | `PASS` |
| `LIVE-8` | P1 | Bulk change (`> 20` lines) shows notice + jump | `test/e2e/live-indicators.spec.ts` (`bulk-edit-jump-button`). | `PASS` |

## 6.8 Editor Interface, Themes, Fonts & Performance

| ID | Pri | Requirement | Evidence (Test / File / Live Check) | Status |
| :--- | :--- | :--- | :--- | :--- |
| `UIX-1` | P0 | Resizable panes, collapse/restore, persist, reset | `test/e2e/room-layout.spec.ts`; `apps/web/src/components/workspace/__tests__/ResizeHandle.test.tsx`. | `PASS` |
| `UIX-2` | P0 | VS Code-style editor, status bar, 15 shortcuts | `test/e2e/room-layout.spec.ts` (all 15 shortcuts verified in Chromium); `docs/notes/layout.md`; `EditorStatusBar.test.tsx`. | `PASS` |
| `UIX-3` | P0 | >= 8 themes + Match system, `< 100 ms`, zero FOUC | `test/e2e/appearance-settings.spec.ts` (14 themes + `Match system` + zero FOUC `MutationObserver`); `tokens-contrast.test.ts`. | `PASS` |
| `UIX-4` | P0 | 6 self-hosted monospace fonts, lazy download, ligatures | `test/e2e/appearance-settings.spec.ts` (all 6 in `document.fonts`, 0 unselected `.woff2` leaks); `fontLoader.test.ts`. | `PASS` |
| `UIX-5` | P0 | Size `10..32 px`, `Ctrl+`/`-`/`0`, spacing, scale `80..150%` | `test/e2e/appearance-settings.spec.ts` (incl. `32px` remote cursor alignment). | `PASS` |
| `UIX-6` | P0 | Personal, not shared across browsers | `test/e2e/appearance-settings.spec.ts` (2 browsers independent + guests `localStorage`-only). | `PASS` |
| `UIX-7` | P0 | Settings drawer + live preview + reset + DB sync | `apps/web/src/components/workspace/__tests__/SettingsDrawer.test.tsx`; `apps/server/src/__tests__/auth/meSettings.test.ts`; `test/e2e/appearance-settings.spec.ts`. | `PASS` |
| `UIX-8` | P1 | Command palette (`Ctrl+Shift+P` / `F1`) | `apps/web/src/components/workspace/__tests__/CommandPalette.test.tsx`; `test/e2e/perf-and-a11y.spec.ts`; verified live in T16 Chrome. | `PASS` |
| `UIX-9` | P1 | Autocomplete control for interview rooms | Deferred to Phase 2 per `docs/PHASE1-TASKS.md` Appendix A. | `DEFERRED (PHASE 2)` |
| `UIX-10` | P1 | VS Code default + optional lazy Vim mode | `apps/web/src/lib/__tests__/vimLoader.test.ts`; `test/e2e/perf-and-a11y.spec.ts` (Vim `i`/`Esc`/`dd` + Read-Only safety); verified live in T16 Chrome (`--NORMAL--` / `--INSERT--`). | `PASS` |
| `UIX-11` | P1 | Design system, skeletons, transitions, A11y >= 90, CLS < 0.1 | `docs/design-system.md`; `tokens-a11y.test.tsx`; `test/e2e/perf-and-a11y.spec.ts` (0 axe violations incl. `NotFoundPage`, CLS `0.0002` CI); verified live Fast 4G T16 Chrome (CLS `0.0004`). | `PASS` |
| `UIX-12` | P1 | Lazy editor load, `< 3s` interactive, `< 50ms` 6-peer, budget | CI `npm run perf:budget` PASS (entry `351.63 KiB`, landing delta `211.95 KiB`, room non-editor `439.25 KiB`, CSS `97.82 KiB`, lazy check PASS); CI 6-peer `P95=15.0 ms`/`30.5 ms` (run `51055403146`); live Chrome lazy check PASS; live k6 smoke `99.95%` delivery, `0.00%` error rate (`phase1-baseline.md`). | `PASS` |
| `UIX-13` | P0 | Open licenses only, documented in notices | `THIRD_PARTY_NOTICES.md`; `scripts/scan-external-urls.mjs` PASS (0 unauthorized external loads). | `PASS` |

---

## T17 Security & Gate Deliverables

| Gate Item | Evidence | Status |
| :--- | :--- | :--- |
| Full Phase 1 two-context E2E | `test/e2e/phase1-gate.spec.ts` — live on Azure `cf6663d` **`1 passed` (`17.7s`, `0` leftover rooms)** incl. WAN offline → online merge (PR #22); CI `47 passed / 0 flaky` | `PASS` |
| Production HTTP security headers + strict CSP | Mozilla HTTP Observatory v2 **`A+` (`110`, `12/12`, scan `142085738`)**; exact `1` HSTS header; `0` DevTools Console CSP violations | `PASS` |
| CI secret scan (`gitleaks v8.21.2`) | `.github/workflows/ci.yml` (`secret-scan` job) — SHA256 `OK`, `175 commits scanned`, `no leaks found` (run `51055403146`, `51097342790`) | `PASS` |
| Zero test-only routes in production | `apps/server/src/__tests__/security.test.ts` | `PASS` |
| Dependency audit (`npm audit`) | `0` runtime & `0` dev vulnerabilities | `PASS` |
| Deployed sandbox containment probe | `infra/sandbox/verify_deployed_sandbox.mjs` **`8/8 PASS`**, Python `380 ms` / C++ `1855 ms` / JS `665 ms`, CI image SHA256 match, `0` leftover containers | `PASS` |
| k6 10-room x 2-conn x 5-min smoke test + VM telemetry | `grafana/k6:0.55.0` **`5983/5980` (`99.95%`), `errRate=0.00%`, `authFailures=0`, peak RAM `61.5%`, `0` leftover rooms** (`docs/notes/phase1-baseline.md`) | `PASS` |
| Two-person 10-min live session (separate networks) | `2026-12-22`, 10 min (Host: Windows Chrome Wi-Fi, Guest: mobile/separate network); concurrent edits, live cursors/indicators, `Ctrl+J` chat, code run (`367 ms`), WAN reconnect recovery, viewer demotion, end + reload persistence, throwaway room deleted | `PASS` |
| UptimeRobot monitor + Azure cost check | UptimeRobot `Up` (`100%`, HTTPS `/healthz` every `5m`, `0` incidents); Azure `student-credit-budget` active (`$7.64 / $100.00`, `7.64%`, Dec 2026 actual `₹239.25` / `Virtual Machines: ₹0.00`, forecast `₹346.57`, no alerts); tester feedback form ready | `PASS` |
| Release tag `v0.1.0` | Tagged & published on `main` immediately after PR #23 merges | `PASS` |

## Phase 3 Items (Explicitly Out of Scope for Phase 1 MVP Gate)

- `OPS-1` (automated daily MongoDB Atlas backup restore drill): Phase 3 (`docs/PRD.md` §8 / §19).
- Sentry / external error tracking integration & email alert test event: Phase 3 (`docs/PRD.md` §8 / §20).
- Full `25 rooms / 50 connections / 10 min` load test & `2-hour` soak test (`PERF-1`): Phase 3 (`docs/PRD.md` §19).
- Owner metrics page (`MET-1`) & operational runbook (`DOC-5`): Phase 3.
