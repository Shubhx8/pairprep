# PairPrep Phase 3 Requirements Traceability Matrix (`v0.3.0` — Skeleton)

> **Base Commit:** `main` `502f371a4df917aeb3c1d1c3b50831531dce3404` (`v0.2.0`).
> **Honesty Rule:** Zero fabricated numbers and zero premature `PASS` entries. Every Phase 3 row starts as `PENDING`, `VERIFY`, or `SHIPPED — NEEDS RE-VERIFY IN Txx` citing real `v0.2.0` evidence. Rows flip to `PASS` only after real CI or live Azure evidence is verified and recorded.
> **Scope Cross-Check:** Matches `docs/PHASE3-TASKS.md` §1 **1:1** (`34` rows: all **31 PRD §8 IDs** + **3 `v0.2.0` carryovers**).

## Status Summary

| Category                                            |  Total | `SHIPPED — NEEDS RE-VERIFY` | `VERIFY` | `PENDING` | `PASS` |
| :-------------------------------------------------- | -----: | --------------------------: | -------: | --------: | -----: |
| Security & Abuse Control (`SEC-1..7`)               |      7 |                           5 |        1 |         1 |      0 |
| Quality & Delivery (`QA-1..6`)                      |      6 |                           4 |        1 |         1 |      0 |
| Performance (`PERF-1..2`)                           |      2 |                           0 |        0 |         2 |      0 |
| Observability & Metrics (`OBS-1..5`, `MET-1`)       |      6 |                           0 |        2 |         4 |      0 |
| Documentation & Operations (`DOC-1..5`, `OPS-1..5`) |     10 |                           2 |        1 |         7 |      0 |
| `v0.2.0` Carryovers (`CO-1..3`)                     |      3 |                           0 |        0 |         3 |      0 |
| **Total Tracked Phase 3 Rows**                      | **34** |                      **11** |    **5** |    **18** |  **0** |

---

## Security & Abuse Control (`SEC-1..7`)

| ID      | Pri | Requirement                                        | Owning Task         | Existing `v0.2.0` Evidence / Known Gap                                                                                                                                                                         | Status                             |
| :------ | :-: | :------------------------------------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| `SEC-1` | P0  | Rate limiting (API, runs, rooms, chat, receipts)   | `T33`               | Active in `rateLimiter.ts`, `roomRateLimiter.ts:10` (`10/hr`), `runRateLimiter.ts:84` (`15/min/room`). Re-verify limits end-to-end in `T33`.                                                                   | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `SEC-2` | P0  | Input validation (Zod, unknown fields & size caps) | `T33`               | Explicit JSON limits (`100kb`/`192kb`/`256kb`) in `apps/server/src/index.ts:120-125`; strict Zod schemas. Re-verify incl. new `T29`/`T30`/`T31` routes.                                                        | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `SEC-3` | P0  | Web security basics (`A+`, CSP, CSRF, CORS, HSTS)  | `T29`, `T31`, `T33` | Live `v0.2.0` Mozilla HTTP Observatory v2 Scan `143474154`: Grade `A+` (`110`, `12/12`), `0` CSP violations. Re-scan after `T29` & `T31` (`infra/Caddyfile`).                                                  | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `SEC-4` | P0  | Sandbox hardening & 10-attack escape suite         | `T33`               | CI `sandbox` job + live `verify_deployed_sandbox.mjs` (`8/8 PASS` on `a25b22a`, `0` leftover containers). Re-verify for `v0.3.0`.                                                                              | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `SEC-5` | P0  | Secrets handling & CI secret scan                  | `T33`               | `gitleaks v8.21.2` SHA256-pinned in `.github/workflows/ci.yml:178-192` (`0` leaks on `v0.2.0`). Re-verify on `v0.3.0` gate.                                                                                    | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `SEC-6` | P1  | Weekly dependency updates & vulnerability audit    | `T28`               | No `.github/dependabot.yml` or scheduled `npm audit` workflow exists on `502f371`.                                                                                                                             | `PENDING`                          |
| `SEC-7` | P1  | Moderation (kick 15m, ban, owner disable account)  | `T30`, `T31`        | Room kick/ban implemented (`rooms.ts:934-1014`, `roomKickRepo.ts:5`); `users.ts:34,37` has `owner-admin`/`disabled` (`requireAuth.ts:41`, `identity.ts:139`), **but** owner disable API/UI does not exist yet. | `VERIFY`                           |

## Quality & Delivery (`QA-1..6`)

| ID     | Pri | Requirement                                                | Owning Task          | Existing `v0.2.0` Evidence / Known Gap                                                                                                                                         | Status                             |
| :----- | :-: | :--------------------------------------------------------- | :------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
| `QA-1` | P0  | Unit coverage (`>= 70%` overall, `>= 90%` roles & judging) | `T28` (`T28b` cond.) | `vitest.config.ts` & `vitest.sandbox.config.ts` have no `coverage` block or `@vitest/coverage-v8` installed yet; measure first in `T28` (incl. `apps/runner/src/executor.ts`). | `PENDING`                          |
| `QA-2` | P0  | Integration tests vs real DB & sandbox in CI               | `T33`                | CI `verify` (Mongo `7.0`) + `sandbox` (`runner.integration`, `validate-problem-bank.mjs`) active on `502f371`. Re-verify on `v0.3.0`.                                          | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `QA-3` | P0  | Two-browser J1 E2E passing on every merge                  | `T33`                | `test/e2e/phase2-gate.spec.ts` + full Playwright suite active on `502f371` (`5/5` CI/CD green). Re-verify on `v0.3.0`.                                                         | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `QA-4` | P0  | CI pipeline blocking merge on failure                      | `T33`                | 4 PR CI jobs (`verify`, `e2e`, `sandbox`, `secret-scan`) active on `502f371`. Re-verify branch protections include any new `T28` checks.                                       | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `QA-5` | P1  | CD auto-deploy with rollback on failed health check        | `T30`                | `rollback_handler()` exists in `.github/workflows/ci.yml:301-372` (+ `infra/deploy.sh`). Needs formal rehearsal & timing log in `T30`.                                         | `VERIFY`                           |
| `QA-6` | P1  | Automated accessibility checks (`0` critical violations)   | `T28`, `T31`, `T33`  | `@axe-core/playwright` active in `perf-and-a11y.spec.ts`. Re-verify after `T28` mobile link, `T31` `/admin/metrics`, and `T32` legal pages.                                    | `SHIPPED — NEEDS RE-VERIFY IN T33` |

## Performance (`PERF-1..2`)

| ID       | Pri | Requirement                                                        | Owning Task | Existing `v0.2.0` Evidence / Known Gap                                                                                                           | Status    |
| :------- | :-: | :----------------------------------------------------------------- | :---------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :-------- |
| `PERF-1` | P0  | Load test (`25 rooms / 50 conns / 10 min`, `< 1%` err, p95 target) | `T33`       | Only `10×2×5m` smoke baseline exists (`docs/notes/phase2-baseline.md`, `63%` peak RAM). Full `25×50×10m` run pending in `T33` (`>= 3` accounts). | `PENDING` |
| `PERF-2` | P1  | Soak test (`10 rooms / 2 hr`, `< 10%` mem growth, `0` crashes)     | `T33`       | Not yet executed. Must run from stable non-sleeping host in `T33`.                                                                               | `PENDING` |

## Observability & Metrics (`OBS-1..5`, `MET-1`)

| ID      | Pri | Requirement                                                                | Owning Task | Existing `v0.2.0` Evidence / Known Gap                                                                                                                                 | Status    |
| :------ | :-: | :------------------------------------------------------------------------- | :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------- |
| `OBS-1` | P0  | Structured JSON logs (`requestId`, hashed `userId`, `roomId`, 0 code/chat) | `T29`       | `pino` `10.4.0` active (`logger.ts:1-141`), **but** missing `userIdHash`, `roomId`, and explicit `chat`/`message`/`shareToken`/`reflection`/`email` redaction entries. | `PENDING` |
| `OBS-2` | P0  | Error tracking (backend + frontend, release = `GIT_SHA`)                   | `T29`       | No Sentry SDK in `apps/server` or `apps/web` on `502f371`.                                                                                                             | `PENDING` |
| `OBS-3` | P0  | External 5m uptime monitor + email after 2 fails                           | `T30`       | UptimeRobot created in Phase 1; verify `/healthz` returns HTTP `503` when `db`/`sandbox` degraded plus 5m interval, 2-fail rule, and email delivery in `T30`.          | `VERIFY`  |
| `OBS-4` | P0  | `/healthz` reports `db`, `sandbox`, `queue` (+ dynamic version)            | `T28`       | Reports `db`, `sandbox`, `queue` (`index.ts:130-143`), **but** returns hardcoded `"0.1.0"` fallback when `GIT_SHA` is unset. Fix & re-verify in `T28`.                 | `VERIFY`  |
| `OBS-5` | P1  | Runtime metrics (rooms, conns, sync, run duration, verdicts)               | `T29`       | No bounded in-process collector/snapshot endpoint exists yet (`defaultRunQueue.getStats()` only).                                                                      | `PENDING` |
| `MET-1` | P0  | Owner-only `7d`/`30d` metrics page (§20.1 & §20.2)                         | `T31`       | Not yet built (`PRD.md:559` lists Phase 2 vs §8.4 Phase 3; deferred cleanly to `T31`). Reuses `users.ts` `role: "owner-admin"`.                                        | `PENDING` |

## Documentation & Operations (`DOC-1..5`, `OPS-1..5`)

| ID      | Pri | Requirement                                                      | Owning Task | Existing `v0.2.0` Evidence / Known Gap                                                                                                                                                            | Status                             |
| :------ | :-: | :--------------------------------------------------------------- | :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------- |
| `DOC-1` | P0  | README local run verified `< 10 min`                             | `T32`       | `README.md` is stale (`Node >= 20`, runner in `apps/server`, port `:3000` only). Rewrite & time fresh run in `T32`.                                                                               | `PENDING`                          |
| `DOC-2` | P0  | Current architecture diagram matching §10                        | `T32`       | No dedicated diagram file exists in `docs/` yet. Add `docs/architecture.md` in `T32`.                                                                                                             | `PENDING`                          |
| `DOC-3` | P0  | `>= 6` Architecture Decision Records                             | `T32`       | No `docs/adr/` directory exists on `502f371`. Author `0001`–`0006+` in `T32`.                                                                                                                     | `PENDING`                          |
| `DOC-4` | P1  | REST + WebSocket API reference                                   | `T32`       | Only `docs/api-examples.http` exists. Write `docs/api-reference.md` in `T32`.                                                                                                                     | `PENDING`                          |
| `DOC-5` | P1  | Operations runbook (deploy, rollback, restore, sandbox incident) | `T32`       | No runbook exists on `502f371`. Author `docs/runbook.md` using verified `T30` timings.                                                                                                            | `PENDING`                          |
| `OPS-1` | P0  | Daily off-VM backups + timed `< 1 hr` restore drill              | `T30`       | No backup script/workflow exists in `infra/` or `.github/workflows/`. Build & rehearse in `T30`.                                                                                                  | `PENDING`                          |
| `OPS-2` | P0  | Graceful SIGTERM flush + `<= 10 s` client reconnect              | `T30`       | `setupGracefulShutdown` implemented (`apps/server/src/index.ts:207-293`). Formal restart-during-typing drill pending in `T30`.                                                                    | `VERIFY`                           |
| `OPS-3` | P1  | Reproducible builds (pinned lockfile & image SHAs)               | `T33`       | `npm ci`, exact dependency pins, SHA-tagged GHCR images in `ci.yml`. Re-verify on `v0.3.0`.                                                                                                       | `SHIPPED — NEEDS RE-VERIFY IN T33` |
| `OPS-4` | P1  | Data deletion (`DELETE /api/v1/me` + `<= 30 day` backup expiry)  | `T30`       | Immediate DB cascade shipped in `T26` (`40abe8d`, `accountDeletion.test.ts`). Align 30-day off-VM backup retention in `T30`.                                                                      | `SHIPPED — NEEDS RE-VERIFY IN T30` |
| `OPS-5` | P1  | Terms & privacy pages current                                    | `T32`       | `/privacy` & `/terms` exist, **but** still say _"no self-service deletion"_ (`privacy.tsx:78`, `terms.tsx:71`) and omit Replay, Scorecards, Share Links, Reflections, 30-day backups, and Sentry. | `PENDING`                          |

## `v0.2.0` Carryovers (`CO-1..3`)

| ID     | Pri | Carryover Item                                   | Owning Task | Current Code Location (`502f371`)                                                                                                                    | Status    |
| :----- | :-: | :----------------------------------------------- | :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- | :-------- |
| `CO-1` | P1  | Dynamic `/healthz` `version` + `GIT_SHA`         | `T28`       | `apps/server/src/index.ts:136`, `health.test.ts:19`, `apps/server/Dockerfile`, `.github/workflows/ci.yml`                                            | `PENDING` |
| `CO-2` | P2  | Dev-only `SITE_ORIGIN` fallback on `POST /share` | `T28`       | `apps/server/src/routes/scorecards.ts:231`, `apps/server/src/config.ts:54`                                                                           | `PENDING` |
| `CO-3` | P2  | `< 640px` live-practice Replay link              | `T28`       | `apps/web/src/pages/RoomPage.tsx:2974` (`hidden sm:inline-flex`), render adjacent to `responsive-workspace-tabs` (`:3707`, outside `role="tablist"`) | `PENDING` |
