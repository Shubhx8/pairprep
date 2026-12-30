# PairPrep: Phase 3 (Production Hardening) Task Guide

How to harden PairPrep for reliable, observable, auditable production operation — one atomic pull request at a time — starting from clean `main` at **`502f371`** (`v0.2.0` released and deployed live on Azure).

- **Phase:** Phase 3 — Production Hardening (`v0.3.0`)
- **Base Release:** `v0.2.0` (`502f371a4df917aeb3c1d1c3b50831531dce3404`, PR #51)
- **Target Release:** `v0.3.0`
- **Source of Truth (WHAT):** `docs/PRD.md` §8 (**31 Phase 3 requirements**: `SEC-1..7`, `QA-1..6`, `PERF-1..2`, `OBS-1..5`, `MET-1`, `DOC-1..5`, `OPS-1..5`), §10 (architecture), §18–§20 (deploy, testing, metrics & alerts).
- **This Guide (HOW):** Verified `502f371` file paths and line numbers, exact API/DTO/DB/CI/script designs, bundle & VM RAM guardrails, verification steps, failure playbooks, and `v0.3.0` release gate criteria.
- **Scope & Numbering:** Continues cleanly from Phase 1 (`T00`–`T17`) and Phase 2 (`T18`–`T27`) across **6 core tasks (`T28`–`T33`)**, with an explicit conditional **`T28b`** coverage-backfill split if measured baseline Vitest coverage falls below PRD §19 thresholds.
- **Status:** `PLANNING — Not Started` (docs-only branch `docs/phase3-plan`).
- **Companion Docs:**
  - `docs/notes/phase3-traceability.md` (skeleton matrix — 31 PRD §8 IDs + 3 carryovers; zero invented `PASS` entries)
  - `docs/releases/v0.3.0.md` (`DRAFT` release-notes skeleton)
  - `docs/notes/phase3-baseline.md` _(created in `T33` strictly from real live measurements — does not exist yet)_

Section anatomy used in every task (`T28`–`T33`, mirroring `docs/PHASE2-TASKS.md` rigor):

1. **Metadata** (ID, Title, Branch, PRD IDs, Priority, Depends On, Effort, Cost/RAM Impact)
2. **Context & Verified Current Code State** (`502f371` file paths + line numbers)
3. **Concrete Deliverables & File-by-File Edit Plan**
4. **Architecture / Design Decisions, Edge Cases & Failure Modes**
5. **Security, Privacy & Budget Rules**
6. **Test & Verification Plan**
7. **Acceptance Criteria** (concrete checkboxes tied to PRD IDs)
8. **Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes**
9. **Companion `study-notes/` Deliverable** (outside git repo)

---

## 0. Ground Rules, Goals & Verified `v0.2.0` Baseline

### 0.1 Goals, Non-Goals & Phase 4 Boundary

**Goals:**

- Make PairPrep trustworthy, observable, recoverable, and honestly benchmarked on its real production Azure VM (`Standard B2ats v2`, `891 MiB` usable RAM).
- Close all 3 known `v0.2.0` carryovers (`/healthz` dynamic version + `GIT_SHA`, dev-only `SITE_ORIGIN` fallback, `< 640px` live-practice Replay access).
- Close all 13 missing/partial PRD §8 requirements (`SEC-6`, `QA-1`, `OBS-2`, `OBS-5`, `MET-1`, `PERF-1..2`, `OPS-1`, `DOC-1..5`) and re-verify/tighten all 18 mostly-done/shipped IDs (incl. real gaps found in `OBS-1`, `SEC-7`, and `OPS-5`).
- Ship `v0.3.0` only when `docs/notes/phase3-traceability.md` reaches `0 PENDING` / `0 NOT PROVEN` with real CI and live Azure evidence.

**Non-Goals (Explicitly Out of Scope for Phase 3):**

- **Zero new end-user collaborative product features** beyond owner-only metrics (`MET-1`), owner moderation controls (`SEC-7`), and the tiny `< 640px` Replay link carryover.
- **Phase 4 (`docs/PRD.md` §9) stays completely out of scope until `v0.3.0` passes its gate:**
  - `P4-1`: WebRTC voice/video calling and screen share
  - `P4-2`: Opt-in AI hints
  - `P4-3`: Post-submission complexity feedback
- **No heavy resident VM daemons:** No Prometheus server, Grafana, Loki, Redis, self-hosted Sentry, or duplicate staging stack on the `891 MiB` usable-RAM VM.
- **No production rate-limit weakening** to accommodate load testing (`10 rooms/user/hr` stays enforced in prod; `T33` uses `>= 3` dedicated test accounts).

### 0.2 Git Workflow, Repo Hygiene & Standard Commands

1. Always branch from clean, synced `main`: `git checkout main && git pull && git checkout -b <branch>`.
2. One task = one atomic PR (`T28`–`T33`, plus conditional `T28b`). Never mix unrelated app changes into docs/infra PRs.
3. **Exact-path staging only:** Never run `git add .`, `git add -A`, or `git add docs/notes/`. Explicitly protect all **13 pre-existing untracked `docs/notes/*.md` files** (`pairprep-t09-*`, `room-workspace-product-quality-audit.md`, `t09-*`).
4. **No secrets, cookies, or tokens in git/logs/PRs:** Any temporary live-test cookie files live strictly outside the repo (`scratch/` or user temp dir) and are deleted immediately after teardown.
5. **Local `study-notes/` stays outside the git repo** (`../study-notes/`). Update it with an interview-ready note after every implemented task.
6. **Note on `.prettierignore`:** Line 8 ignores `docs/`, so `npm run format:check` skips Markdown files under `docs/`. Run `npx prettier --check --ignore-path NUL <file>` (Windows PowerShell) or `npx prettier --check --ignore-path /dev/null <file>` (Linux/macOS) when reviewing docs; keep `.prettierignore` unchanged unless a task explicitly updates it.
7. All **4 PR CI jobs** must pass (`Secret Scan (gitleaks)`, `Lint, Typecheck, Test & Build`, `End-to-End Tests (Playwright)`, `Sandbox Escape & Abuse Suite`). After squash-merge to `main`, watch `Build Container & Deploy to Azure VM` + confirm `/healthz` HTTP `200` (`"db":"ok"`, `"sandbox":"ok"`).

| Command                                              | Meaning                                                                 | Must pass before merge                  |
| :--------------------------------------------------- | :---------------------------------------------------------------------- | :-------------------------------------- |
| `npm run format:check`                               | Prettier check across non-ignored files                                 | yes                                     |
| `npm run lint`                                       | ESLint across all workspaces                                            | yes                                     |
| `npm run typecheck`                                  | Build `@pairprep/shared` + strict `tsc --noEmit`                        | yes                                     |
| `npm run test`                                       | Vitest unit & integration suites (MongoDB `127.0.0.1:27017`)            | yes (coverage gated in `T28`/`T28b`)    |
| `npm run test:fuzz -- --trials=3 --duration-ms=5000` | Yjs convergence fuzz (PR CI)                                            | yes                                     |
| `npm run test:runner:integration`                    | Vitest runner suite (`vitest.sandbox.config.ts`)                        | yes when runner/judging changes         |
| `npm run test:sandbox`                               | 10-attack Docker escape & abuse suite                                   | yes (runs in CI)                        |
| `npm run test:problem-bank`                          | Problem-bank reference validation (`--changed --sample` in CI)          | yes (runs in CI)                        |
| `npm run build`                                      | Build `@pairprep/shared`, `apps/server`, `apps/runner`, `apps/web`      | yes                                     |
| `npm run perf:budget`                                | Raw KiB caps + lazy-chunk isolation (`scripts/check-bundle-budget.mjs`) | yes                                     |
| `npm run test:e2e`                                   | Playwright Chromium E2E + `@axe-core/playwright`                        | yes                                     |
| `npm audit --omit=dev`                               | Production dependency vulnerability audit                               | yes (`0` critical; `0` unaccepted high) |

### 0.3 The Standard Wrapper (Prepend to Every Agent Prompt)

```text
You are working on PairPrep Phase 3 (Production Hardening, base main 502f371 / v0.2.0).
Follow AGENTS.md, docs/PRD.md (§8, §10, §18-§20), and docs/PHASE3-TASKS.md.

Rules for this task:
1. Before writing code: restate the task; quote verbatim PRD IDs and acceptance criteria;
   list assumptions/open questions; propose an exact file touchlist, every new dependency
   (prefer 0; exact-pin >= 14 days old; update THIRD_PARTY_NOTICES.md), and a test plan.
   STOP and wait for my approval.
2. Live Azure VM is Standard B2ats v2 (2 vCPUs, 891 MiB usable RAM, 2.0 GiB swap).
   Never add resident daemons (Prometheus, Grafana, Redis, staging stack), open new ports,
   mount the Docker socket into apps/server, or weaken prod rate limits/CSP/RAM caps.
3. Work on branch <BRANCH>. Stage exact paths only — never touch, stage, or commit the
   13 pre-existing untracked docs/notes/*.md files. Keep study-notes/ outside the repo.
4. Preserve all Phase 1 & Phase 2 features, Mongoose 9 returnDocument: "after", strict
   Zod .strict() validation, CSRF header (X-Requested-With: pairprep), Observatory A+
   strict CSP (110/110, 12/12), WCAG 2.1 AA (0 axe violations), 360px 0px overflow, and
   perf:budget caps (App Entry <= 380 KiB, Room Non-Editor <= 480 KiB, App CSS <= 120 KiB).
5. Zero secrets, cookies, share tokens, source code, or chat text in repo, logs, Sentry,
   or PR descriptions. Never fabricate numbers or skip/weaken tests.
6. Run format:check, lint, typecheck, test, build, perf:budget (plus task-specific CI,
   coverage, audit, or live verification) and paste REAL command output.
7. Finish with: (a) summary of changes; (b) exact manual verification steps; (c) PRD ID
   to test/evidence table; (d) anything NOT verified; (e) risks/follow-ups; (f) detailed
   interview-ready note in ../study-notes/<task>.md + README index update (outside git).
```

### 0.4 Operating Constraints & Exact `v0.2.0` Verified Baseline

| Category                          | Verified `v0.2.0` Value / Cap                                                                                                                                                                      | Headroom / Phase 3 Implication                                                                                                                                                         |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Azure VM                          | `Standard B2ats v2`, 2 vCPUs, `891 MiB` usable RAM (`913,320 kB`), `2.0 GiB` swap, East Asia                                                                                                       | Idle/20-VU WS uses `~58–63%` RAM (`337–352 MiB` available); live C++20/Python container spikes briefly to `~69%`; swap `153–157 MiB` during `10×2×5m`. **Hard abort cap: `85%`.**      |
| Container Memory Caps             | `infra-api-1`: `512M` limit (`--max-old-space-size=384`), `84–95 MiB` used; `infra-runner-1`: `128M` (`--max-old-space-size=64`), `25–26 MiB` used; `infra-caddy-1`: `32–34 MiB` used              | Any SDK or metrics buffer added to `api` must stay `< 10 MiB` RSS; zero in-VM backup dumps or heavy telemetry agents.                                                                  |
| `App Entry JS`                    | **`357.55 / 380 KiB`** (raw)                                                                                                                                                                       | **`~22.45 KiB` headroom.** Keep Sentry Web & `MET-1` UI out of eager entry closure or ultra-minimal lazy import!                                                                       |
| `Room Non-Editor JS`              | **`475.42 / 480 KiB`** (raw)                                                                                                                                                                       | **`~4.58 KiB` headroom.** **Critical:** do NOT add eager imports to `RoomPage.tsx`, `CollaborativeEditor.tsx`, `SettingsDrawer.tsx`, or `CommandPalette.tsx`!                          |
| `App CSS`                         | **`115.11 / 120 KiB`** (raw)                                                                                                                                                                       | **`~4.89 KiB` headroom.** Reuse existing Tailwind semantic tokens from `apps/web/src/styles/tokens.css`.                                                                               |
| `Landing Delta / Combined`        | Caps: `260 KiB` / `640 KiB`                                                                                                                                                                        | `Lazy Isolation Check: PASS` (0 Monaco/Vim in entry, landing, login, dashboard, or `RoomPage` shell).                                                                                  |
| Security Headers                  | Mozilla HTTP Observatory v2 Scan **`143474154`** — Grade **`A+`**, Score **`110`**, **`12/12` passed**                                                                                             | Zero duplicate HSTS; `0` browser CSP violations; `/dashboard`, `/problems`, `/r/*`, `/s/*` have `noindex, nofollow` + `no-referrer` + `DENY`; `/landing-page/*` has `SAMEORIGIN` only. |
| Sandbox Containment               | `infra/sandbox/verify_deployed_sandbox.mjs`: **`8/8 PASS`** (paced, `includeOom=false`), `0` leftover `pairprep=sandbox`                                                                           | CI runs full 10-attack escape suite + `runner.integration` + `runner_resilience` + `validate-problem-bank.mjs --changed --sample`.                                                     |
| Secret Scanning                   | `gitleaks v8.21.2` (SHA256-pinned in `.github/workflows/ci.yml:178-192`)                                                                                                                           | Scans full git history on every PR (`0` leaks).                                                                                                                                        |
| Rate Limits                       | `roomCreationLimiter`: **`10 rooms/user/hr`** (`roomRateLimiter.ts:10`); API `100/min/IP`; runs `15/min/room` (`runRateLimiter.ts:84`)                                                             | Never weaken in prod; `T33` uses `>= 3` dedicated test accounts (`10 + 10 + 5`) for `25`-room load tests.                                                                              |
| `10×2×5m` k6 Baseline (`a25b22a`) | `5,981` sent / `5,979` recv (**`99.97%`**), `0.00%` error / `0` auth failures, `8/8` `pilot-two-sum` (`55/55 Accepted`, Py mean `2,698 ms`, C++20 mean `6,007 ms`, `p50=3,816 ms`, `max=7,651 ms`) | `Sync p50=138.0 ms` vs `RTT p50=133.0 ms` (`~5 ms` server overhead); `Sync p95=685.1 ms < RTT p95=818.0 ms` during live C++20 compile. Peak VM RAM **`63%`** (22 pts below `85%`).     |
| Atlas Problem Bank                | `158` unique problems, `8,891` verified tests, `0` hidden tests leaked                                                                                                                             | Backup sizing in `T30` must account for `problems`, `problem_tests`, rooms, `doc_updates`, `doc_snapshots`, `events`, `submissions`, `scorecards`.                                     |

### 0.5 Verified Current-State Audit Summary (31 PRD §8 IDs + 3 Carryovers)

**18 Mostly-Done / Shipped IDs** _(verify, close real minor gaps, record in `phase3-traceability.md`):_

- `SEC-1` (rate limiting), `SEC-2` (Zod validation & body caps), `SEC-3` (Observatory `A+` `110`), `SEC-4` (sandbox hardening & escape suite), `SEC-5` (`gitleaks` CI), `SEC-7` _(gap: room kick/ban implemented, owner-admin disable endpoint/UI missing — audited in `T30`)_
- `QA-2` (integration tests), `QA-3` (Playwright J1 E2E), `QA-4` (PR CI pipeline), `QA-5` (CD rollback handler exists in `ci.yml:301-372`; drill in `T30`), `QA-6` (`axe` checks)
- `OBS-1` _(gap: `pino` redacts secrets/code, but `logger.ts` does NOT yet emit hashed `userId` or `roomId`, nor list `chat`/`message`/`shareToken` in `redact.paths` — fixed in `T29`)_, `OBS-3` (external 5m uptime monitor — verify email/2-fail config in `T30`), `OBS-4` (`/healthz` — dynamic version/`GIT_SHA` fixed in `T28`)
- `OPS-2` (SIGTERM graceful flush — verify `<= 10s` reconnect drill in `T30`), `OPS-3` (lockfile + SHA-pinned GHCR images), `OPS-4` (`DELETE /api/v1/me` shipped in `T26`; external backup retention aligned in `T30`), `OPS-5` _(gap: `/privacy` & `/terms` still claim "no self-service deletion" and omit Phase 2/Sentry items — updated in `T32`)_

**13 Missing / Partial IDs:**

- `SEC-6` (`T28`): no `.github/dependabot.yml` or scheduled `npm audit` CI workflow.
- `QA-1` (`T28` + conditional `T28b`): no Vitest coverage config or thresholds in `vitest.config.ts` / `ci.yml`.
- `OBS-2` (`T29`): no Sentry SDK in `apps/server` or `apps/web`.
- `OBS-5` (`T29`): no in-process runtime metrics collector/snapshot endpoint.
- `OPS-1` (`T30`): no automated daily backup script/workflow or timed `< 1 hr` restore drill.
- `MET-1` (`T31`): no owner-only 7d/30d product & engineering metrics API/page (`users.ts` already has `role: "owner-admin"`).
- `DOC-1..5` (`T32`): stale `README.md` (`Node >= 20`, runner location, port), no committed architecture diagram file matching §10, no `docs/adr/` directory (`>= 6` ADRs), no REST/WS API reference beyond `api-examples.http`, no operations runbook.
- `PERF-1`, `PERF-2` (`T33`): only `10×2×5m` smoke run so far; `25×50×10m` load test and `10×2h` soak test pending.

**3 `v0.2.0` Carryovers:**

1. Dynamic `/healthz` `version` + `GIT_SHA` (`apps/server/src/index.ts:136`, `health.test.ts:19`, `apps/server/Dockerfile`, `ci.yml`) → **`T28`**
2. Dev-only `SITE_ORIGIN` fallback (`apps/server/src/routes/scorecards.ts:231`, `config.ts:54`) → **`T28`**
3. `< 640px` live-practice Replay link (`apps/web/src/pages/RoomPage.tsx:2974`) → **`T28`**

### 0.6 Repo Discrepancies Discovered During `502f371` Inspection

1. **`privacy.tsx:78` & `terms.tsx:71` are stale:** Both still state _"There is no self-service deletion: users request deletion via `/contact`."_ even though `T26` shipped `DELETE /api/v1/me` and the Profile Danger Zone. Also omit Replay, Scorecards, Share Links, Candidate Reflections, and Sentry.
2. **`README.md` drift:** Lists `Node.js >= 20.0.0` (`package.json:63` requires `>= 22.22.2`), says `apps/server` contains the Docker sandbox runner (actually separate `apps/runner`), says server runs on `http://localhost:3000` without explaining Vite `:5173` proxying or `docker-compose.test.yml`.
3. **`infra/docker-compose.test.yml` exists on disk** (older `PHASE2-TASKS.md` note inaccurately claimed it did not).
4. **`apps/server/Dockerfile:34` stale comment** references `Azure B1s VM` (live VM is `Standard B2ats v2`) and has no `ARG GIT_SHA` / `ENV GIT_SHA`.
5. **`PRD.md:559` vs §8.4 discrepancy:** §13.1 table labels `GET /api/v1/admin/metrics` as `Phase 2`, while §8.4 (`MET-1`) labels it `Phase 3` (tracked here in `T31`).
6. **`logger.ts` `OBS-1` gap:** Does not yet attach hashed `userId` or `roomId`, and lacks explicit `redact.paths` entries for `chat`, `message`, `text`, `content`, `shareToken`, `email`.
7. **`users.ts:34,37` already defines `role: "user" | "owner-admin"` and `disabled: boolean`**, and `identity.ts:139` / `requireAuth.ts:41` / `me.ts:129` already enforce `disabled`. No owner-admin HTTP route exists yet to flip `disabled` (`SEC-7`).
8. **`.prettierignore:8` ignores `docs/`:** `npm run format:check` skips Markdown files under `docs/`.

### 0.7 Dependency Graph, Execution Order & PR Map

| Task               | Branch                                  | Title                                                             | PRD IDs / Carryovers                                       | Tier        | Est.    | Cost           | VM RAM Impact       | Risk      | Depends On   | Touch Surface                           |
| :----------------- | :-------------------------------------- | :---------------------------------------------------------------- | :--------------------------------------------------------- | :---------- | :------ | :------------- | :------------------ | :-------- | :----------- | :-------------------------------------- |
| **T28**            | `task/T28-carryovers-hygiene-coverage`  | Carryovers, Dependabot, Audit & Coverage Baseline/Gate            | `SEC-6`, `QA-1`, `OBS-4` + 3 carryovers                    | **Must-Do** | 4–6 h   | \$0            | None                | Low       | `502f371`    | App, infra/deploy, CI                   |
| **T28b** _(cond.)_ | `task/T28b-coverage-backfill`           | Unit Test Backfill (ONLY if `T28` measures `< 70%` / `< 90%`)     | `QA-1`                                                     | Conditional | 4–8 h   | \$0            | None                | Low       | `T28`        | Tests only                              |
| **T29**            | `task/T29-observability-sentry-metrics` | `pino` `OBS-1`, Sentry (`OBS-2`) & In-Process `OBS-5` Metrics     | `OBS-1`, `OBS-2`, `OBS-5`                                  | **Must-Do** | 6–8 h   | \$0 free tier* | `< 10 MiB` RSS      | Med       | `T28`        | App, Caddy CSP, CI/env                  |
| **T30**            | `task/T30-backups-dr-chaos-moderation`  | Off-VM Backups, Restore Drill, Rollback/Restart, Uptime & `SEC-7` | `OPS-1`, `OPS-2`, `OPS-4`, `QA-5`, `OBS-3`, `SEC-7`        | **Must-Do** | 7–10 h  | \$0–low*       | `0` (off-VM cron)   | High (DR) | `T29`        | CI cron, app (`SEC-7`), Azure VM drills |
| **T31**            | `task/T31-owner-metrics-page`           | Owner-Only 7d/30d Metrics API & Lazy UI (`MET-1`)                 | `MET-1`                                                    | **Must-Do** | 6–8 h   | \$0            | Minimal (`< 5 MiB`) | Low–Med   | `T29`, `T30` | App (lazy route), DB indexes            |
| **T32**            | `task/T32-docs-adrs-runbook-legal`      | README, Architecture Diagram, 6+ ADRs, API Ref, Runbook & Legal   | `DOC-1..5`, `OPS-5`                                        | **Must-Do** | 6–8 h   | \$0            | None                | Low       | `T30`, `T31` | Docs + legal TSX copy                   |
| **T33**            | `task/T33-load-soak-phase3-gate`        | `25×50` Load, `10×2h` Soak, Baseline & `v0.3.0` Gate              | `PERF-1`, `PERF-2`, `SEC-1..5`, `QA-2..4`, `QA-6`, `OPS-3` | **Must-Do** | 8–12 h† | \$0‡           | High (watch `85%`)  | High (VM) | `T28`–`T32`  | k6 scripts, docs, version bump, release |

_\*Verify current free-tier limits live before provisioning Sentry / backup storage / Atlas tier (see §2)._  
_†Includes `2+` hours wall-clock for `PERF-2` soak test._  
_‡Optional VM RAM upgrade is strictly conditional — only if `T33` `PERF-1` crosses the `85%` RAM abort cap on `B2ats v2`._

```text
502f371 (v0.2.0)
  └── T28 (Carryovers + Dependabot + Audit + Coverage Measure/Gate)
        ├── [T28b conditional: ONLY if coverage < 70% overall or < 90% roles/judging]
        └── T29 (OBS-1 pino hash/roomId + OBS-2 Sentry + OBS-5 in-process metrics)
              ├── T30 (OPS-1 off-VM backup/restore + OPS-2/QA-5 drills + OBS-3 + SEC-7)
              │     └── T31 (MET-1 owner-only 7d/30d metrics API + lazy route; also uses T29)
              └── T32 (DOC-1..5 README, diagram, 6+ ADRs, API ref, runbook + OPS-5 legal; after T30 & T31)
                    └── T33 (PERF-1 25x50x10m + PERF-2 10x2h soak + traceability + v0.3.0)
```

_Total rough estimate: **37–52 hours** (+4–8 h if `T28b` triggers) across 6–7 atomic PRs._

---

## T28. Carryovers, dependency hygiene & coverage baseline/gate

### 1. Metadata

- **ID:** `T28` (plus conditional **`T28b`**)
- **Title:** Dynamic `/healthz` version/`GIT_SHA`, dev `SITE_ORIGIN` fallback, `< 640px` live-practice Replay access, Dependabot/audit (`SEC-6`), and Vitest coverage measurement/gating (`QA-1`)
- **Branch:** `task/T28-carryovers-hygiene-coverage` (conditional backfill: `task/T28b-coverage-backfill`)
- **PRD IDs:** `SEC-6`, `QA-1`, `OBS-4` + Carryovers #1, #2, #3
- **Priority:** Must-Do (P0/P1 foundation)
- **Depends On:** `502f371` (`v0.2.0`)
- **Estimated Effort:** `4–6 h` (`+4–8 h` if `T28b` is needed)
- **Cost / RAM Impact:** `\$0`, zero VM RAM impact

### 2. Context & Verified Current Code State (`502f371`)

- **`/healthz` hardcoded fallback:** `apps/server/src/index.ts:136` returns `version: config.GIT_SHA || "0.1.0"`, and `apps/server/src/__tests__/health.test.ts:19` asserts `expect(res.body.version).toBe("0.1.0")`. `apps/server/src/config.ts:77` defines optional `GIT_SHA`, **but** neither `apps/server/Dockerfile` nor `infra/docker-compose.prod.yml` nor `.github/workflows/ci.yml:226-237` passes `GIT_SHA`. Also `apps/server/Dockerfile:34` has a stale `Azure B1s VM` comment.
- **`SITE_ORIGIN` dev fallback:** `apps/server/src/routes/scorecards.ts:231` uses `config.SITE_ORIGIN.replace(/\/+$/, "")`, which defaults to `http://localhost:3000` (`apps/server/src/config.ts:54`) instead of the active local Vite dev origin (`:5173` / `:5174` via `Origin`/`Host`). Production explicitly enforces `https://` `SITE_ORIGIN` (`config.ts:126-135`).
- **`< 640px` live-practice Replay access:** `apps/web/src/pages/RoomPage.tsx:2974` uses `hidden sm:inline-flex` on `room-replay-link` (added in PR #51 to eliminate the `15px` `360px` header overlap). Ended interviews stay reachable via `SummaryPage.tsx:394-395`, whereas live practice rooms `< 640px` have no click path. `RoomPage.tsx:3707` owns the `<lg` scrollable `responsive-workspace-tabs` strip (`Editor`, `Console`, `Problem`, `Participants`, `Chat`).
- **Dependency hygiene (`SEC-6`):** No `.github/dependabot.yml` exists; no scheduled `npm audit` workflow exists under `.github/workflows/`. Root `package.json:63` pins `"engines": { "node": ">= 22.22.2" }` and uses exact versions + `overrides`.
- **Unit coverage (`QA-1`):** `vitest.config.ts:1-77` defines 3 projects (`server`, `web`, `e2e-support`) with **no `coverage` block** and **no coverage provider** (`@vitest/coverage-v8`) installed in root `package.json`.

### 3. Concrete Deliverables & File-by-File Edit Plan

- **Carryover #1 (`/healthz` dynamic version + `GIT_SHA`):**
  - `[NEW]` `apps/server/src/version.ts` (~15 lines): reads `apps/server/package.json` `version` once at module load (never hardcoded `"0.1.0"`). Export `resolveAppVersion()` returning exact semver `pkgVersion` (`"0.2.0"`, then `"0.3.0"` in `T33`), and add optional `gitSha?: string` to `HealthResponseSchema` in `packages/shared` so automated release checks (`jq -r .version`) match exact semver literally.
  - `[MOD]` `apps/server/src/index.ts:136`: return `version: resolveAppVersion()` and `gitSha: config.GIT_SHA || undefined`.
  - `[MOD]` `apps/server/Dockerfile`: add `ARG GIT_SHA=""` and `ENV GIT_SHA=$GIT_SHA`; fix line 34 comment (`Standard B2ats v2`). **Verify** `Dockerfile` copies `apps/server/package.json` into the runtime image at the exact relative path resolved by compiled `apps/server/dist/version.js` (currently line 41 copies it to `/app/apps/server/package.json`, matching `new URL("../package.json", import.meta.url)` from `dist/version.js`).
  - `[MOD]` `.github/workflows/ci.yml:226-237`: pass `build-args: GIT_SHA=${{ github.sha }}` to `docker/build-push-action@v7` for `pairprep-server` (and export `GIT_SHA=${{ github.sha }}` cleanly if preferred via `infra/docker-compose.prod.yml`).
  - `[MOD]` `apps/server/src/__tests__/health.test.ts:19`: assert `res.body.version` equals `apps/server/package.json` version (not hardcoded `"0.1.0"`), plus test with mocked `GIT_SHA`.
- **Carryover #2 (dev-only `SITE_ORIGIN` fallback):**
  - First audit **all** `config.SITE_ORIGIN` callsites verified on `502f371`: `apps/server/src/routes/scorecards.ts:231`, `apps/server/src/auth/passport.ts:56,127`, `apps/server/src/sync/origin.ts:5-13`, `apps/server/src/index.ts:89-91`, and `apps/server/src/config.ts:54,100,127`. Leave OAuth callbacks (`passport.ts`), CORS (`index.ts`), and WS origin checks (`sync/origin.ts`) strictly governed by `config.SITE_ORIGIN`; scope the dev-only allowlist helper strictly to share-link generation!
  - `[MOD]` `apps/server/src/routes/scorecards.ts:231`: extract helper `resolveShareBaseOrigin(req)`: when `config.NODE_ENV === "production"`, **always** return `config.SITE_ORIGIN.replace(/\/+$/, "")` (unchanged, zero host-header spoofing risk); in `development`/`test` only, if `SITE_ORIGIN` was not explicitly overridden or matches default localhost, prefer an allowlisted `Origin` / `Referer` origin matching `localhost` / `127.0.0.1` (`http://localhost:5173`, `:5174`, `:3000`, `:4173`), else fallback to `config.SITE_ORIGIN`.
  - `[MOD]` `apps/server/src/__tests__/scorecards/scorecardSummary.test.ts` (or existing share test): prove prod ignores forged `Origin`/`Host` headers and dev picks up `http://localhost:5174`.
- **Carryover #3 (`< 640px` live-practice Replay link):**
  - `[MOD]` `apps/web/src/pages/RoomPage.tsx`: keep header `room-replay-link` as `hidden sm:inline-flex` (preserving `Q6(a)` `360×740` zero-overlap!). **ARIA guardrail:** do **NOT** place a navigating `<Link>` inside `role="tablist"` at `RoomPage.tsx:3707` (fails `axe` `aria-required-children`, because a `tablist` may only contain `role="tab"` children). Instead, render a compact `<Link to={`/r/${fullRoom.slug}/replay`}>` with `sm:hidden` and `data-testid="mobile-replay-link"` **cleanly adjacent** to the `role="tablist"` element inside the flex row (or inside an existing mobile overflow menu) — zero header height change, zero modal bloat, `~0.2 KiB` JS, and full ARIA validity.
  - `[MOD]` `test/e2e/session-replay.spec.ts` + `test/e2e/perf-and-a11y.spec.ts`: verify `< 640px` user can tap `mobile-replay-link` in a live practice room, `0` `axe` violations, AND `Q6(a)` `360×740` stays `0px` overlap / `0px` horizontal overflow.
- **`SEC-6` (Dependabot + weekly audit):**
  - `[NEW]` `.github/dependabot.yml`: weekly npm updates (grouped minor/patch, ignore breaking major jumps unless reviewed) + weekly `github-actions` updates + `docker` updates for `infra/` and `apps/*/Dockerfile`.
  - `[NEW]` `.github/workflows/dependency-audit.yml`: runs weekly (`cron: '0 6 * * 1'` + `workflow_dispatch`): `npm audit --omit=dev --audit-level=high` (fails on critical/high prod vulns; reports dev advisories clearly as summary). Also check root `package.json` `overrides` for stale entries.
- **`QA-1` (Measure FIRST, then gate — explicit `T28b` rule):**
  - Install exact-pinned `@vitest/coverage-v8` matching `vitest` `5.0.5` (published `>= 14 days` ago; verify version & license in `THIRD_PARTY_NOTICES.md`).
  - `[MOD]` `vitest.config.ts` **and `vitest.sandbox.config.ts`:** add `coverage` config (`provider: "v8"`, `reporter: ["text", "json-summary", "lcov"]`, include server/runner logic, exclude tests/types/generated files). **Important:** `vitest.config.ts` excludes `*.integration.test.ts`, so `apps/runner/src/executor.ts` MUST also be measured via `vitest.sandbox.config.ts` (merged or checked separately in CI `sandbox` job) rather than silently omitted!
  - `[MOD]` `package.json`: add `"test:coverage": "vitest run --coverage"` (and `"test:runner:coverage"` or combined reporting script).
  - **Step A (Measure):** Run `npm run test:coverage` (+ runner coverage) and record REAL baseline percentages overall and specifically for **roles/authorization** (`apps/server/src/middleware/authorization.ts`, `roomMemberRepo.ts`, `role*`), **judging** (`apps/runner/src/executor.ts`, `apps/server/src/services/judge*`, `submissions.ts`), **timer**, and **rate limits**.
  - **Decision Gate (`T28b` rule):**
    - If overall `>= 70%` AND roles/judging `>= 90%`: turn on hard `thresholds` directly inside `T28` and add coverage step to `.github/workflows/ci.yml` `verify` (and `sandbox` for runner).
    - If ANY required bucket falls short (`< 70%` overall or `< 90%` roles/judging): commit measurement-only config (or soft threshold equal to measured baseline floor so coverage cannot regress) in `T28`, record exact gaps in PR body + `phase3-traceability.md`, and open **`T28b` (`task/T28b-coverage-backfill`)** strictly for targeted unit tests until `>= 70%` overall / `>= 90%` roles & judging pass cleanly before enabling hard CI gates.

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- Keep `version` strictly semver (`"0.2.0"` → `"0.3.0"` in `T33`) and `gitSha` as a separate optional field so automated release checks (`jq -r .version`) stay clean and exact. Confirm `HealthResponseSchema` in `packages/shared` stays backward compatible (`.optional()`).
- In `resolveShareBaseOrigin(req)`, **never** trust `X-Forwarded-Host` or `Origin` in `production` (prevents password/share-link poisoning attacks).
- Do not add `lucide-react` icons or new modals to `RoomPage.tsx`; reuse the already-imported `History` icon (`RoomPage.tsx:2978`) so `Room Non-Editor JS` delta stays `< 0.3 KiB`.
- Watch `vitest` v5 `coverage.provider: "v8"` memory usage in GitHub Actions runner; keep `fileParallelism: false` as already configured.

### 5. Security, Privacy & Budget Rules

- Zero host-header poisoning in production share links (`resolveShareBaseOrigin` checks `NODE_ENV === "production"` first).
- `Room Non-Editor JS`: currently `475.42 / 480 KiB` (`4.58 KiB` free) — keep `T28` delta `<= 0.5 KiB`.
- `App CSS`: currently `115.11 / 120 KiB` (`4.89 KiB` free) — use only existing utility classes (`0` new CSS rules).
- Dependabot PRs never auto-merge without CI green (`gitleaks`, `sandbox`, `e2e`, `verify`).

### 6. Test & Verification Plan

- `npm run format:check; npm run lint; npm run typecheck; npm run build; npm run perf:budget`
- `npm run test` (incl. `health.test.ts`, `scorecardSummary.test.ts`)
- `npm run test:coverage` (capture raw table verbatim!)
- `npm audit --omit=dev`
- `npx playwright test test/e2e/perf-and-a11y.spec.ts test/e2e/session-replay.spec.ts`
- Post-deploy live check: `GET /healthz` returns `"version": "0.2.0"` + `"gitSha": "<merged-sha>"` (no more `"0.1.0"`!).

### 7. Acceptance Criteria

- [ ] Live `/healthz` returns dynamic `package.json` version (`"0.2.0"`) and `gitSha` matching deployed commit SHA.
- [ ] `POST /api/v1/rooms/:slug/share` uses allowlisted localhost `Origin` in dev when present, and strictly `config.SITE_ORIGIN` in production (unit test proves spoofed `Origin` ignored in prod).
- [ ] `< 640px` live practice room exposes clickable `mobile-replay-link` navigating to `/r/:slug/replay`; `Q6(a)` `360×740` header has `0px` overlap and `0px` horizontal overflow.
- [ ] `.github/dependabot.yml` and `.github/workflows/dependency-audit.yml` committed; `npm audit --omit=dev` has `0` critical/high findings.
- [ ] Real Vitest coverage measured and recorded (`>= 70%` overall, `>= 90%` roles & judging gated either in `T28` or via explicit `T28b`).
- [ ] `perf:budget` green (`Room Non-Editor JS <= 480 KiB`, `App CSS <= 120 KiB`, `Lazy Isolation Check: PASS`).

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: Sentry, `OBS-1` logger refactor, `MET-1`, backups, bumping `version` to `0.3.0`.
- Stop if `@vitest/coverage-v8` triggers major peer conflicts or reveals a major uncovered security bug in auth/roles — report before widening scope.
- **Failure Playbook:** If `dist/version.js` throws `ENOENT` in Docker, check `apps/server/Dockerfile:41` (`COPY --from=builder /app/apps/server/package.json ./apps/server/package.json`) vs compiled relative path; if `mobile-replay-link` causes `axe` `aria-required-children`, move it outside `role="tablist"`; if `npm audit` flags a transitive vuln, inspect `npm ls <pkg>` before adding overrides.
- Rollback: revert PR cleanly (zero DB schema migrations).

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t28-carryovers-hygiene-coverage.md` (and `t28b-coverage-backfill.md` if triggered) + update `../study-notes/README.md`: explain build-time `ARG GIT_SHA` vs `package.json` version, host-header poisoning defense on share URLs, Dependabot/supply-chain hygiene, and honest coverage gating.

---

## T29. Observability: `pino` `OBS-1`, Sentry (`OBS-2`) & in-process metrics (`OBS-5`)

### 1. Metadata

- **ID:** `T29`
- **Title:** `OBS-1` structured logging audit (hashed `userId`, `roomId`, redaction), Sentry error tracking (`OBS-2`, release = `GIT_SHA`), and lightweight in-process runtime metrics (`OBS-5`)
- **Branch:** `task/T29-observability-sentry-metrics`
- **PRD IDs:** `OBS-1`, `OBS-2`, `OBS-5`
- **Priority:** Must-Do (P0/P1)
- **Depends On:** `T28` (needs `GIT_SHA` wired into Docker/build!)
- **Estimated Effort:** `6–8 h`
- **Cost / RAM Impact:** `\$0` free tier _(verify Sentry Developer quota live before provisioning)_; **`< 10 MiB` RSS** on `infra-api-1`

### 2. Context & Verified Current Code State (`502f371`)

- **`apps/server/src/middleware/logger.ts:1-141`:** Uses `pino` `10.4.0`. Already validates/generates UUID `X-Request-Id`, strips query strings, redacts room slugs/member IDs in path, and redacts `cookie`, `authorization`, `set-cookie`, `x-runner-secret`, `source`, `stdin`, `stdout`, `stderr`. **Missing for `OBS-1`:**
  - Does **NOT** emit hashed `userId` (`userIdHash`) or `roomId` (opaque ObjectId/UUID, NOT slug) in HTTP request completion logs.
  - Missing explicit redaction paths for `chat`, `text`, `message`, `content`, `comment`, `comments`, `reflection`, `shareToken`, `email`, `expected`, `actual`, `input`, `tests`, `req.body.*`.
- **No Sentry anywhere:** Zero `@sentry/*` packages in root, `apps/server`, or `apps/web` `package.json`. `infra/Caddyfile:17,25` enforces strict `connect-src 'self' ws: wss:` — adding Sentry Browser SDK requires adding **only** the exact Sentry ingest origin (e.g., `https://<org>.ingest.<region>.sentry.io`) to `connect-src` in `infra/Caddyfile` (zero wildcards like `https:` or `*.sentry.io` if preventable, verify Observatory `A+` stays `110`/`12/12`!).
- **No `OBS-5` runtime metrics:** No in-process counters/histograms exist yet for active rooms, WS/Socket.IO connections, sync latency, run/submit durations, queue stats, or verdict counts. (Note: `defaultRunQueue.getStats()` exists for `/healthz`.)

### 3. Concrete Deliverables & File-by-File Edit Plan

- **`OBS-1` (`apps/server/src/middleware/logger.ts`):**
  - Export `hashActorIdForLog(rawId: string): string` using SHA-256 (salted with HMAC key derived from `SESSION_SECRET` or dedicated `LOG_HASH_SALT` so offline dictionary attacks against ObjectIds fail!), truncated to 16 hex chars (`u_<hex>`).
  - Attach `userIdHash` (from `req.principal.id` after `identify` runs, read on `res.on("finish")`) and `roomId` (from `req.room?.id` when set by room middleware — **never** the secret invite `slug`!).
  - Expand `redact.paths` to include `chat`, `message`, `text`, `content`, `comment`, `comments`, `reflection`, `shareToken`, `email`, `password`, `input`, `expected`, `actual`, `tests`, plus explicit nested paths (`req.body`, `req.body.*`, `*.body.*`, `*.chat`, `*.text`, `*.message`, `*.reflection`, `*.shareToken`, `*.email`). **Note on `fast-redact`:** pino's wildcard `*` only matches **one nesting level** (`*.source` does NOT redact `a.b.source`!). List all realistic nested paths explicitly and avoid logging arbitrary deep request/error payloads.
  - Keep `logger.ts` emitting valid JSON lines with `timestamp` ISO string, `requestId`, `method`, `path` (sanitized), `statusCode`, `durationMs`, optional `userIdHash`, optional `roomId`.
  - Audit every `rootLogger.*` / `console.*` call across `apps/server/src/` (and Socket.IO/Hocuspocus handlers) to verify zero source code, chat text, cookies, hidden tests, or share tokens are logged.
- **`OBS-2` (Sentry SDK — Backend + Lazy/Minimal Web):**
  - **Backend (`apps/server/src/observability/sentry.ts`):**
    - Add exact-pinned `@sentry/node` (`>= 14 days` old; check bundle/RSS footprint & `THIRD_PARTY_NOTICES.md`). **Disable heavy profiling/OpenTelemetry auto-tracing** (`tracesSampleRate: 0` or `<= 0.05`, no `@sentry/profiling-node` native addon — keeps RSS `< 10 MiB` on `891 MiB` VM!).
    - Activated strictly when `config.SENTRY_DSN` is set (optional in `config.ts`, `z.string().url().optional()`).
    - Attach `release: config.GIT_SHA || resolveAppVersion()` and `environment: config.NODE_ENV`.
    - `beforeSend` scrubber strips `request.cookies`, `request.headers.authorization`, `request.headers.cookie`, `request.data`, `user.email`, `user.ip_address`, replacing `user.id` with `hashActorIdForLog(id)`, and redacting query strings/share tokens in URLs (`/s/[REDACTED]`, `?share=[REDACTED]`).
    - Wire `captureServerException(err, ctx)` inside `errorHandler.ts` (for `5xx` and unexpected errors only — never `4xx` validation/auth noise!) and unhandled rejection/exception hooks.
  - **Frontend (`apps/web/src/observability/sentry.ts`):**
    - **Bundle-budget critical (`App Entry JS` has `~22.45 KiB` free; `Room Non-Editor JS` has `~4.58 KiB` free!):**
      - Do **NOT** import `@sentry/react` eagerly in `main.tsx`, `App.tsx`, or `RoomPage.tsx`!
      - Use **either**: (A) ultra-light dynamic `import("@sentry/browser")` loaded **after** first paint (`requestIdleCallback` / `setTimeout`) strictly when `import.meta.env.VITE_SENTRY_DSN` is defined, OR (B) tiny `~1 KiB` browser error reporter (`window.error` + `unhandledrejection` + React `ErrorBoundary`) posting scrubbed payloads to a same-origin `POST /api/v1/telemetry/client-error` endpoint (rate-limited, Zod `.strict()`, forwarded server-side by `@sentry/node`!).
      - **Recommended default — Option (B) same-origin relay:**
        - **Works on unauthenticated pages too** (`/`, `/login`, `/s/:token`) — mount BEFORE `requireAuth`, enforce strict IP rate limiting (`10 req/min/IP`), `8 KiB` JSON body cap, and Zod `.strict()`.
        - **Transport:** Use `fetch("/api/v1/telemetry/client-error", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", "X-Requested-With": "pairprep" }, body })` — do **NOT** use `navigator.sendBeacon()`, which cannot send the custom CSRF header `X-Requested-With: pairprep`.
        - **No `VITE_SENTRY_DSN` needed under Option B** (server holds `SENTRY_DSN` exclusively; zero third-party JS in browser, zero Sentry origin in Caddy `connect-src`, `~1 KiB` `App Entry JS` delta, Observatory `A+ (110, 12/12)` untouched).
        - **Trade-off (honest):** Server-relayed minified stack traces will **not** automatically receive browser source-map un-minification unless uploaded & transformed via a Sentry release pipeline (Option A gives richer native Sentry browser breadcrumbs/source-maps at the cost of a dynamic JS chunk + narrowed `connect-src`).
      - Wrap `App` in a clean `AppErrorBoundary` so unhandled React render errors are captured and show a recovery screen.
  - **Server config & CI:**
    - `[MOD]` `apps/server/src/config.ts`: add optional `SENTRY_DSN`, `LOG_HASH_SALT`.
    - `[MOD]` `.env.example` (document `SENTRY_DSN=`, `LOG_HASH_SALT=`, and `VITE_SENTRY_DSN=` only if Option A is chosen — all empty values).
    - `[MOD]` `infra/Caddyfile`: update `connect-src` **only if** using direct browser Sentry ingest (Option A). Option B needs zero Caddy change!
- **`OBS-5` (Lightweight In-Process Runtime Metrics — Operational Snapshot Only):**
  - `[NEW]` `apps/server/src/observability/runtimeMetrics.ts`: pure in-memory, bounded-memory (`O(1)` counters + fixed-size ring buffers of `200` samples for percentiles — zero unbounded arrays!) collector tracking:
    - `activeRooms` (from Hocuspocus loaded docs + Socket.IO rooms)
    - `activeSyncConnections`, `activeSocketConnections`
    - `syncLatencyMs` ring buffer (`p50`, `p95`, `count`) — **measures server-side Yjs `onChange` / persistence / broadcast handling duration only** (avoids client clock skew!). End-to-end WAN sync latency is measured honestly by k6 in `T33`.
    - `runDurationMs`, `submitDurationMs`, `queueWaitMs` ring buffers (`p50`, `p95`, `count`)
    - `verdicts` counter map (`Accepted`, `Wrong Answer`, `Time Limit`, `Memory Limit`, `Runtime Error`, `Compile Error`, `Output Limit`, `Internal Error`)
    - `httpRequests` (`total`, `status4xx`, `status5xx`, `rateLimited429`)
    - `processMemory` (`rssBytes`, `heapUsedBytes`, `heapTotalBytes`, `memAvailableKb` optional read from `/proc/meminfo` on Linux)
    - `startedAtIso`, `uptimeSec`
  - **Explicit separation from `MET-1`:** `OBS-5` holds **live operational snapshots since container boot** (resets on restart/deploy). Historical `7d` / `30d` product & engineering metrics in **`T31` (`MET-1`)** MUST be computed from **MongoDB persisted collections/aggregates** so deploys never wipe history!
  - **No dependency inversion:** Keep `OBS-5` strictly **internal** (`getRuntimeMetricsSnapshot()`) in `T29` — do **NOT** create `requireOwnerAdmin` or an `/api/v1/admin/*` HTTP endpoint here. `T30` adds `requireOwnerAdmin.ts`, and `T31` exposes `getRuntimeMetricsSnapshot()` inside `GET /api/v1/admin/metrics`.
  - Wire minimal hooks into `socketServer.ts`, `hocuspocus.ts`, `runs.ts`, `submissions.ts`, `runQueue.ts`, and `logger.ts` (`res.on("finish")` counters).

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- **Option B (same-origin error relay) vs Option A (direct `@sentry/browser`):** Confirm before coding `T29`. Note Option B caps payload at `8 KiB`, rate-limits `10 req/min/IP`, rejects unknown fields, never accepts cookies/code/chat, and strips stack frames containing query tokens/URLs with `/r/<slug>` or `/s/<token>`.
- **Sentry outage resilience:** If Sentry is unreachable or returns `429` (quota reached), `captureServerException` fails silently without slowing or crashing API requests.
- **No memory leak in `OBS-5`:** Ring buffer fixed at `N = 200` `Float64Array` numbers per histogram (`< 10 KiB` total RAM).
- **`LOG_HASH_SALT` rotation:** Derive HMAC key from `LOG_HASH_SALT || SESSION_SECRET` so logs remain unlinkable to raw DB IDs without exposing secrets.

### 5. Security, Privacy & Budget Rules

- Zero `source`, `stdin`, `stdout`, `stderr`, `chat`, `reflection`, `email`, `cookie`, `shareToken`, or raw invite `slug` in `pino` logs or Sentry events.
- Sentry `beforeSend` unit-tested with synthetic canary secrets (`CANARY_CODE_SECRET`, `CANARY_CHAT_SECRET`, `CANARY_COOKIE_SECRET`, `/s/CANARY_TOKEN`).
- `App Entry JS <= 380 KiB` (`~22.45 KiB` free), `Room Non-Editor JS <= 480 KiB` (`~4.58 KiB` free), `App CSS <= 120 KiB` (`~4.89 KiB` free).
- Re-verify Mozilla HTTP Observatory v2 remains **`A+` (`110`, `12/12`)** after `T29` deploys.

### 6. Test & Verification Plan

- `[NEW]` `apps/server/src/__tests__/observability/logger.test.ts`: verifies `requestId`, `userIdHash` (never raw `userId`), `roomId` (never `slug`), and `[REDACTED]` on every sensitive canary key **including multi-level nested objects** (testing `fast-redact` depth limits).
- `[NEW]` `apps/server/src/__tests__/observability/sentry.test.ts`: verifies `beforeSend` scrubbing, `5xx`-only capture, release = `GIT_SHA`, and silent failure when DSN empty/unreachable.
- `[NEW]` `apps/server/src/__tests__/observability/runtimeMetrics.test.ts`: verifies ring-buffer bounding (10,000 samples keeps size `200`), `p50`/`p95` math, verdict counters, HTTP error rates, and zero leak of sensitive payload strings.
- Client `ErrorBoundary` unit test + `perf:budget` + full CI suite.
- Live Azure verification: trigger ONE controlled test error on prod (via owner-only probe or temporary verification flag — never a public crash endpoint!) and confirm event appears in Sentry dashboard tagged with live `GIT_SHA`; confirm `infra-api-1` RSS growth `< 10 MiB` via `docker stats --no-stream`; confirm `0` CSP violations and Observatory `A+`.

### 7. Acceptance Criteria

- [ ] Every HTTP JSON log line includes `requestId`, sanitized `path`, `statusCode`, `durationMs`, plus `userIdHash` (when authenticated) and `roomId` (when in a room), with `0` code/chat/cookie/token leaks.
- [ ] Server + client errors reach Sentry tagged with exact `GIT_SHA` release; test event received in Sentry dashboard (`OBS-2`).
- [ ] `OBS-5` bounded in-process metrics track rooms, sockets, sync latency, run/submit durations, queue wait, verdicts, HTTP counts, and memory stats (`< 10 KiB` overhead).
- [ ] `perf:budget` green (all 3 caps + `Lazy Isolation Check: PASS`).
- [ ] Live Observatory scan stays `A+` (`110`, `12/12`) with `0` browser CSP violations.

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: owner metrics UI (`T31`), alert-email testing for UptimeRobot (`T30`), Prometheus/Grafana daemons.
- Stop if Sentry SDK pushes `infra-api-1` RSS over `+20 MiB` or triggers native-addon Docker build bloat on `node:22-alpine`.
- **Failure Playbook:** If Sentry events fail to arrive, verify `SENTRY_DSN` in `/opt/pairprep/.env` and outbound HTTPS (and `connect-src` only if Option A); if `429` quota exhaustion occurs, lower sample rate/filter noisy errors without failing API requests; if `fast-redact` leaks a nested key, flatten/omit the payload before logging.
- Rollback: unset `SENTRY_DSN` in `/opt/pairprep/.env` (no-op instant disable) or revert PR.

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t29-observability-sentry-metrics.md` + update `../study-notes/README.md`: explain HMAC-hashed log IDs, `beforeSend` scrubbing, fixed-capacity ring buffers vs Prometheus memory cost, and same-origin error relay vs direct browser Sentry SDK.

---

## T30. Off-VM backups, restore drill, rollback/restart, uptime & `SEC-7`

### 1. Metadata

- **ID:** `T30`
- **Title:** Automated encrypted off-VM MongoDB backups + timed `< 1 hr` restore drill (`OPS-1`), `QA-5` rollback rehearsal, `OPS-2` SIGTERM reconnect drill, `OBS-3` uptime alert verification, and `SEC-7` owner account-disable audit/control
- **Branch:** `task/T30-backups-dr-chaos-moderation`
- **PRD IDs:** `OPS-1`, `OPS-2`, `OPS-4` (backup retention alignment), `QA-5`, `OBS-3`, `SEC-7`
- **Priority:** Must-Do (P0/P1 DR & safety)
- **Depends On:** `T29` (uses `OBS-1` logging / Sentry failure reporting)
- **Estimated Effort:** `7–10 h`
- **Cost / RAM Impact:** `\$0`–low _(verify GitHub Actions minutes, Atlas M0 snapshot availability, and object storage free tier live before provisioning!)_; **`0 MiB` VM RAM impact** (backup runs off-VM!)

### 2. Context & Verified Current Code State (`502f371`)

- **`OPS-1` (Backups):** Zero `mongodump`, backup cron, or restore scripts exist in `infra/` or `.github/workflows/`. Running `mongodump` **on** the `891 MiB` usable-RAM Azure VM risks OOM-killing `infra-api-1`. **MongoDB Atlas M0 free tier** historically does not include continuous automated Cloud Backup snapshots — check actual Atlas tier in UI before provisioning!
- **`QA-5` (CD Rollback):** `.github/workflows/ci.yml:301-372` already records `PREV_IMAGE`, `PREV_RUNNER_IMAGE`, `PREV_WEB_DIR` and arms `rollback_handler()` before mutating prod (`infra/deploy.sh` also exists as a manual helper). Has **not** been formally rehearsed end-to-end with recorded timestamps.
- **`OPS-2` (Graceful Restarts):** `apps/server/src/index.ts:207-293` implements `setupGracefulShutdown` (flushes `syncServer.drainAndShutdown()`, stops timer sweeper/archive job, closes sockets, disconnects Mongo within `10s`). Needs a live/scripted restart-during-typing drill proving `<= 2s` loss and client reconnect `<= 10s`.
- **`OBS-3` (Uptime Monitor):** External 5-minute UptimeRobot check was set up in Phase 1; needs re-verification of URL (`/healthz`), 5-min cadence, 2-consecutive-failure threshold, and owner email delivery.
- **`SEC-7` (Moderation & Owner Disable):**
  - Room-level **kick (15-min cooldown)** and **permanent ban** ALREADY exist: `apps/server/src/routes/rooms.ts:934-1014` (`action=kick|ban`, ban takes precedence), `apps/server/src/repos/roomKickRepo.ts:5` (`DEFAULT_KICK_COOLDOWN_MS = 15 * 60 * 1000`), `roomBanRepo.ts`.
  - User schema ALREADY has `role: "user" | "owner-admin"` and `disabled: boolean` (`apps/server/src/models/users.ts:34,37`), and auth middleware ALREADY blocks disabled accounts (`identity.ts:139`, `requireAuth.ts:41`, `me.ts:129`).
  - **Gap:** No owner-admin HTTP endpoint (nor UI) exists yet to disable/re-enable an abusive account and immediately revoke its active sessions/sockets!

### 3. Concrete Deliverables & File-by-File Edit Plan

- **`OPS-1` (Off-VM Encrypted Daily Backup Workflow + Restore Script):**
  - `[NEW]` `.github/workflows/backup-db.yml`:
    - Scheduled daily (`cron: '30 20 * * *'` = `02:00 IST`, plus `workflow_dispatch`).
    - Runs on `ubuntu-latest` (**off the Azure VM** — `0` RAM impact on prod!).
    - Installs pinned `mongodb-database-tools` (`mongodump` / `mongorestore`, SHA256-verified) or runs pinned `mongo:7` container.
    - Runs `mongodump --uri="$BACKUP_MONGODB_URI" --archive --gzip` (using a **read-only Atlas backup user**, least-privilege!) → encrypts archive with **AES-256** (`age` or `gpg --symmetric --cipher-algo AES256` with `BACKUP_ENCRYPTION_KEY` GitHub Secret) → uploads to private object storage (e.g., Cloudflare R2 / Azure Blob private container — **zero public buckets**, **30-day lifecycle retention** aligned with `OPS-4` data deletion SLA!).
    - Verifies non-zero encrypted artifact size + checksum; **fails loudly** (GitHub Actions email + optional webhook/Sentry alert) on any error.
    - Never prints connection strings, keys, or dump contents.
  - `[NEW]` `scripts/ops/restore-backup.sh` (or `.mjs`): decrypts archive, runs `mongorestore --uri="$RESTORE_MONGODB_URI" --archive --gzip --drop` **with mandatory interactive/explicit safety guard** rejecting any URI containing the production DB name unless `--i-know-what-im-doing` is passed, and prints collection-count verification (`users`, `rooms`, `problems`, `problem_tests`, `doc_updates`, `doc_snapshots`, `submissions`, `scorecards`, `events`).
  - **Timed `< 1 hr` Restore Drill (recorded in `T32` runbook + `T33` baseline/traceability):** restore yesterday's encrypted backup into a **scratch local/Atlas DB**, record exact start/end duration, verify doc counts match prod snapshot, verify one replayed room still reconstructs cleanly, then drop the scratch DB.
- **`SEC-7` (Owner Account-Disable Endpoint + Session/Socket Revocation):**
  - `[NEW]` `apps/server/src/middleware/requireOwnerAdmin.ts`: reusable guard (also reused by `T31` `MET-1`!) checking `req.user?.role === "owner-admin"` (returns `403 FORBIDDEN` to regular users, `401` to unauthenticated/guests; never leaks admin route existence detail beyond standard error shape).
  - `[NEW]` `apps/server/src/routes/admin.ts` (mounted at `/api/v1/admin` in `apps/server/src/index.ts`, CSRF + strict rate limit + `no-store`):
    - `PATCH /api/v1/admin/users/:userId/status`: Zod `.strict()` body `{ disabled: boolean; reason?: string (max 200) }`. Blocks owner self-disable (`400 CANNOT_DISABLE_SELF`). Updates `users.disabled` (`returnDocument: "after"`). When `disabled === true`: deletes all `sessions` rows for that `userId` (same helper pattern as `T26` `userRepo.deleteAccountCascade`), disconnects active Socket.IO sockets **and explicitly drops open Hocuspocus Yjs WebSocket sessions** (verify/add `userId → Hocuspocus connection` tracking in `syncRegistry.ts` / `hocuspocus.ts` so a disabled user cannot keep editing in an open tab!), and writes a structured `pino` audit log (`adminAction: "user_disabled"`, `targetUserIdHash`, `actorUserIdHash` — zero PII/email!).
    - `GET /api/v1/admin/users` (minimal paginated lookup by ID/provider/status, optional for UI, owner-only, `no-store`).
    - Confirm whether a tiny one-shot CLI helper (`scripts/ops/set-owner-admin.mjs`) is documented to promote the single owner account in MongoDB (no hardcoded email in repo!).
  - Note: Keep `SEC-7` minimal — a compact admin action panel can live inside `T31`'s lazy Owner Metrics page (zero bloat on `App Entry JS` or `Room Non-Editor JS`!), while `T30` ships & tests the server API + `kick`/`ban` regression audit.
- **`OPS-2` (Graceful Restart Reconnect Drill):**
  - `[MOD]` `infra/docker-compose.prod.yml`: add **`stop_grace_period: 15s`** on `api` so Docker's default `10s` `SIGKILL` never races with Node's `10s` graceful drain (`apps/server/src/index.ts:266`).
  - `[NEW]` `scripts/ops/verify-graceful-restart.mjs` (or documented PowerShell/SSH drill against a local compose stack first, then live Azure during low-traffic window): two connected Yjs clients typing every `500 ms` → `docker compose -f infra/docker-compose.prod.yml restart api` (`SIGTERM`) → verify `0` lost edits beyond `2 s` window, both clients reconnect and converge within `<= 10 s`, zero crashed sockets, `db: "ok"` & `sandbox: "ok"` after restart.
- **`QA-5` (Rollback Rehearsal):**
  - Document and rehearse `rollback_handler()` behavior (safely via a branch/local dry-run or deliberate single bad-healthz-test image in staging/local compose; verify `infra/deploy.sh` & `ci.yml:301-372` restore `PREV_IMAGE`, `PREV_RUNNER_IMAGE`, and `PREV_WEB_DIR` cleanly — never leave prod broken!). Record exact rollback duration.
- **`OBS-3` (Uptime Monitor Check):**
  - **First check `/healthz` HTTP status (`apps/server/src/index.ts:130-143`):** currently `/healthz` ALWAYS returns HTTP `200` even if `db === "down"` or `sandbox === "unavailable"`! Update `/healthz` (in `T30`) to return **HTTP `503`** whenever `db` or `sandbox` is degraded (keeping the exact validated JSON body) so UptimeRobot's HTTP status check actually fires alerts on DB/runner outages!
  - Verify existing external monitor (UptimeRobot): target `https://pairprep-live.eastasia.cloudapp.azure.com/healthz`, interval `5 min`, alert after `2` consecutive failures, email confirmed + test alert logged. Also confirm Atlas Network Access allows the GitHub Actions backup runner (note: GitHub-hosted runner IPs change — document Atlas IP-allowlist/peering trade-off honestly and decide before enabling cron!).

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- **Atlas Network Access trap for GitHub Actions `backup-db.yml`:** GitHub-hosted `ubuntu-latest` runners have dynamic IPs! Do **NOT** blindly add `0.0.0.0/0` to Atlas without weighing risk. Options to decide with user before enabling `backup-db.yml`:
  - **(A)** Dedicated **Atlas API ephemeral IP allowlist**: add runner IP via Atlas Admin API in step 1 with **`deleteAfterDate` set to `+15 min` (crash-proof server-side expiry failsafe)**, poll/retry **15–60s for propagation backoff** before running `mongodump`, and remove the entry in a final `if: always()` step — keeps Atlas locked down 24/7 even if the runner crashes mid-job!
  - **(B)** Run `mongodump` off-peak via a tiny Azure Container Instance / scheduled VM swap-safe low-memory invocation (only if Atlas API key not wanted; monitor RAM strictly!).
  - **(C)** Upgrade Atlas to M10/Flex with built-in managed backups (paid — only if user approves budget).
- **`OPS-4` alignment:** 30-day backup retention ensures deleted-account data (`DELETE /api/v1/me`) disappears from backups within 30 days automatically, matching PRD `OPS-4` (_"data is removed within 30 days"_).
- **Restore script safety:** Hard-refuse restoring into production URI substring unless explicitly overridden; double-confirm scratch DB name.

### 5. Security, Privacy & Budget Rules

- Read-only backup DB user (`read` role on `pairprep` DB only — never `atlasAdmin`).
- Backup archive encrypted at rest **before** leaving the runner; encryption key stored in GitHub Secrets + offline user backup (never in the bucket!).
- Zero secrets printed in workflow logs; verify `gitleaks` passes.
- Zero `Room Non-Editor JS` / `App Entry JS` / `App CSS` impact (`T30` is server + CI + ops only).

### 6. Test & Verification Plan

- `[NEW]` `apps/server/src/__tests__/admin/adminModeration.test.ts`:
  - `401` unauthenticated, `403` guest, `403` normal `"user"` on `/api/v1/admin/*`.
  - `400 CANNOT_DISABLE_SELF` when owner-admin targets self.
  - Disabling user deletes sessions → old cookie returns `401` immediately; re-enabling allows fresh login.
  - Regression assertions confirming `kick` (15-min cooldown) and `ban` (precedence over kick) still pass.
- Manual/CI backup workflow dispatch (`workflow_dispatch`) → confirm encrypted file created, size `> 0`, download + decrypt + timed restore into scratch DB (`< 1 hr`) → verify doc counts & replay check → drop scratch DB.
- Record `OPS-2` restart reconnect timings (`<= 10 s`), `QA-5` rollback rehearsal timings, and `OBS-3` uptime monitor screenshot/confirmation (metadata only, no secrets).

### 7. Acceptance Criteria

- [ ] Daily encrypted off-VM backup workflow succeeds with 30-day retention and failure alerting (`OPS-1`, `OPS-4` aligned).
- [ ] Restore drill completed once against scratch DB, timed (`< 1 hr`), collection counts & 1 replay verified, scratch DB deleted (`OPS-1`).
- [ ] `QA-5` rollback procedure verified and timed (`ci.yml` + `infra/deploy.sh`).
- [ ] `OPS-2` SIGTERM restart drill proves edits flush and clients reconnect within `<= 10 s` (`stop_grace_period: 15s` active).
- [ ] `OBS-3` `/healthz` returns HTTP `503` when `db` or `sandbox` is degraded; external 5-min uptime monitor + 2-fail email alert confirmed live.
- [ ] `SEC-7` owner-admin disable/enable API revokes sessions, Socket.IO sockets, **and** open Hocuspocus Yjs WebSocket sessions; tested alongside existing room kick (15m) & ban; `requireOwnerAdmin` exported cleanly for `T31`.

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: owner UI dashboard (`T31`), full runbook prose (`T32`), live load/soak (`T33`).
- Stop immediately if Atlas IP access design would leave `0.0.0.0/0` open permanently without explicit user approval.
- **Failure Playbook:** If `backup-db.yml` `mongodump` times out with network error, verify Atlas IP propagation wait (15–60s retry) and `deleteAfterDate` cleanup; if `stop_grace_period` still kills mid-flush, inspect open WS close promises in `syncServer.drainAndShutdown()`; if `/healthz` `503` triggers spurious deploy rollback during runner startup, verify `ci.yml` retry window (`12 × 5s = 60s`).
- Rollback: disable `backup-db.yml` schedule / revert `admin.ts` PR (zero destructive migrations).

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t30-backups-dr-chaos-moderation.md` + update `../study-notes/README.md`: explain off-VM encrypted backups, Atlas dynamic-IP trade-offs, restore verification vs blind backup checks, SIGTERM draining, and session revocation on account disable.

---

## T31. Owner-only metrics page (`MET-1`)

### 1. Metadata

- **ID:** `T31`
- **Title:** Owner-only `7d` / `30d` product & engineering metrics API + lazy-loaded UI page (`MET-1`), reusing `requireOwnerAdmin` (`T30`) and live `OBS-5` snapshot (`T29`)
- **Branch:** `task/T31-owner-metrics-page`
- **PRD IDs:** `MET-1` (plus compact owner disable control hooking into `T30`'s `SEC-7` API)
- **Priority:** Must-Do (P0 per PRD §8.4)
- **Depends On:** `T29` (`OBS-5`), `T30` (`requireOwnerAdmin` + `SEC-7` API)
- **Estimated Effort:** `6–8 h`
- **Cost / RAM Impact:** `\$0`; minimal aggregation load (owner-only, `5-min` soft cache or `60s` cooldown, indexed queries)

### 2. Context & Verified Current Code State (`502f371`)

- `PRD.md:559` lists `GET /api/v1/admin/metrics` as Phase 2 while §8.4 (`MET-1`) lists it as Phase 3 (reconciled in Phase 2 Appendix C-8).
- `apps/server/src/models/users.ts:34` already stores `role: "user" | "owner-admin"`.
- `apps/server/src/models/events.ts:23` only indexes `{ roomId: 1, ts: 1 }` — **`7d`/`30d` time-range queries need a `{ ts: 1 }` or `{ type: 1, ts: -1 }` index** to avoid full collection scans as data grows!
- `apps/web/src/App.tsx:100-115` lazy-loads every page route separately. Adding a lazy `/admin/metrics` route keeps **`App Entry JS` and `Room Non-Editor JS` unchanged**!
- `infra/Caddyfile:37` sets `noindex, nofollow` + `no-referrer` on `/r/* /s/* /dashboard /dashboard/* /problems /problems/*` — **add `/admin/*`** so owner metrics pages are never indexed or leak referrers!

### 3. Concrete Deliverables & File-by-File Edit Plan

- **Shared DTOs (`packages/shared/src/admin/index.ts`, export in `packages/shared/package.json`):**
  - Zero-Zod pure TS types for web + optional Zod schemas for server response validation (`window: "7d" | "30d"`).
  - **Check `GET /api/v1/me` + `UserPrivateDtoSchema` (`packages/shared/src/__tests__/schemas.test.ts:267`):** `toUserPrivateDto` currently enforces an exact key set (excluding `role`, `providerId`, `disabled`). Add explicit `role` (or boolean `isOwnerAdmin`) to `UserPrivateDto` / `UserPrivateDtoSchema` + update `schemas.test.ts` so the frontend safely gates the conditional `"Metrics"` link without guessing or decoding DB records.
- **Indexes (verify non-destructive via `verifyRequiredDatabaseIndexes` if applicable):**
  - `apps/server/src/models/events.ts`: add `{ ts: 1 }` index (and `{ userId: 1, ts: 1 }` if needed for return-rate query).
  - Check `rooms` (`createdAt`, `type`, `status`; confirmed **`startedAt` and `endedAt` are top-level fields on `IRoom`** at `apps/server/src/models/rooms.ts:49-50,102-103`, NOT nested inside `interviewState`!), `users` (`createdAt`), `guests` (`createdAt`), `submissions` (`ts`, `verdictSummary`), `scorecards` (`updatedAt` / `roomId`) for indexed `7d`/`30d` reads.
- **Metrics Service (`apps/server/src/services/metricsService.ts`):**
  - Computes **every** PRD §20.1 & §20.2 metric honestly from **MongoDB persisted collections** (so restarts/deploys NEVER wipe `7d`/`30d` history), returning `null` / `"No data yet"` honestly where a source isn't persisted (never fake `0` or invented numbers!):
    - **PRD §20.1 Product Metrics:**
      1. `registeredUsers` (total + new in window from `users`)
      2. `guestParticipants` (distinct guests created/joined in window from `guests`)
      3. `roomsCreated` (total + daily buckets split `practice` vs `interview` from `rooms`)
      4. `completedInterviews` (interview rooms reaching `ended` with a saved `scorecard`)
      5. `weeklyActiveUsers` (distinct signed-in users with `events` in last `7d`)
      6. `returnRate` (share of users joining a room again within `7d` of first join event)
      7. `sessionLengthMedianSec` (median top-level `endedAt - startedAt` for ended interview rooms where both timestamps exist)
      8. `featureUse` (share of rooms/sessions using `run`, `submit`, `replay`, `follow`): **discovery check verified on `502f371` — `apps/server/src/` currently appends zero `replay` or `follow` events into `events`!** Either instrument lightweight typed `eventRepo.appendEvent` calls (`type: "replay_opened"` / `"follow_started"`, debounced once per room/user/session) inside `T31` OR return `null` with an explicit `"Not yet instrumented"` badge — **never fake `0%`**!
    - **PRD §20.2 Engineering Metrics:**
      1. `liveSnapshot` from `OBS-5` (`getRuntimeMetricsSnapshot()` — uptime, active rooms/sockets, live `syncLatencyMs` p50/p95, live `runDurationMs` / `submitDurationMs` / `queueWaitMs` p95, `verdicts`, HTTP error rates, process/VM RAM, clearly labelled _"Since last restart"_)
      2. Persisted submission/judge metrics in window (`runSuccessRate`, verdict distribution, judge duration `p95` from `submissions`)
      3. `uptime`, `deployFrequency`, `testHealth` links/notes marked `"External (UptimeRobot / CI)"` where not stored in Mongo (no fabricated numbers!)
  - Rate-limit `GET /api/v1/admin/metrics` (`30 req/min/user`) + optional `30s` in-process cache keyed by `window` to protect Atlas M0 & `891 MiB` VM from spam.
- **API Route (`apps/server/src/routes/admin.ts`):**
  - `GET /api/v1/admin/metrics?window=7d|30d` (`requireAuth`, `requireOwnerAdmin`, `no-store`, Zod `.strict()` query).
- **Caddy Headers (`infra/Caddyfile:37`):**
  - Add `/admin /admin/*` to `@app_routes` (`X-Robots-Tag "noindex, nofollow"`, `Referrer-Policy "no-referrer"`, `X-Frame-Options "DENY"`).
- **Lazy Frontend Route (`apps/web/src/pages/OwnerMetricsPage.tsx`):**
  - Registered lazily in `apps/web/src/App.tsx` under `/admin/metrics` (`ProtectedRoute` + graceful `403` state if non-owner visits URL).
  - **Zero heavy chart libs** (no `recharts`/`chart.js` — pure accessible SVG bars/sparklines or CSS bars reusing `tokens.css` variables, keeping chunk tiny and `App CSS <= 120 KiB`!).
  - Toggle `7d` / `30d`, clean KPI cards, daily rooms stacked bar (`practice` vs `interview`), feature-use horizontal bars, live `OBS-5` operational panel clearly badged _"Live since restart"_, plus a compact `User Status` lookup/disable panel calling `T30`'s `PATCH /api/v1/admin/users/:id/status` (`SEC-7`) with confirmation modal.
  - Responsive down to `360px` (`0px` overflow), WCAG 2.1 AA (`0` axe violations), light & dark themes.
  - Show an unobtrusive `"Metrics"` link in `DashboardPage` / `ProfileModal` **only** when `user.role === "owner-admin"` (zero clutter for regular users!).

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- **Strict honesty rule for §20.2 metrics:** Never invent uptime %, deploy frequency, or sync latency inside Mongo responses if no persisted source exists — surface `"Tracked externally (UptimeRobot / GitHub Actions)"` or `null` with an honest tooltip.
- **Empty DB / fresh window:** Return clean `null` ratios (`"—"` in UI, never `NaN%` or divide-by-zero!).
- **Deleted users (`T26`):** `returnRate` / `WAU` ignore deleted user IDs gracefully; `completedInterviews` remain counted accurately.
- **Chunk isolation:** Confirm `OwnerMetricsPage` chunk is NOT statically imported by `App.tsx`, `RoomPage.tsx`, or `DashboardPage.tsx`.

### 5. Security, Privacy & Budget Rules

- Every `/api/v1/admin/*` route requires `requireAuth` + `requireOwnerAdmin` + `no-store`.
- Return **aggregate counts only** from `/admin/metrics` — zero raw emails, room slugs, source code, chat text, or share tokens!
- `App Entry JS` and `Room Non-Editor JS`: **`0` KiB growth** (target `< 0.5 KiB` for conditional nav link); `App CSS <= 120 KiB`.
- Re-verify `X-Robots-Tag: noindex, nofollow` & `Referrer-Policy: no-referrer` on `/admin/metrics`.

### 6. Test & Verification Plan

- `[NEW]` `apps/server/src/__tests__/admin/adminMetrics.test.ts`: auth matrix (`401`/`403`/`200`), `7d` vs `30d` window math, empty DB zero `NaN`, `completedInterviews` requires scorecard, `returnRate` edge cases, `0` PII/emails/slugs in JSON response.
- `[NEW]` `test/e2e/owner-metrics.spec.ts`: non-owner sees `403` state; owner loads `/admin/metrics`, switches `7d`/`30d`, checks `0` axe violations (dark & light) + `360px` `0px` overflow.
- `npm run format:check; npm run lint; npm run typecheck; npm run build; npm run perf:budget`.
- Live check on Azure: verify `/admin/metrics` headers (`noindex`, `no-referrer`, `DENY`), Observatory `A+`, and real Atlas figures rendering cleanly.

### 7. Acceptance Criteria

- [ ] `GET /api/v1/admin/metrics?window=7d|30d` enforces `owner-admin` (`401`/`403`), returns all §20.1 product metrics from Mongo + §20.2 persisted judge stats + live `OBS-5` operational snapshot with zero PII.
- [ ] History survives server restart/deploy (proven by test/observation).
- [ ] `/admin/metrics` lazy route renders cleanly on desktop & `360px` mobile (dark & light, `0` axe violations), with `App Entry JS`, `Room Non-Editor JS`, and `App CSS` under caps.
- [ ] Compact `SEC-7` owner disable/re-enable control wired to `T30` API with confirmation.
- [ ] `infra/Caddyfile` applies `noindex, nofollow` + `no-referrer` + `DENY` on `/admin/*`.

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: external BI tools, CSV exports, user-facing analytics, third-party analytics beacons (explicitly forbidden by PRD §20.4!).
- **Failure Playbook:** If `GET /api/v1/admin/metrics` hits Atlas timeouts or slow aggregations, inspect `explain("executionStats")` on `events` (`{ ts: 1 }`) and raise in-process response cache TTL from `30s` to `60–120s`; if `schemas.test.ts` fails after adding `role`/`isOwnerAdmin` to `UserPrivateDto`, verify zero private fields (`providerId`, `disabled`, `lastLoginAt`) were leaked.
- Rollback: revert PR (new index on `events.ts` is harmless to leave or drop).

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t31-owner-metrics-page.md` + update `../study-notes/README.md`: explain persisted Mongo aggregation vs volatile in-process `OBS-5` snapshots, avoiding `NaN` / full collection scans, RBAC `owner-admin` guards, and zero-lib accessible SVG charts.

---

## T32. Documentation, ADRs, API reference, runbook & legal updates

### 1. Metadata

- **ID:** `T32`
- **Title:** Fresh `< 10 min` README quickstart (`DOC-1`), architecture diagram (`DOC-2`), `>= 6` ADRs (`DOC-3`), REST + WS API reference (`DOC-4`), operations runbook (`DOC-5`), and updated `/privacy` & `/terms` (`OPS-5`)
- **Branch:** `task/T32-docs-adrs-runbook-legal`
- **PRD IDs:** `DOC-1`, `DOC-2`, `DOC-3`, `DOC-4`, `DOC-5`, `OPS-5`
- **Priority:** Must-Do (P0/P1)
- **Depends On:** `T30`, `T31` (runbook records real backup/restore/rollback/admin paths; legal covers Sentry & `MET-1`!)
- **Estimated Effort:** `6–8 h`
- **Cost / RAM Impact:** `\$0`, zero VM RAM impact

### 2. Context & Verified Current Code State (`502f371`)

- **`README.md` (`DOC-1`):** Stale — says `Node.js >= 20.0.0` (actual `>= 22.22.2` in `package.json:63`), attributes sandbox runner to `apps/server` (actual `apps/runner`), omits `infra/docker-compose.test.yml`, Vite `:5173` proxy note, and exact local quickstart verification commands.
- **Architecture diagram (`DOC-2`):** Zero `.svg` / `.mmd` / dedicated diagram doc exists in `docs/` (only embedded text reference in `PRD.md` §10).
- **ADRs (`DOC-3`):** No `docs/adr/` directory exists yet.
- **API reference (`DOC-4`):** Only `docs/api-examples.http` exists; no comprehensive REST + Socket.IO + Hocuspocus reference covering Phase 1, Phase 2, and Phase 3 routes (`admin`, `replay`, `scorecards`, `problems`, `submissions`, `interviews`, `me`).
- **Runbook (`DOC-5`):** No runbook exists in `docs/`.
- **Legal pages (`OPS-5`):** `apps/web/src/marketing/privacy.tsx:78` and `apps/web/src/marketing/terms.tsx:71` still say _"There is no self-service deletion: users request deletion via `/contact`."_ and omit Session Replay, Scorecards, Share Links, Candidate Reflections, `30-day` backup retention, and Sentry error tracking.

### 3. Concrete Deliverables & File-by-File Edit Plan

- **`DOC-1` (`[MOD]` `README.md`):**
  - Fix prerequisites (`Node.js >= 22.22.2`, Docker Desktop), exact monorepo map (`apps/web`, `apps/server`, `apps/runner`, `packages/shared`, `infra`), exact local ports (`:5173` Vite, `:3000` API, `:4000` runner), `docker-compose.test.yml` / Mongo setup, `.env.example` walkthrough, `problems:seed`, test commands, and **real timed `< 10 min` fresh-clone verification log**.
- **`DOC-2` (`[NEW]` `docs/architecture.md`):**
  - Clean Mermaid architecture diagram matching PRD §10 + real deployed topology (Browser → Caddy TLS `:443` → `infra-api-1` `:3000` → internal `runner_net` → `infra-runner-1` `:4000` → Docker socket → ephemeral `128M` no-net sandbox containers; MongoDB Atlas; off-VM encrypted backup cron; Sentry; UptimeRobot), plus edit/run/submit data flows and trust boundaries.
- **`DOC-3` (`[NEW]` `docs/adr/` — `>= 6` concise ADRs using consistent Context / Decision / Alternatives / Consequences format):**
  1. `0001-crdt-yjs-over-ot.md` (Yjs + Hocuspocus vs OT)
  2. `0002-isolated-docker-sandbox-runner.md` (separate `runner` container, compile-once per-test, no `expected` in sandbox)
  3. `0003-mongodb-storage-and-replay-compaction.md` (`doc_updates` + `seq: 0` retention + write-first 30-day compaction + separated `problem_tests`)
  4. `0004-single-origin-azure-vm-hosting.md` (Caddy same-origin cookies, `Standard B2ats v2` `891 MiB` usable-RAM trade-offs)
  5. `0005-auth-sessions-and-hash-only-share-links.md` (OAuth2 + `httpOnly` sessions + guest isolation + SHA-256 `shareTokenHash` + `author-N` aliasing)
  6. `0006-rate-limiting-and-concurrency-guards.md` (multi-tier limiters, `1+5` run queue, `MemAvailable` guard, idempotency keys)
  7. _(Optional bonus)_ `0007-same-origin-observability-and-off-vm-backups.md` (from `T29`/`T30`)
- **`DOC-4` (`[NEW]` `docs/api-reference.md`):**
  - Complete REST endpoint table & request/response/error/auth summary covering `/healthz`, `/api/ping`, `/api/v1/auth/*`, `/api/v1/me/*`, `/api/v1/rooms/*`, `/api/v1/problems/*`, `/api/v1/runs/*`, `/api/v1/submissions/*`, `/api/v1/share/*`, `/api/v1/admin/*`.
  - Socket.IO room event catalog (direction, payload, auth/role rule, rate limits) + Hocuspocus `/sync` protocol/anti-forgery summary (`4003` close on forged `clientId`).
  - Note: cross-check directly against actual `apps/server/src/routes/*.ts` and `packages/shared` (zero hallucinated routes!).
- **`DOC-5` (`[NEW]` `docs/runbook.md`):**
  - Step-by-step operational procedures verified against `T30` drills:
    1. Deploy (`main` CI/CD + `docker compose` + `/healthz` check)
    2. Rollback (automatic `rollback_handler()` + manual single-command previous SHA redeploy)
    3. Backup & Restore (`backup-db.yml`, `scripts/ops/restore-backup.sh`, scratch-DB validation, recovery time recorded in `T30`)
    4. Sandbox Incident (leftover container sweep `docker ps -aq --filter label=pairprep=sandbox`, stuck runner restart, emergency `RUNNER_ENABLED=false`)
    5. Secret / Cookie Rotation (`SESSION_SECRET`, `RUNNER_SECRET`, `BACKUP_ENCRYPTION_KEY`, OAuth secrets, `LOG_HASH_SALT`)
    6. Load/Quota Handling (`10 rooms/user/hr`, `85%` VM RAM threshold, Sentry quota exhaustion, UptimeRobot alert triage)
    7. Owner Account Moderation (`SEC-7` disable/enable flow & CLI `set-owner-admin.mjs`)
- **`OPS-5` (`[MOD]` `apps/web/src/marketing/privacy.tsx` & `terms.tsx`):**
  - Replace outdated _"no self-service deletion"_ text with accurate `DELETE /api/v1/me` self-service deletion (+ immediate DB cascade, `"Deleted User"` anonymization in other owners' rooms, and `30-day` expiry from encrypted backups) while keeping `/contact` for assistance.
  - Document Session Replay, Interview Scorecards, revocable Share Links, private Candidate Reflections, `30-day` inactivity room archiving, and Sentry error telemetry (explicitly noting code/chat/cookies are never sent!).

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- Keep `docs/PRD.md` wording untouched except if noting the resolved §13.1 `MET-1` phase note cleanly (avoid noisy large diffs on `PRD.md`).
- Zero fake timings in `docs/runbook.md` or `README.md` quickstart — actually run the fresh-setup steps and record real elapsed minutes!
- Ensure zero links to local-only `study-notes/` or the 13 pre-existing untracked `docs/notes/*.md` files.

### 5. Security, Privacy & Budget Rules

- Zero real IPs/private keys/DSNs/tokens in runbook examples (use placeholders like `<VM_SSH_KEY>`, `<OWNER_USER_ID>`).
- Legal pages remain plain JSX (zero `dangerouslySetInnerHTML`, zero extra dependencies, `App CSS` unchanged).

### 6. Test & Verification Plan

- `npm run format:check; npm run lint; npm run typecheck; npm run build; npm run perf:budget`
- `npx playwright test test/e2e/perf-and-a11y.spec.ts` (covers `/privacy` & `/terms` `axe` + mobile overflow if included, else quick verification!)
- Fresh-clone README quickstart timing check (`< 10 min`).
- Cross-check all markdown internal links resolve cleanly.

### 7. Acceptance Criteria

- [ ] `README.md` verified end-to-end in `< 10 min` (`DOC-1`).
- [ ] `docs/architecture.md` diagram matches deployed PRD §10 topology (`DOC-2`).
- [ ] `>= 6` concise ADRs exist under `docs/adr/` (`DOC-3`).
- [ ] `docs/api-reference.md` accurately lists every live REST endpoint, Socket.IO event, and Hocuspocus `/sync` contract (`DOC-4`).
- [ ] `docs/runbook.md` covers deploy, rollback, restore, sandbox incident, secret/cookie rotation, and quota handling with real `T30` notes (`DOC-5`).
- [ ] `/privacy` & `/terms` accurately describe `DELETE /api/v1/me`, Replay, Scorecards, Share Links, Reflections, `30-day` backups, and Sentry (`OPS-5`).

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: Phase 4 specs, marketing landing redesign, modifying `.prettierignore`.
- **Failure Playbook:** If fresh-clone README quickstart exceeds `10 min` or hits a missing env var/port mismatch, fix `.env.example` or `README.md` before closing `T32`; if any internal Markdown link breaks, verify relative paths from the file's directory.
- Rollback: revert docs PR cleanly.

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t32-docs-adrs-runbook-legal.md` + update `../study-notes/README.md`: interview talking points distilled from all 6 ADRs and operational runbook incident scenarios.

---

## T33. Capacity load, 2-hr soak, Phase 3 baseline & `v0.3.0` release gate

### 1. Metadata

- **ID:** `T33`
- **Title:** `PERF-1` (`25 rooms × 50 VUs × 10 min` staged load test), `PERF-2` (`10 rooms × 2 VUs × 2 hr` soak test), `docs/notes/phase3-baseline.md`, final `docs/notes/phase3-traceability.md`, dynamic `/healthz` `0.3.0`, tag & GitHub Release **`v0.3.0`**
- **Branch:** `task/T33-phase3-gate` (scripts/results) → `chore/T33-finalize-v0.3.0` (version bump, finalized docs, release)
- **PRD IDs:** `PERF-1`, `PERF-2`, plus final sign-off of all 31 PRD §8 IDs + 3 carryovers (`SEC-1..5`, `QA-2..4`, `QA-6`, `OPS-3`, etc.)
- **Priority:** Must-Do (P0/P1 Phase 3 Gate)
- **Depends On:** `T28`–`T32` (plus `T28b` if triggered)
- **Estimated Effort:** `8–12 h` (includes `>= 2 hr` wall-clock soak)
- **Cost / RAM Impact:** `\$0` on existing `B2ats v2` _(conditional VM RAM upgrade discussion ONLY if `PERF-1` breaches `85%` RAM)_

### 2. Context & Verified Current Code State (`502f371`)

- `scripts/load/k6-phase2-smoke.src.mjs` (compiled via `scripts/load/build-k6-bundle.mjs` into ignored `k6-phase2-smoke.js`) already fixes the `grafana/k6:0.55.0` `exec.scenario.iterationInInstance` VU slot bug and `.items`/`.submissionId` judge DTO mapping.
- **Do NOT modify `k6-phase1-smoke.js` or `k6-phase2-smoke.js` baselines** — create a new `scripts/load/k6-phase3-load.src.mjs` (+ `k6-phase3-soak.src.mjs` or mode flag)!
- `roomCreationLimiter` (`apps/server/src/middleware/roomRateLimiter.ts:10`) enforces **`10 rooms/user/hr`**. Creating `25` rooms cleanly **without weakening production limits** requires **`>= 3` dedicated test accounts** (e.g., `10 + 10 + 5` rooms, or `9 + 9 + 7` for headroom!).
- `v0.2.0` `10×2×5m` baseline hit **`63%` peak RAM** (`69%` brief spike during C++20 compile), `Sync p50=138.0 ms` vs `RTT p50=133.0 ms` (`~5 ms` overhead), `Sync p95=685.1 ms < RTT p95=818.0 ms` from Pune → East Asia.

### 3. Concrete Deliverables & File-by-File Edit Plan

- **`scripts/load/k6-phase3-load.src.mjs` (+ built bundle via `build-k6-bundle.mjs`):**
  - Accepts `>= 3` cookie env vars (`PAIRPREP_COOKIE_A`, `PAIRPREP_COOKIE_B`, `PAIRPREP_COOKIE_C`, optional `ROOM_SPLIT_A`/`B`/`C`, default `10 + 10 + 5 = 25` rooms).
  - Pre-flight asserts `ROOM_SPLIT_A <= 10`, `B <= 10`, `C <= 10` so a single account never triggers `429`!
  - **Single-IP `apiRateLimiter` (`100 req/min/IP`) guardrail:** Explicitly **pace `setup()` room creation and `teardown()` deletion across `~60–90s`** (e.g., `~2.5–3s` spacing per request) so running k6 from a single IP never trips `429`! Pre-check whether `/socket.io/` or `/sync` applies any per-IP rate or concurrent-WS cap for `50` VUs originating from one IP before launching.
  - Supports `ENABLE_JUDGE=false|true` for **staged ramp**:
    - **Stage 1 (`PERF-1a`, WS-only):** `25 rooms × 50 VUs × 10 min` continuous typing + chat pings (zero judge containers) to isolate pure Node/Yjs/Socket.IO capacity and RAM ceiling.
    - **Stage 2 (`PERF-1b`, WS + Judge):** `25 rooms × 50 VUs × 10 min` + periodic Python & C++20 `pilot-two-sum` submissions (`judgeEvery=45–60s`) ONLY if Stage 1 stayed comfortably `< 75%` RAM!
    - **Stage 1 → Stage 2 room-creation quota math:** With `3` accounts (`30 rooms/hr` combined), running `25` rooms in Stage 1 leaves only `5` slots in the rolling 1-hour window — wait **`>= 65 min` cooldown between Stage 1 and Stage 2**, OR provision **`>= 5` test accounts** (`50 rooms/hr`) to run both stages back-to-back without `429`!
  - Uses base64-clean SSH **`85%` RAM auto-abort watcher** (`free -m`, `MemAvailable`, swap, `docker stats --no-stream`, `pairprep=sandbox` count every `15 s`) with **mandatory clean teardown** deleting all `25` rooms and verifying `0` leftover `pairprep=sandbox` containers.
  - Reports **honest WAN RTT decomposition:** `Sync p50/p95/p99` alongside `WS Ping RTT p50/p95/p99` and estimated **server-side overhead (`Sync - RTT`)** so Pune → East Asia cross-continent RTT (`~133 ms` P50) is never conflated with Node server latency!
- **`scripts/load/k6-phase3-soak.src.mjs` (or `MODE=soak`):**
  - **`PERF-2`: `10 rooms × 2 VUs × 2 hr` (`7,200 s`)** steady typing + periodic chat + optional light judge checks (`every 5–10 min`).
  - **Session expiry & k6 memory guard:** Confirmed `apps/server/src/middleware/session.ts:111,117` uses `rolling: true` and `maxAge = 7 days` (`>> 2 hr`), so cookies stay valid across the full soak without browser logout. Configure bounded k6 output/summary (avoid unbounded per-sample JSON dump files across 2 hours — disable `--out json` on raw ticks or stream only aggregated intervals!).
  - Run from a **stable, non-sleeping host** (laptop with sleep/hibernation disabled + AC power, OR an off-VM cloud runner/VM — do NOT rely on a laptop that sleeps after 15 min!).
  - Captures VM `MemAvailable`, `infra-api-1` RSS, `infra-runner-1` RSS, `heapUsed` (via `OBS-5` / `MET-1`), swap, and container restarts every `60 s`.
  - Pass check: **`< 10%` memory growth** from stabilized `t=10m` baseline to `t=120m`, **`0` crashes / restarts**, `0` leaked sandbox containers, `0` leftover rooms.
- **Conditional VM Scaling Decision Rule (`B2ats v2` `891 MiB` usable RAM):**
  - **Stay on `Standard B2ats v2` (`\$0` extra)** if Stage 1 & 2 stay `< 85%` peak RAM with `0` OOM kills and `< 1%` error rate.
  - **If `PERF-1` crosses `85%` RAM or triggers swap thrashing:** STOP cleanly, commit the honest ceiling result (`phase3-baseline.md`), and present the user with explicit options: (A) keep free `B2ats v2` and document max tested capacity honestly (`e.g., 15 rooms / 30 VUs` safe cap), OR (B) temporarily/permanently resize Azure VM to `2 GiB`+ RAM (paid — user cost approval required!) and re-run `PERF-1`.
- **Committed Results & Final Docs:**
  - `[NEW]` `docs/notes/phase3-baseline.md` — real raw outputs, environment specs, Idle / Mid-Load / Post-Teardown VM tables, RTT vs server-overhead breakdown, soak memory-growth curve summary, security scan ID, backup restore time, rollback time, restart reconnect time.
  - `[MOD]` `docs/notes/phase3-traceability.md` — flip every row to `PASS` / `PASS (CI)` / `PASS (Live)` strictly backed by real evidence (**`0 PENDING`**, **`0 NOT PROVEN`**).
  - `[MOD]` `docs/releases/v0.3.0.md` — change `DRAFT` → `RELEASED`, fill all `[TBD]` placeholders with real measured data.
- **Version Bump & Release (`chore/T33-finalize-v0.3.0`):**
  - Bump `"version": "0.2.0"` → `"0.3.0"` across all **5 `package.json` files** (`root`, `packages/shared`, `apps/runner`, `apps/server`, `apps/web`) + sync `package-lock.json`.
  - Merge PR → `main` → watch all 5 CI/CD jobs green → verify live **`GET /healthz`** returns **`"version": "0.3.0"`** + **`"gitSha": "<merged-sha>"`** (enabled by `T28`!) + `db: "ok"` + `sandbox: "ok"`!
  - Create & push annotated tag `v0.3.0` and publish GitHub Release from `docs/releases/v0.3.0.md`.

### 4. Architecture / Design Decisions, Edge Cases & Failure Modes

- Test cookies live strictly outside the repo (`scratch/phase3-auth/`), loaded via Docker `--env-file`, never printed, and **deleted immediately** after teardown.
- Do **not** log out of the 3 test accounts in the browser while k6 is running (lesson learned from Phase 2 `8×2` interrupted run!).
- Add `k6-phase3-*.js` generated bundles to `.prettierignore` / `eslint.config.mjs` if built locally, keeping `k6-phase1-smoke.js` and `k6-phase2-smoke.js` untouched.
- If `PERF-1` error rate `>= 1%` or `Sync p95` server overhead spikes `> 200 ms`, diagnose root cause (GC pause, Mongo write batching, event-loop lag, C++ compile CPU contention) before tagging `v0.3.0`.

### 5. Security, Privacy & Budget Rules

- Never weaken `roomCreationLimiter`, `apiRateLimiter`, `RUN_QUEUE_ACTIVE_CAP`, or Caddy CSP to pass load tests.
- Re-confirm Observatory v2 **`A+` (`110`, `12/12`)**, `0` CSP violations, `gitleaks` clean, `verify_deployed_sandbox.mjs` `8/8 PASS`, `0` leftover rooms/containers after load & soak.
- Delete all temporary auth files immediately after run verification.

### 6. Test & Verification Plan

- `node --check scripts/load/k6-phase3-load.js` + verify `3`-account slot uniqueness locally before hitting Azure.
- `PERF-1a` (`25×50×10m` WS-only) + `PERF-1b` (`25×50×10m` WS+Judge) with `85%` RAM watcher.
- `PERF-2` (`10×2×2h` soak) from stable non-sleeping host.
- Final `npm run format:check; npm run lint; npm run typecheck; npm run test; npm run build; npm run perf:budget`.
- Full 4-job PR CI + 5-job `main` CI/CD + live `/healthz` confirming `"version": "0.3.0"`.

### 7. Acceptance Criteria

- [ ] `PERF-1` (`25×50×10m`) executed with `>= 3` accounts, `< 1%` errors, honest RTT vs server-overhead `p95` reported, peak RAM `< 85%` (or scaling rule cleanly executed and documented).
- [ ] `PERF-2` (`10×2×2h`) soak completed with `< 10%` memory growth (`t=10m` → `t=120m`) and `0` crashes/restarts.
- [ ] `0` leftover k6 rooms across all 3 accounts and `0` leftover `pairprep=sandbox` containers.
- [ ] `docs/notes/phase3-baseline.md` committed with real verbatim telemetry.
- [ ] `docs/notes/phase3-traceability.md` shows **`0 PENDING` / `0 NOT PROVEN`** across all 34 rows (31 PRD §8 IDs + 3 carryovers).
- [ ] All 5 `package.json` files bumped to `"0.3.0"`, live `/healthz` confirms `"version": "0.3.0"` + exact `gitSha`, tag `v0.3.0` pushed, and GitHub Release published.

### 8. Out of Scope / Stop Conditions / Failure Playbook & Rollback Notes

- Out of scope: Phase 4 features (`P4-1..3`), multi-region HA cluster, paid monitoring upgrades.
- Stop immediately if `85%` RAM watcher triggers during `PERF-1` or `PERF-2`, or if any data-loss/crash occurs.
- **Failure Playbook:** If `setup()`/`teardown()` hits `429`, increase pacing interval (`>= 3s`) or confirm `>= 65 min` cooldown / `>= 5` accounts; if an interrupted run leaves rooms behind, delete them explicitly by slug across all test accounts before retrying; if `PERF-1` breaches `85%` RAM, capture `docker stats` + `free -m`, commit the honest ceiling, and apply the conditional VM scaling rule above.
- Rollback: revert version bump PR if needed; `v0.2.0` tag remains intact.

### 9. Companion `study-notes/` Deliverable (Outside Repo)

- Create `../study-notes/t33-load-soak-phase3-gate.md` + update `../study-notes/README.md`: explain honest WAN RTT vs server-overhead p95 measurement, staged load ramping, soak memory-leak triage, and `v0.3.0` production readiness talking points.

---

## 1. Full PRD §8 Traceability Index (31 IDs + 3 Carryovers)

| ID       | Summary                                                                    | Owning Task(s)         | Verification Type                                               |
| :------- | :------------------------------------------------------------------------- | :--------------------- | :-------------------------------------------------------------- |
| `SEC-1`  | Rate limiting (API/run/room/chat/receipts)                                 | Re-verify in `T33`     | Existing unit/integration + live `T33` quota check              |
| `SEC-2`  | Input validation & oversized payload rejection                             | Re-verify in `T33`     | Existing Zod tests + `T29` client-error relay tests             |
| `SEC-3`  | Web security headers (`A+`, CSP, CSRF, CORS)                               | `T29`, `T31`, `T33`    | Live Mozilla Observatory v2 + `csp-check.mjs`                   |
| `SEC-4`  | Sandbox hardening & 10-attack escape suite                                 | Re-verify in `T33`     | CI `sandbox` job + live `verify_deployed_sandbox.mjs`           |
| `SEC-5`  | Secrets handling & CI secret scan                                          | Re-verify in `T33`     | CI `gitleaks v8.21.2` + `T29` scrubber tests                    |
| `SEC-6`  | Weekly dependency hygiene & vulnerability audit                            | `T28`                  | `.github/dependabot.yml` + `dependency-audit.yml` + `npm audit` |
| `SEC-7`  | Moderation: kick (15m), ban, owner disable account                         | `T30`, `T31` (UI)      | `adminModeration.test.ts` + kick/ban regression tests           |
| `QA-1`   | Unit coverage (`>= 70%` overall, `>= 90%` roles/judging)                   | `T28` (+ cond. `T28b`) | `npm run test:coverage` + CI threshold gate                     |
| `QA-2`   | Integration tests vs real Mongo & sandbox in CI                            | Re-verify in `T33`     | CI `verify` + `sandbox` jobs                                    |
| `QA-3`   | E2E two-browser J1 passing on every merge                                  | Re-verify in `T33`     | CI `e2e` (`phase2-gate.spec.ts` + full suite)                   |
| `QA-4`   | PR CI blocking merge on failure                                            | Re-verify in `T33`     | GitHub Actions PR branch protection checks                      |
| `QA-5`   | CD auto-deploy + rollback on failed health check                           | `T30`                  | Rehearsed `rollback_handler()` + `infra/deploy.sh`              |
| `QA-6`   | Automated accessibility checks (`0` critical)                              | `T28`, `T31`, `T33`    | `@axe-core/playwright` (`perf-and-a11y`, `owner-metrics`)       |
| `PERF-1` | Load test (`25 rooms / 50 conns / 10 min`, `< 1%` err)                     | `T33`                  | `k6-phase3-load.src.mjs` + `phase3-baseline.md`                 |
| `PERF-2` | Soak test (`10 rooms / 2 hr`, `< 10%` mem growth)                          | `T33`                  | `k6-phase3-soak.src.mjs` + `phase3-baseline.md`                 |
| `OBS-1`  | Structured JSON logs (`requestId`, hashed `userId`, `roomId`, 0 code/chat) | `T29`                  | `logger.test.ts` + source audit                                 |
| `OBS-2`  | Error tracking (backend + frontend, release = `GIT_SHA`)                   | `T29`                  | `sentry.test.ts` + live Sentry test event                       |
| `OBS-3`  | External 5m uptime monitor + 2-fail email alert                            | `T30`                  | UptimeRobot config & alert verification                         |
| `OBS-4`  | `/healthz` reports `db`, `sandbox`, `queue` (+ dynamic version)            | `T28`                  | `health.test.ts` + live `/healthz` JSON                         |
| `OBS-5`  | Runtime metrics (rooms, conns, sync, run, verdicts)                        | `T29`                  | `runtimeMetrics.test.ts` + live snapshot                        |
| `MET-1`  | Owner-only `7d`/`30d` metrics page (§20.1 & §20.2)                         | `T31`                  | `adminMetrics.test.ts` + `owner-metrics.spec.ts`                |
| `DOC-1`  | README quickstart (`< 10 min` local run)                                   | `T32`                  | Timed fresh local run                                           |
| `DOC-2`  | Current architecture diagram (§10)                                         | `T32`                  | `docs/architecture.md` Mermaid diagram review                   |
| `DOC-3`  | `>= 6` Architecture Decision Records                                       | `T32`                  | `docs/adr/0001..0006*.md`                                       |
| `DOC-4`  | REST + WebSocket API reference                                             | `T32`                  | `docs/api-reference.md` cross-checked vs routes                 |
| `DOC-5`  | Operations runbook (deploy, rollback, restore, sandbox)                    | `T32`                  | `docs/runbook.md` backed by `T30` drills                        |
| `OPS-1`  | Daily off-VM backups + timed `< 1 hr` restore drill                        | `T30`                  | `backup-db.yml` + `restore-backup.sh` drill log                 |
| `OPS-2`  | Graceful SIGTERM flush + `<= 10 s` reconnect                               | `T30`                  | Restart reconnect drill timing log                              |
| `OPS-3`  | Reproducible builds (pinned lockfile & image SHAs)                         | Re-verify in `T33`     | `npm ci` + `Dockerfile` + GHCR SHA tags                         |
| `OPS-4`  | Account & room deletion (`<= 30 days` incl. backups)                       | `T26` + `T30`          | `accountDeletion.test.ts` + 30-day backup lifecycle             |
| `OPS-5`  | Terms & privacy pages current (self-delete, retention, Sentry)             | `T32`                  | `privacy.tsx` + `terms.tsx` + `axe` check                       |
| **CO-1** | Dynamic `/healthz` `version` + `GIT_SHA`                                   | `T28`                  | `health.test.ts` + live `/healthz` (`0.2.0` → `0.3.0`)          |
| **CO-2** | Dev-only `SITE_ORIGIN` fallback on share link                              | `T28`                  | `scorecardSummary.test.ts` (prod ignores spoofed Origin)        |
| **CO-3** | `< 640px` live-practice Replay link                                        | `T28`                  | `session-replay.spec.ts` + `Q6(a)` `360×740` check              |

---

## 2. Free-Tier Cost & Quota Verification Checklist

_Do **not** assume limits from memory — verify each provider's live pricing/limits page right before provisioning the corresponding task:_

| Service                                          | Used In      | What to Verify Live Before Provisioning                                                                                             | Guardrail                                                                       |
| :----------------------------------------------- | :----------- | :---------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ |
| **Sentry**                                       | `T29`        | Current Developer free-tier monthly error/event quota, attachment/retention days, region ingest URL                                 | Cap sampling; send `5xx`/unhandled only; disable profiling                      |
| **GitHub Actions**                               | `T28`, `T30` | Public vs private repo minutes, `ubuntu-latest` cron reliability, artifact storage limits                                           | Keep backup cron fast & compressed; never store raw dumps in public artifacts   |
| **MongoDB Atlas**                                | `T30`, `T31` | Current tier (`M0` vs paid), storage limit (`512 MB` typical M0), built-in backup availability, Atlas Admin API IP allowlist access | Never leave `0.0.0.0/0` open permanently; least-privilege read-only backup user |
| **Backup Object Storage** (R2 / Azure Blob / S3) | `T30`        | Current free-tier GB/month, Class A/B ops, lifecycle auto-delete support (`30 days`)                                                | Private bucket only; encrypt archive **before** upload                          |
| **UptimeRobot** (or equivalent)                  | `T30`        | Current free-tier check interval (`5 min`), monitor count, email alert rules                                                        | Verify 2-consecutive-fail email fires to owner inbox                            |
| **Azure `Standard B2ats v2`**                    | `T33`        | Current free-account credit / Cost Analysis balance; `2 GiB`+ VM price **only if** `PERF-1` breaches `85%`                          | Default stays `\$0` extra; resize strictly on user sign-off                     |

---

## 3. Phase 3 Gate Checklist (`v0.3.0` Exit Criteria)

All items below must be **verified true with real evidence** before tagging `v0.3.0`:

- [ ] All `T28`–`T33` (and `T28b` if triggered) PRs merged to `main` with all 4 PR CI jobs + 5 `main` CI/CD jobs green (`0` annotations).
- [ ] `npm run test:coverage` passes CI thresholds (`>= 70%` overall, `>= 90%` roles & judging).
- [ ] `npm audit --omit=dev` shows `0` critical/high findings; Dependabot + weekly audit active.
- [ ] `pino` logs carry `requestId`, `userIdHash`, `roomId` with `0` code/chat/cookie/token leaks.
- [ ] Sentry test event received on backend + frontend tagged with exact `GIT_SHA`.
- [ ] UptimeRobot 5-min check + 2-fail email alert confirmed.
- [ ] Encrypted off-VM daily backup ran cleanly; timed `< 1 hr` scratch restore verified & cleaned up.
- [ ] `QA-5` rollback and `OPS-2` SIGTERM graceful restart (`<= 10 s` reconnect) rehearsed and logged.
- [ ] `/admin/metrics` live, owner-only (`401`/`403` otherwise), `noindex`/`no-referrer`/`DENY`, accurate `7d`/`30d` data.
- [ ] `README.md` (`< 10 min`), `docs/architecture.md`, `>= 6` ADRs, `docs/api-reference.md`, `docs/runbook.md`, `/privacy`, and `/terms` merged and accurate.
- [ ] `PERF-1` (`25×50×10m`) and `PERF-2` (`10×2×2h` soak, `< 10%` mem growth, `0` crashes) recorded in `docs/notes/phase3-baseline.md`.
- [ ] Mozilla HTTP Observatory v2 Grade **`A+`** (`110`, `12/12`), `0` CSP violations, `8/8` deployed sandbox checks, `0` leftover containers/rooms.
- [ ] `docs/notes/phase3-traceability.md`: **`0 PENDING`**, **`0 NOT PROVEN`** across all 34 rows.
- [ ] All 5 `package.json` files bumped to `"0.3.0"`; live `/healthz` returns `"version": "0.3.0"` + exact `gitSha`.
- [ ] Annotated tag `v0.3.0` pushed and GitHub Release published from finalized `docs/releases/v0.3.0.md`.

---

## 4. Open Decisions & User Action Items Before Each Task

| Before Task | Decision / Action Needed From Owner                                                                                                                                                                                                                                             | Default Recommended                                                                             |
| :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------- |
| **`T28`**   | Confirm Vitest coverage measurement-first approach (`T28b` split if `< 70%` / `< 90%`) and `< 640px` Replay link placed **adjacent** to `responsive-workspace-tabs` (`RoomPage.tsx:3707`, outside `role="tablist"`).                                                            | Yes — keeps `T28` PR focused, `axe` clean, and `Room Non-Editor JS <= 480 KiB`.                 |
| **`T29`**   | Create/supply Sentry org & DSN (`SENTRY_DSN` secret — never committed). Choose **Option B** (same-origin error relay) vs **Option A** (direct lazy `@sentry/browser` + Caddy `connect-src`).                                                                                    | **Option B** — preserves Observatory `A+`, `0` third-party JS in browser, minimal entry impact. |
| **`T30`**   | Confirm current MongoDB Atlas tier (`M0` vs paid), pick private backup object storage destination (e.g., R2 or Azure Blob), choose dynamic-IP handling for GitHub Actions `mongodump` (ephemeral Atlas API allowlist vs scheduled off-peak run), and confirm UptimeRobot inbox. | Ephemeral Atlas API IP allowlist (added at job start, removed `if: always()`).                  |
| **`T31`**   | Confirm which user account receives `role: "owner-admin"` via one-shot CLI script (no hardcoded email in git).                                                                                                                                                                  | Promote primary owner account once on Atlas.                                                    |
| **`T32`**   | Confirm contact email/link behavior on updated `/privacy` & `/terms` and whether to add ADR `0007`.                                                                                                                                                                             | Keep existing `/contact` route alongside self-service `DELETE /api/v1/me`.                      |
| **`T33`**   | Provide **`>= 3` dedicated test accounts** (for `10 + 10 + 5 = 25` rooms without raising prod rate limits) and confirm a **non-sleeping host** for the `2-hr` `PERF-2` soak. Decide on VM RAM resize **only if** `PERF-1` hits `85%`.                                           | Stay on free `B2ats v2` unless `PERF-1` proves RAM ceiling hit.                                 |

End of Phase 3 task guide.
