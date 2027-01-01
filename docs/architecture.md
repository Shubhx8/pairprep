# PairPrep Architecture & Trust Boundaries

This document reflects the deployed production topology (`infra/docker-compose.prod.yml`, `infra/Caddyfile`, and `apps/*`).

---

## 1. Deployed Production Topology

```mermaid
flowchart TB
  Browser["Browser (React SPA + Monaco + Yjs)"]

  subgraph VM["Azure Standard B2ats v2 VM (891 MiB usable RAM, 2 GiB swap)"]
    Caddy["Caddy Edge Proxy (caddy:alpine)<br/>:80/:443 TLS, static /srv/web, CSP/HSTS<br/>172.28.0.2 (proxy_net)"]
    API["infra-api-1 (apps/server)<br/>Express REST + Socket.IO + Hocuspocus /sync<br/>512 MiB limit, --max-old-space-size=384<br/>stop_grace_period: 15s, 172.28.0.3"]
    Runner["infra-runner-1 (apps/runner)<br/>read_only, cap_drop ALL, non-root node<br/>128 MiB limit, internal runner_net :4000"]
    Sandbox["Ephemeral Sandbox Container<br/>label=pairprep=sandbox, NetworkMode=none<br/>128 MiB run / 192 MiB C++ compile, UID 10001"]
    Sock["/var/run/docker.sock"]
  end

  Atlas[("MongoDB Atlas (TLS)<br/>18 Mongoose collections")]
  GHBackup["GitHub Actions backup-db.yml<br/>02:00 UTC, mongo:7.0.16 digest pin<br/>Atlas v2 temp IP (+15m TTL)"]
  R2[("Private Cloudflare R2 / S3<br/>AES-256-GCM .enc + .sha256<br/>30-day lifecycle expiry")]
  Sentry["Sentry Ingest API<br/>(v7 Envelope HTTP, zero-dep)"]
  Uptime["UptimeRobot<br/>5m poll /healthz, 2-fail email"]

  Browser -->|"HTTPS / WSS :443"| Caddy
  Caddy -->|"proxy_net :3000<br/>/api/* /healthz /socket.io/* /sync*"| API
  API -->|"TLS"| Atlas
  API -->|"runner_net (internal) :4000"| Runner
  Runner --> Sock
  Sock -.->|"spawn & force-rm"| Sandbox
  API -->|"POST envelope (server + Option B relay)"| Sentry
  Uptime -->|"GET /healthz (200 / 503)"| Caddy
  GHBackup -->|"read-only dump"| Atlas
  GHBackup -->|"encrypted upload"| R2
```

---

## 2. Persisted MongoDB Collections (`apps/server/src/models/*.ts`)

All `18` collections managed by Mongoose:

| Collection              | Purpose                                                                                      |
| :---------------------- | :------------------------------------------------------------------------------------------- |
| `users`                 | OAuth accounts (`google`/`github`), `role` (`user` / `owner-admin`), `disabled`              |
| `guests`                | Single-room guest identities (auto-expire via TTL after `7 days`)                            |
| `rooms`                 | Practice/interview room metadata, settings, timer state, `startedAt`/`endedAt`               |
| `room_members`          | Per-room membership and role (`owner`, `interviewer`, `candidate`, `editor`, `viewer`)       |
| `room_kicks`            | Temporary `15-minute` room kick cooldowns                                                    |
| `room_bans`             | Permanent room bans (checked ahead of kicks)                                                 |
| `doc_updates`           | Sequence-ordered Yjs CRDT binary updates (`{ roomId, seq }` unique index)                    |
| `doc_snapshots`         | Periodic, `seq: 0` starter, and 30-day compacted Yjs snapshots                               |
| `client_map`            | Authenticated mapping of Yjs `clientID` → `actorId` (`__system__` for starter)               |
| `messages`              | Persistent room chat messages and delivery/read receipt states                               |
| `events`                | Typed room events (`join`, `chat`, `timer`, `problem`, `run`, `submit`, `language`)          |
| `problems`              | Public bank & private custom problem metadata (no hidden tests)                              |
| `problem_tests`         | **Server-only** test inputs/expected outputs (isolated from public APIs)                     |
| `submissions`           | Judge records (`status`, `verdictSummary`, `sampleDetails`, `select: false` `hiddenDetails`) |
| `scorecards`            | Interview rubric scores, comments, SHA-256 `shareTokenHash`                                  |
| `candidate_reflections` | Private author-only post-interview candidate notes                                           |
| `durable_operations`    | Transactional outbox for crash-safe room/member/status/chat fanout                           |
| `idempotency_keys`      | `24-hour` TTL leases protecting retried mutating REST requests                               |

_(Note: Express session documents are stored separately in the `sessions` collection by `connect-mongo` with `stringify: true` and `7-day` rolling expiry.)_

---

## 3. Core Data Flows

### 3.1 Collaborative Edit & Anti-Spoof Authorship (`ATTR-1`)

1. Browser edits per-language `Y.Text` (`code:<scope>:<lang>`, legacy `"code"` fallback) inside Monaco.
2. Client sends binary Yjs frame over WSS `/sync` to Hocuspocus (`infra-api-1`).
3. `beforeHandleMessage` decodes the frame strictly before `receiver.apply()`, rejecting forged `clientID` frames with close code `4003`.
4. Valid updates are registered in `client_map`, flushed to `doc_updates` via `persistence.ts` (serialized per room with gapless `seq`), and broadcast to peers.

### 3.2 Code Execution & Hidden-Test Judging (`INT-5`)

1. API verifies auth, CSRF, membership/kick/ban, rate limit, and acquires `roomMutationBarrier`.
2. Request enters `RunQueue` (`1` active, `5` waiting, `30s` queue timeout) guarded by `/proc/meminfo` `MemAvailable` admission check.
3. API reads hidden tests from `problem_tests` and sends code + inputs to `infra-runner-1` over internal `runner_net` (expected answers **never** enter the sandbox container).
4. `infra-runner-1` executes Python / JS / C++20 inside a fresh `128 MiB` (`192 MiB` C++ compile) no-network container, captures bounded output, and force-removes the container.
5. `submitNotifier.ts` emits per-socket DB-verified `submit:result` payloads (never `io.to(room)`), stripping hidden `input`/`expected`/`actual`/`stderr` for candidates.

### 3.3 Session Replay & Shareable Summary (`RP-1..6`, `SC-1..5`)

1. `GET /api/v1/rooms/:slug/replay` loads the preserved `seq: 0` starter snapshot (or latest compacted snapshot) + paginated `doc_updates`, letting the browser reconstruct every frame deterministically.
2. Share links store only SHA-256 `shareTokenHash` in `scorecards`. Requests authorized via `?share=` deterministically alias human MongoDB `ObjectId`s to `author-1`, `author-2`, ... across `summary`, `replay`, and `authorship` while preserving `__system__` (`Starter`).

### 3.4 Observability & Same-Origin Error Relay (`OBS-1..5`)

1. Server logs use Pino JSON with HMAC-hashed `userIdHash`, `.lean()`-safe opaque `roomId`, depth 1/2/3 `REDACT_PATHS`, and single `requestId` per line.
2. `apps/server/src/observability/sentry.ts` sends scrubbed v7 Envelope payloads over native `fetch` (respecting `X-Sentry-Rate-Limits` category-aware cooldown).
3. Browser errors POST to `POST /api/v1/telemetry/client-error` (`8kb`, CSRF, prod `Origin`, `10/min/IP`, `30/hr`, `100/day`, `10m` dedupe) — zero third-party JS SDKs or external `connect-src` domains required.

---

## 4. Trust Boundaries

| Boundary                    | Enforcement Mechanism                                                                                                                                                     |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Internet → Edge (`Caddy`)   | TLS `:443`, HSTS, strict CSP (`SAMEORIGIN` exception scoped to `/landing-page/*` only), `noindex`/`no-referrer` on `/r/*`, `/s/*`, `/dashboard*`, `/problems*`, `/admin*` |
| Browser → API               | `httpOnly` `SameSite=Lax` cookies, `X-Requested-With: pairprep` CSRF header, strict Zod schemas, explicit JSON body caps (`8kb`–`256kb`), multi-tier rate limits          |
| Candidate → Hidden Tests    | Separate `problem_tests` collection, `select: false` `hiddenDetails`, Zod DTO allowlists, per-socket DB-verified `submit:result` fanout                                   |
| API → Runner (`runner_net`) | Docker `internal: true` bridge (no host port exposure), shared `RUNNER_SECRET` auth header                                                                                |
| Runner → Sandbox            | Non-root `10001:10001`, `cap_drop: ALL`, `read_only`, `no-new-privileges`, `pids_limit: 64`, `NetworkMode: "none"`, `10/10` escape suite in CI                            |
| Backups → Storage           | Read-only Atlas backup user, ephemeral `+15m` Atlas IP allowlist, client-side AES-256-GCM encryption (`backup-crypto.mjs`) before upload to private R2/S3                 |
