# PairPrep Phase 1 Smoke Baseline (`v0.1.0` — `59d5eb0`)

> **Scope Notice:** This document records the **Phase 1 smoke baseline** measured on the real deployed single-VM Azure stack (`Standard B2ats v2`, 2 vCPUs, 1 GiB RAM). It is **not** the Phase 3 full load or soak test (`25 rooms / 50 connections / 10 min` + `2-hour soak`), which remains scheduled for Phase 3 (`docs/PRD.md` §19).

## 1. Test Environment

| Property | Value |
| :--- | :--- |
| Deployed Commit | `59d5eb0bb7110aa2c81eeebcbdd05327240470c2` (`59d5eb0`) |
| Production URL | `https://pairprep-live.eastasia.cloudapp.azure.com` |
| Azure VM | `Standard B2ats v2` (2 vCPUs, `891 MiB` usable RAM / `913,320 kB`, `2.0 GiB` swap) |
| Region | Azure East Asia |
| Database | Remote MongoDB Atlas |
| Client Location | Pune, India (broadband) |
| Measured Date | `2026-12-22` |
| CI Deploy Run | [`51060893614`](https://github.com/Shubhx8/pairprep/actions/runs/51060893614) |

## 2. Security Headers & Secret Scan

- **Mozilla HTTP Observatory v2** (`POST https://observatory-api.mdn.mozilla.net/api/v2/scan?host=pairprep-live.eastasia.cloudapp.azure.com`):
  - Scan ID: `142085738` (`algorithm_version: 6`)
  - Grade: **`A+`**
  - Score: **`110`**
  - Tests Passed: **`12 / 12`** (`0` failed)
  - Details: https://developer.mozilla.org/en-US/observatory/analyze?host=pairprep-live.eastasia.cloudapp.azure.com
- **`securityheaders.com`:** returned `HTTP/1.1 403 Forbidden` to CLI `curl.exe` (Cloudflare bot protection); verified directly via `curl.exe -sI` + Mozilla HTTP Observatory v2.
- **Live HTTP Headers Verified on `/`, `/dashboard`, `/api/ping`, `/healthz`:**
  - Exactly **1** `Strict-Transport-Security: max-age=31536000; includeSubDomains` (zero duplicates on proxied API routes).
  - Enforced `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`.
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
  - `Referrer-Policy: strict-origin-when-cross-origin` on `/`, `/api/ping`, `/healthz`; `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex, nofollow` on `/dashboard`.
- **Live HTTPS Session Cookie (`pairprep.sid`):** verified `Path=/; HttpOnly; Secure; SameSite=Lax` on `/api/v1/auth/callback/google` (`302`) and `/api/v1/me` (`200`).
- **Live Chrome DevTools Strict-CSP Check:** `0` CSP violations across `/`, `/login`, `/this-route-does-not-exist`, `/dashboard`, and throwaway room `/r/2cW6dECRsFnN6gxMLOP_Dw` (Monaco, Solarized Light, Fira Code `.woff2`, lazy `monaco-vim`, Chat, and Python Run).
  - *Honest note:* `evaluate_script` was denied by a local MCP permission rule, so CSP verification relied on DevTools Console errors/issues (which natively log every CSP violation); theme/font/Vim were toggled via the Settings Drawer rather than the Command Palette.
- **CI Secret Scan (`gitleaks v8.21.2`):** SHA256 verified (`OK`), `175 commits scanned`, `no leaks found` (run [`51055403146`](https://github.com/Shubhx8/pairprep/actions/runs/51055403146)).

## 3. Deployed Sandbox Containment & Execution

- **CI Image Digest Provenance (`59d5eb0`, run [`51060893614`](https://github.com/Shubhx8/pairprep/actions/runs/51060893614)):**
  - `infra-runner-1`: `ghcr.io/shubhx8/pairprep-runner@sha256:3454857b76548987948f2de75bbaab57a3bd38feb436ed98042d4b89cd600032` (exact match)
  - `infra-api-1`: `ghcr.io/shubhx8/pairprep-server@sha256:64c7faafc3ad94d7e3e9f995f5d9a9c41f5a48434793dc81a265e240bc3c4ecb` (exact match)
- **`infra/sandbox/verify_deployed_sandbox.mjs` (`includeOom=false`, 8/8 PASS):**
  - `1. Network Blocked (ENETUNREACH)`: `Completed`, `428 ms`
  - `2. Host Files & Docker Socket Absent`: `Completed`, `546 ms`
  - `3. Read-Only Rootfs & /work`: `Completed`, `363 ms`
  - `4a. Cross-Run Isolation (write /tmp marker)`: `Completed`, `350 ms`
  - `4b. Cross-Run Isolation (verify /tmp marker absent)`: `Completed`, `389 ms`
  - `5. C++ Compile Error with Line Number`: `Compile Error`, `569 ms`
  - `6. Wall Time Limit (Infinite Loop)`: `Time Limit`, `5409 ms`
  - `7. Output Limit (1 MiB Cap)`: `Output Limit`, `396 ms`
- **Valid stdin Execution (all 3 languages):**
  - Python (`py_live_ok`): `Completed`, **`380 ms`**
  - C++20 (`cpp_live_ok`): `Completed`, **`1855 ms`**
  - JavaScript (`js_live_ok`): `Completed`, **`665 ms`**
- **Leftover Containers (`sudo docker ps -aq --filter label=pairprep=sandbox | wc -l`):** **`0`**

## 4. Live Broadband Latency (`test/e2e/ed3-ed4-latency.spec.ts`)

Measured across **200 samples** between two Chromium contexts from Pune, India to Azure East Asia:

| Metric | P50 | P95 | Min | Max | Mean |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `ED-4` Text Propagation Latency | **`182.94 ms`** | **`217.36 ms`** | `134.12 ms` | `833.13 ms` | `186.47 ms` |
| `ED-3` Remote Cursor Propagation Latency | **`15.96 ms`** | **`22.28 ms`** | `7.95 ms` | `224.88 ms` | `16.59 ms` |

## 5. Live k6 WebSocket Smoke (`10 rooms × 2 connections × 5 min`)

Executed with pinned Docker image `grafana/k6:0.55.0` and `scripts/load/k6-phase1-smoke.js` (`5 + 5` rooms split across two authenticated accounts to respect `roomCreationLimiter` `10/user/hr`):

```text
Target URL      : https://pairprep-live.eastasia.cloudapp.azure.com
Rooms / VUs     : 10 rooms x 2 connections (20 VUs)
Duration        : 300s (+ 5s warmup), interval=1000ms
Sent / Received : 5983 / 5980 (delivery=99.95%, min=95%)
Sync Latency    : p50=177.0ms  p95=266.0ms  p99=505.0ms  max=2682.0ms
WS Ping RTT     : p50=173.0ms  p95=272.0ms  max=562.0ms
Error / AuthFail: errRate=0.00%  authFailures=0
Status          : PASS
```

- **Leftover k6 rooms after `teardown()`:** `0` on Account A, `0` on Account B.
- **Post-k6 `/healthz`:** HTTP `200`, `{"status":"ok","uptimeSec":2590.31,"version":"0.1.0","db":"ok","sandbox":"ok","queue":{"active":0,"waiting":0}}`.

### Honest East Asia Latency Analysis

- Measured WebSocket ping RTT from Pune, India to Azure East Asia is **`173.0 ms` P50** (`272.0 ms` P95).
- Measured k6 Yjs sync latency is **`177.0 ms` P50** (`266.0 ms` P95, `505.0 ms` P99).
- Therefore, **server-side Yjs + Hocuspocus processing overhead is only `~4 ms` P50** on top of the `173 ms` geographic fiber RTT.
- On localhost/CI (`perf-and-a11y.spec.ts` run `51055403146`, 6 peers), `modelCommit P95 = 15.0 ms` and `rAF Paint P95 = 30.5 ms`.
- The `< 200 ms` `ED-4` broadband P95 target is slightly exceeded (`217.36 ms` browser / `266.0 ms` k6) strictly due to cross-continent India → East Asia RTT, not application/CRDT overhead.

## 6. Azure VM Telemetry (Idle / Mid-Load / Post-Teardown)

30-second RAM safety polling ran throughout the 5-minute k6 test (`> 85%` auto-abort cap). **Peak RAM usage was `61.5%`** (`352,028 kB` `MemAvailable` at `t=94s`).

| Snapshot | RAM (`available` / `total`) | `MemAvailable` | Swap Used | `infra-api-1` Mem / CPU | `infra-runner-1` Mem / CPU | `infra-caddy-1` Mem / CPU | Sandbox Count |
| :--- | :--- | ---: | ---: | :--- | :--- | :--- | ---: |
| **Idle** (pre-k6) | `376 MiB` / `891 MiB` | `385,208 kB` | `153 MiB` | `68.32 MiB` / `0.26%` | `26.89 MiB` / `0.00%` | `51.07 MiB` / `0.00%` | `0` |
| **Mid-Load** (`t=158s`, 20 VUs) | `369 MiB` / `891 MiB` | `377,932 kB` | `152 MiB` | **`86.11 MiB` / `3.82%`** | `33.62 MiB` / `0.09%` | `55.89 MiB` / `0.60%` | `0` |
| **Post-Teardown** | `358 MiB` / `891 MiB` | `367,292 kB` | `153 MiB` | `81.93 MiB` / `0.06%` | `33.96 MiB` / `0.00%` | `41.66 MiB` / `0.00%` | `0` |

**30-Second RAM Polling Series:**
- `t=30s`: `355,204 kB` (`61.1%` used)
- `t=62s`: `361,412 kB` (`60.4%` used)
- `t=94s`: `352,028 kB` (`61.5%` used — peak)
- `t=126s`: `361,724 kB` (`60.4%` used)
- `t=158s`: `380,648 kB` (`58.3%` used)
- `t=195s`: `373,880 kB` (`59.1%` used)
- `t=227s`: `352,332 kB` (`61.4%` used)
- `t=259s`: `367,912 kB` (`59.7%` used)
- `t=291s`: `354,396 kB` (`61.2%` used)

## 7. Known Issues & Decisions to Revisit (Phase 2 / Phase 3)

- **Azure Region (`East Asia` vs `Central India` / `South India`):** Moving to an Indian region would eliminate most of the `173 ms` RTT and bring `ED-4` P95 well below `100 ms`. Revisit when a free/B-series VM quota is available in Central or South India.
- **`securityheaders.com` CLI `403`:** Cloudflare blocks automated `curl.exe` requests; Mozilla HTTP Observatory v2 API (`A+`, `110`, `12/12`) is used as the reproducible automated external check.
- **Minor console preload warning:** Unused `/images/hero-terrain.webp` preload warning appears on non-landing routes (non-blocking UI polish backlog).
- **Phase 3 Work (explicitly out of scope for `v0.1.0`):** `25-room / 50-connection / 10-min` full load test, `2-hour` soak test (`PERF-1`), Sentry error tracking + alert email test, automated MongoDB Atlas backup restore drill (`OPS-1`), owner metrics page (`MET-1`), and operational runbook (`DOC-5`).
- **Minor UI Polish Backlog (non-blocking):** `TerminalConsole` expand/minimize button (`⤢`) toggles local `isExpanded` state while `RoomPage.tsx` passes `fillContainer={true}` inside `react-resizable-panels`; wire `isExpanded`/`onToggleExpand` to `consolePanelRef.current?.resize(...)` in the upcoming UI polish pass.

## 8. Final Live Gate Verification & Monitoring (`2026-12-22` — `cf6663d`)

- **PR #22 WAN Reconnect Fix (`cf6663d`, CI run [`51097342790`](https://github.com/Shubhx8/pairprep/actions/runs/51097342790)):**
  - Live `phase1-gate.spec.ts` on `41e39f6` exposed a real `@hocuspocus/provider@4.7.1` async close race where `wsProvider.connect()` no-oped if `online` fired before the TCP close handshake completed, leaving React stuck on `"Reconnecting..."`.
  - Fixed cleanly in `apps/web/src/hooks/useRoomSync.ts` (`pendingDisconnectClose` + `pendingReconnect` flags, spurious-`online` guard, flap/unmount safety) with 3 new deterministic Vitest tests (`116/116` files, `1139/1139` tests).
  - Post-deploy live **`test/e2e/phase1-gate.spec.ts` on `cf6663d`:** **`1 passed` (`17.7s`), `1 skipped` (`ROOM-4` remote quota guard), `0` leftover throwaway rooms.**
- **Manual Gate Checks (`PASS`):**
  - **`AUTH-2` (Live GitHub OAuth):** signed in via GitHub on `pairprep-live.eastasia.cloudapp.azure.com/login`, landed on `/dashboard`; earlier Stage 2 session cookies rotated via logout.
  - **10-Minute Live Two-Person Session (`2026-12-22`):** Host Windows Chrome (Wi-Fi) + Guest mobile/separate network; verified concurrent edits, live cursors/indicators, `Ctrl+J` chat, code execution (`367 ms`), brief network drop → automatic `Synced` recovery (PR #22), viewer demotion, end + reload persistence, and throwaway room cleanup. No blocking bugs (non-blocking `⤢` expand console wiring noted above).
  - **UptimeRobot Monitor:** HTTPS monitor on `https://pairprep-live.eastasia.cloudapp.azure.com/healthz` every `5 min`, status **`Up`** (`100%`, `0` incidents, `733 ms` from Europe).
  - **Azure Cost & Budget:** `Azure for Students` subscription, active **`student-credit-budget`** (`$100.00`, `10/1/2026 – 9/30/2028`), evaluated spend **`$7.64` (`7.64%`)**, Dec 2026 actual **`₹239.25`** (`Virtual Machines: ₹0.00`, `Storage: ₹0.00`, `Bandwidth: < ₹0.01`, `Virtual Network: ₹239.24`), forecast **`₹346.57`**, `No Alerts to display`. Tester feedback form ready.
