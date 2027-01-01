# PairPrep

> Real-time collaborative coding and mock-interview platform powered by Yjs CRDT synchronization, Monaco Editor, an isolated Docker sandbox runner, hidden-test judging, session replay, and interview scorecards.

---

## Architecture & Monorepo Layout

PairPrep is an **npm workspaces** monorepo using **strict TypeScript**:

- **`apps/web`** — React + Vite SPA (`:5173` in dev), Tailwind CSS, Monaco Editor, and Yjs awareness.
- **`apps/server`** — Express REST API (`:3000` in dev), Hocuspocus `/sync` WebSocket server, Socket.IO room events, persistence, and owner-admin metrics.
- **`apps/runner`** — Isolated Docker code-execution & judging service (`:4000`, internal `runner_net` only in production).
- **`packages/shared`** — Shared TypeScript contracts and Zod schemas (pure zero-Zod subpaths for browser chunks).
- **`infra`** — Production & local Docker Compose configs, Caddy reverse proxy (`infra/Caddyfile`), and sandbox escape suite.
- **`scripts`** — Problem bank seeder/validator, bundle & coverage gates, and encrypted backup/restore/ops helpers.

---

## Tech Stack

| Layer             | Technology                                                                          |
| :---------------- | :---------------------------------------------------------------------------------- |
| **Frontend**      | React, Vite, TypeScript, Tailwind CSS, Monaco Editor, `@fontsource` self-hosted     |
| **Real-Time**     | Yjs CRDT, Hocuspocus WebSocket (`/sync`), Socket.IO                                 |
| **Backend API**   | Node.js `>= 22.22.2`, Express, TypeScript, Pino structured JSON logs                |
| **Validation**    | Zod (strict DTOs; server-only subpath splits keep browser bundles small)            |
| **Database**      | MongoDB (`7.0` local via Docker, MongoDB Atlas in production) with Mongoose         |
| **Code Sandbox**  | Separate `apps/runner` spawning disposable `128 MiB`, zero-network Docker sandboxes |
| **Proxy & TLS**   | Caddy (`caddy:alpine`, automatic HTTPS, Observatory `A+` security headers)          |
| **Observability** | Zero-dep Sentry v7 Envelope sender + same-origin browser error relay, UptimeRobot   |

---

## Quickstart (`< 10 min` Local Run)

### Prerequisites

- **Node.js `>= 22.22.2`** (`package.json` `engines.node`)
- **npm `>= 10`**
- **Docker** (for local MongoDB; optional if connecting to your own local MongoDB or running `apps/runner`)

### 1. Clone, Install & Configure Env

```bash
git clone https://github.com/Shubhx8/pairprep.git
cd pairprep

npm install
cp .env.example .env
```

In `.env`, set a 32+ character `SESSION_SECRET` (for example, `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). `.env.example` already configures:

- `PORT=3000` (matches Vite's `/api`, `/healthz`, `/socket.io`, and `/sync` proxy in `apps/web/vite.config.ts`)
- `MONGODB_URI=mongodb://127.0.0.1:27017/pairprep_test`
- `RUNNER_ENABLED=false` (fast 2-terminal startup without building sandbox images; editing, rooms, chat, replay, and scorecards all work normally)

> **OAuth in local dev:** Google/GitHub login requires `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` in `.env`. Without OAuth keys, the app still boots cleanly — guests can join existing rooms via invite link, and contributors can run the full E2E suite (which seeds local sessions inside the isolated `pairprep_e2e` database via `test/e2e/support/sessionHarness.ts`).

### 2. Start Local MongoDB & Seed the Problem Bank

```bash
# Starts mongo:7.0 on 127.0.0.1:27017 (tmpfs, pairprep_test)
npm run db:test:up

# Build @pairprep/shared once before launching dev servers
npm run build:shared

# Seed the curated problem bank (idempotent)
MONGODB_URI=mongodb://127.0.0.1:27017/pairprep_test npm run problems:seed
```

### 3. Start Backend & Frontend (Two Terminals)

```bash
# Terminal 1 — Express API + Socket.IO + Hocuspocus on http://localhost:3000
# (Note: `npm run dev` runs `dev:server` only)
npm run dev:server

# Terminal 2 — Vite SPA on http://localhost:5173 (proxies API & WS to :3000)
npm run dev:web
```

Verify the backend health endpoint:

```bash
curl http://localhost:3000/healthz
```

When finished, stop local MongoDB with `npm run db:test:down`.

---

## Common Scripts & Verification

```bash
npm run format:check          # Prettier check
npm run lint                  # ESLint
npm run typecheck             # Builds shared + typechecks all workspaces
npm run test                  # Vitest unit/integration suites
npm run test:coverage         # Vitest v8 coverage (coverage/unit)
npm run test:coverage:check   # Enforce QA-1 coverage buckets
npm run build                 # Production build for all workspaces
npm run perf:budget           # Bundle size caps & lazy-chunk isolation check
npm run test:problem-bank     # Validate problem bank schema & reference integrity
npm run test:sandbox          # 10-attack Docker sandbox escape suite
npm run test:e2e              # Playwright E2E suite (uses isolated pairprep_e2e DB)
```

---

## Documentation

- [Architecture & Trust Boundaries](docs/architecture.md)
- [Architecture Decision Records (ADRs)](docs/adr/README.md)
- [REST, Socket.IO & `/sync` API Reference](docs/api-reference.md)
- [Operations Runbook](docs/runbook.md)
- [HTTP Examples](docs/api-examples.http)

---

## Security & Isolation

- **Zero-Network Sandboxes:** Untrusted code runs inside ephemeral, non-root (`10001:10001`) Docker containers with all Linux capabilities dropped, read-only rootfs, `128 MiB` RAM (`192 MiB` C++ compile), CPU quota, and `NetworkMode: "none"`.
- **Hidden-Test Confidentiality:** Hidden test cases live in a separate `problem_tests` collection and are evaluated exclusively server-side; candidate browsers receive counts and verdicts only.
- **Tamper-Proof Authorship & Moderation:** Hocuspocus `beforeHandleMessage` rejects forged Yjs `clientId` frames before applying updates. Disabling an account (`SEC-7`) immediately purges Mongo sessions and closes Socket.IO & Yjs WebSockets.

---

## License

MIT
