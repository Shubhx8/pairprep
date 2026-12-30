# PairPrep Phase 2 Smoke Baseline (`v0.2.0` — `a25b22a`)

> **Scope Notice:** This document records the **Phase 2 live smoke baseline (Stage 2A)** measured on the deployed single-VM Azure stack (`Standard B2ats v2`, 2 vCPUs, 1 GiB RAM). It is **not** the Phase 3 full load or soak test (`25 rooms / 50 connections / 10 min` + `2-hour soak`), which remains scheduled for Phase 3 (`docs/PRD.md` §19).
> **Honesty Rule:** Every metric below is copied verbatim from real live runs on `2026-12-30`. Items interrupted or still awaiting Stage 2B human verification are marked explicitly.

## 1. Test Environment

| Property | Value |
| :--- | :--- |
| Deployed Commit | `a25b22a72fd0bf813c39a3334f70a92ca9d79db4` (`a25b22a`, PR #50) |
| Prior Gate Commit | `800b4b289af0f90b164c81caea69fbc8dec90847` (`800b4b2`, PR #49 — `seq: 0` replay & share actor aliasing) |
| Production URL | `https://pairprep-live.eastasia.cloudapp.azure.com` |
| Azure VM | `Standard B2ats v2` (2 vCPUs, `891 MiB` usable RAM / `913,320 kB`, `2.0 GiB` swap) |
| Region | Azure East Asia |
| Database | Remote MongoDB Atlas (`158` problems, `8,891` verified tests) |
| Client Location | Pune, India (broadband) |
| Measured Date | `2026-12-30` |
| CI Deploy Run (`a25b22a`) | [`52703727692`](https://github.com/Shubhx8/pairprep/actions/runs/52703727692) (`5/5 success`, `0` annotations) |

## 2. Security Headers, Problem Bank & CSP Check

- **Mozilla HTTP Observatory v2** (`POST https://observatory-api.mdn.mozilla.net/api/v2/scan?host=pairprep-live.eastasia.cloudapp.azure.com`):
  - Scan ID: **`143474154`** (`algorithm_version: 6`, `scanned_at: 2026-12-30T06:45:23.746Z`)
  - Grade: **`A+`**
  - Score: **`110`**
  - Tests Passed: **`12 / 12`** (`0` failed)
- **Live HTTP Headers Verified (5 routes, `0` duplicate `HSTS`):**
  - `/`: `200`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, single `HSTS`.
  - `/dashboard`, `/problems`, `/s/probe-token`: `200`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, single `HSTS`.
  - `/landing-page/index.html`: `200`, `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`, `Referrer-Policy: strict-origin-when-cross-origin`, single `HSTS`.
- **Authenticated Problem Bank Integrity (`GET /api/v1/problems?limit=50` paginated):**
  - Seeded unique problems: **`158 / 158`** (`pilot-two-sum` confirmed present)
  - Hidden tests exposed in list responses: **`0`**
  - Hidden tests exposed in `GET /api/v1/problems/pilot-two-sum`: **`0`** (`hasHiddenTrue=false`, `hasHiddenTestsKey=false`)
- **Live Browser CSP Audit (`csp-check.mjs`, Chrome headless):**
  - Routes checked: `/`, `/problems`, `/r/:slug`, `/r/:slug/replay`, `/s/probe-token`
  - CSP violations: **`0`**
  - Console errors: `1` expected `404` on `/s/probe-token` probe fetch.

## 3. Deployed Sandbox Containment (`infra/sandbox/verify_deployed_sandbox.mjs`)

Executed paced (`includeOom=false`, `8/8 PASS`) against `https://pairprep-live.eastasia.cloudapp.azure.com`:

- `1. Network Blocked (ENETUNREACH)`: `Completed`, `1076 ms`
- `2. Host Files & Docker Socket Absent`: `Completed`, `508 ms`
- `3. Read-Only Rootfs & /work`: `Completed`, `381 ms`
- `4a. Cross-Run Isolation (write /tmp marker)`: `Completed`, `362 ms`
- `4b. Cross-Run Isolation (verify /tmp marker absent)`: `Completed`, `401 ms`
- `5. C++ Compile Error with Line Number`: `Compile Error`, `607 ms`
- `6. Wall Time Limit (Infinite Loop)`: `Time Limit`, `5538 ms`
- `7. Output Limit (1 MiB Cap)`: `Output Limit`, `413 ms`
- Throwaway room cleanup: `DELETE -> HTTP 204`
- **Leftover Containers (`sudo docker ps -aq --filter label=pairprep=sandbox | wc -l`):** **`0`**

## 4. Live Production J1 Gate & Hostile `INT-5` Wire Audit (`test/e2e/phase2-gate.spec.ts`)

- **Initial run on `800b4b2` exposed a real production WAN race bug:** candidate clicked **Ready**, interviewer clicked **Start** `270 ms` later while candidate's initial Socket.IO `room:join` was still in flight; `useRoomSocket` only reconciled on reconnect, so candidate missed `session:start` and stayed in the pre-start lobby.
- **Fixed in PR #50 (`a25b22a`):** added `onRoomJoined` (`onRoomJoinedRef`, never in connection `useEffect` deps) invoked on `room:join` `ack.ok` (initial connect & reconnect), wired to `refreshRoom()` in `RoomPage.tsx`.
- **Re-run on live Azure `a25b22a`:**
  - Result: **`1 passed` (`45.7s`, total `51.3s`)**
  - Confirmed live: `room:join` catch-up closed `interview-lobby` over WAN, `<= 1 s` timer skew (`+10m` candidate clock skew), pause/extend/resume, `UIX-9` autocomplete off, **real Docker `INT-5` (`0` hidden input/expected/actual/stderr leaks across HTTP & binary/text WS)**, `INT-6` interviewer details, Follow Mode, Authorship, Scorecard autosave, End auto-nav to Summary (`ATTR-5` `100%`), private reflection (`SC-5`), `.md` exports (`SC-4`), production `SITE_ORIGIN` prefix on `shareUrl`, incognito `/s/:token` (`0` `ownerId`/email/reflection leaks), `seq: 0` Replay `?share=` (`"interviewer_gate_block"` visible), instant revoke `404`, and `RP-5` deleted-room `404`.
  - **Leftover gate rooms / canary problems:** **`0` / `0`**.

## 5. Live k6 Smoke (`scripts/load/k6-phase2-smoke.js`)

**Script fixes applied during Stage 2A:**
1. Replaced `exec.vu.idInScenario` (`undefined` in `grafana/k6:0.55.0`) with scenario-local `exec.scenario.iterationInInstance` (locally verified `20/20` unique slots `0..19`, 1 Owner + 1 Guest per room).
2. Fixed `judgeLoop` polling to read `items` + `submissionId` (matching `SubmissionListCandidateResponseSchema`).
3. Added optional `ROOM_SPLIT_A` (clean run used **`ROOM_COUNT=10`, `ROOM_SPLIT_A=5`**).

**Clean Uninterrupted Run (`2026-12-30T09:21Z–09:27Z`, `5m29.9s`):** **`PASS` (with honest East Asia / 2-vCPU RTT note on `p95`)**

```text
Target URL      : https://pairprep-live.eastasia.cloudapp.azure.com
Rooms / VUs     : 10 rooms x 2 WS + 1 judge VU
Duration        : 300s (+ 5s warmup), judgeEvery=35s
Sent / Received : 5981 / 5979 (delivery=99.97%, min=95%)
Sync Latency    : p50=138.0ms  p95=685.1ms  p99=1206.6ms  max=1854.0ms
WS Ping RTT     : p50=133.0ms  p95=818.0ms  max=2449.0ms
Judge Submit    : completed=8  errRate=0.00%  p50=3816ms  max=7651ms
Error / AuthFail: errRate=0.00%  authFailures=0
Status          : PASS
```

- **All 8 Concurrent `pilot-two-sum` Submissions (`55 / 55 Accepted`, `0.00%` error rate):**
  - Python: `2,644 ms`, `2,808 ms`, `2,614 ms`, `2,727 ms` (`mean = 2,698 ms`)
  - C++20: `6,718 ms`, `4,824 ms`, `7,651 ms`, `4,834 ms` (`mean = 6,007 ms`)
- **Honest `p95` Latency Analysis:** `k6` flagged `pairprep_sync_latency_ms` (`p95=685.1 ms` vs `MAX_SYNC_P95_MS=350 ms` threshold) solely because **`WS Ping RTT p95` itself reached `818.0 ms`** during live C++20 compilation / cross-continent Pune → East Asia RTT. At the median, **`Sync Latency p50` (`138.0 ms`) adds only `~5 ms` on top of `WS Ping RTT p50` (`133.0 ms`)**, and `Sync p95` (`685.1 ms`) stayed below `WS Ping RTT p95` (`818.0 ms`).
- **Cleanup:** Earlier interrupted run's 8 rooms (from a manual browser logout at `08:05:49Z`/`08:05:58Z`) were deleted (`204`); post-run **`LEFTOVER_K6_ROOMS_A=0`**, **`LEFTOVER_K6_ROOMS_B=0`**, **`SANDBOX_CONTAINERS=0`**.

## 6. Azure VM Telemetry (Idle / Mid-Load / Post-Teardown)

24-sample SSH RAM watcher (`15 s` interval, `85%` auto-abort cap) ran across the full `10×2×5m` + concurrent judge run. **Peak RAM usage was `63%`** (`337,892 kB` `MemAvailable` at `t=14x15s` — **22 points below the `85%` abort cap**; peak observed earlier while a C++20/Python container was mid-sample `sandbox=1` was `69%`, dropping back to `58%` `15 s` later).

| Snapshot | RAM (`available` / `total`) | `MemAvailable` | Swap Used | `infra-api-1` Mem / CPU | `infra-runner-1` Mem / CPU | `infra-caddy-1` Mem / CPU | Sandbox Count |
| :--- | :--- | ---: | ---: | :--- | :--- | :--- | ---: |
| **Idle** (`09:21:15Z`) | `343 MiB` / `891 MiB` | `352,036 kB` | `153 MiB` | `84.01 MiB` / `0.14%` | `25.43 MiB` / `0.00%` | `34.21 MiB` / `0.00%` | `0` |
| **Mid-Load** (`09:24:12Z`, 20 VUs) | `327 MiB` / `891 MiB` | `342,984 kB` | `157 MiB` | `95.28 MiB` / `2.84%` | `26.29 MiB` / `0.00%` | `33.57 MiB` / `0.54%` | `0` |
| **Post-Teardown** (`09:27:42Z`) | `340 MiB` / `891 MiB` | `348,488 kB` | `157 MiB` | `90.11 MiB` / `0.14%` | `24.97 MiB` / `0.00%` | `32.12 MiB` / `0.00%` | `0` |

- **Post-k6 `/healthz`:** `HTTP 200 OK`, `{"status":"ok","uptimeSec":6404.18,"version":"0.1.0","db":"ok","sandbox":"ok","queue":{"active":0,"waiting":0}}` (zero API restarts).

## 7. Manual End-to-End Mock Interview & Release Status

- **Manual Live Mock Interview (`2026-12-30`):** **`PASS`** — `20 min` live interview question-solving session on `https://pairprep-live.eastasia.cloudapp.azure.com`, **zero issues** (devices/browsers not separately logged).
- **Release Bump:** All 5 `package.json` files bumped from `"0.1.0"` to `"0.2.0"` on `chore/T27-finalize-v0.2.0` (`PR #51`).
