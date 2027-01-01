# PairPrep API Reference

Verified against `apps/server/src/index.ts`, `apps/server/src/routes/*.ts`, `apps/server/src/events/*.ts`, and `apps/server/src/sync/hocuspocus.ts`.
For runnable request snippets, see [docs/api-examples.http](api-examples.http).

---

## 1. Conventions

- **Base URL:** Same-origin `/api/v1` (dev Vite proxy forwards `/api`, `/healthz`, `/socket.io`, `/sync` to `http://localhost:3000`).
- **Authentication Cookies (`httpOnly`, `SameSite=Lax`, `Secure` in production):**
  - `pairprep.sid` — Signed-in Google/GitHub OAuth session (`7-day` rolling inactivity lifetime).
  - `pairprep.guest` — Single-room guest identity (`7-day` TTL; joining another room replaces the previous guest session).
- **CSRF Protection:** All state-changing requests (`POST`, `PATCH`, `PUT`, `DELETE`) under `/api/*` require header `X-Requested-With: pairprep` (otherwise `403 CSRF_REJECTED`).
- **Idempotency:** Retried room creation / run / submit / mutation endpoints accept `Idempotency-Key` (`24h` TTL lease in `idempotency_keys`).
- **JSON Body Caps (`inflate: false`):**
  - `POST /api/v1/telemetry/client-error`: **`8 KB`**
  - `PUT /api/v1/me/settings`: **`16 KB`**
  - Default `/api/*`: **`100 KB`**
  - `POST /api/v1/rooms/:slug/run`: **`192 KB`**
  - `POST /api/v1/rooms/:slug/run-samples` & `POST /api/v1/problems`: **`256 KB`**
- **Rate Limits:**
  - General API: `100 req/min/IP`
  - Room creation: `10 rooms/user/hr`
  - Code execution (`/run`, `/run-samples`, `/submit`): `15/min/room` (plus queue cap: `1` active, `5` waiting)
  - Chat receipts (`chat:read_batch`): `100 / 20s` token bucket
  - Account deletion (`DELETE /api/v1/me`): `5 / hr`
  - Owner-admin (`/api/v1/admin/*`): `30 req/min/user` (bounded `1,000`-entry map)
  - Option B telemetry relay: `10/min/IP`, `30/hr` global, `100/day` global
- **Standard Error Envelope:**
  ```json
  {
    "error": {
      "code": "ERROR_CODE",
      "message": "Human-readable explanation",
      "requestId": "uuid-matching-X-Request-Id"
    }
  }
  ```

---

## 2. REST Endpoints

### 2.1 System & Telemetry

| Method | Path                             | Auth / Guards                                       | Notes                                                                                                                                     |
| :----- | :------------------------------- | :-------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/healthz`                       | Public (no cookie created)                          | `{ status, uptimeSec, version, gitSha?, db, sandbox, queue }`; `503` if DB down or prod sandbox degraded/unavailable (`busy` stays `200`) |
| `GET`  | `/api/ping`                      | Public                                              | Stateless wiring check                                                                                                                    |
| `GET`  | `/`                              | Public (API container direct)                       | Smoke response (`Hello from PairPrep Backend!`)                                                                                           |
| `POST` | `/api/v1/telemetry/client-error` | Public, CSRF, prod `Origin`, `8 KB`, relay limiters | Same-origin Option B error relay → Sentry v7 Envelope; returns `204` (`Cache-Control: no-store`)                                          |

### 2.2 Auth (`/api/v1/auth`)

| Method | Path                              | Auth / Guards     | Notes                                       |
| :----- | :-------------------------------- | :---------------- | :------------------------------------------ |
| `GET`  | `/api/v1/auth/google`             | `authRateLimiter` | Starts Google OAuth 2.0 flow (`302`)        |
| `GET`  | `/api/v1/auth/github`             | `authRateLimiter` | Starts GitHub OAuth 2.0 flow (`302`)        |
| `GET`  | `/api/v1/auth/callback/:provider` | `authRateLimiter` | Completes OAuth login & sets `pairprep.sid` |
| `POST` | `/api/v1/auth/logout`             | CSRF              | Destroys session & clears cookie            |

### 2.3 Current User (`/api/v1/me`, `Cache-Control: no-store`)

| Method   | Path                                   | Auth / Guards                    | Notes                                                                                    |
| :------- | :------------------------------------- | :------------------------------- | :--------------------------------------------------------------------------------------- |
| `DELETE` | `/api/v1/me`                           | User (`403` guest), CSRF, `5/hr` | Body `{ confirm: "DELETE" }`; immediate DB cascade, `204`                                |
| `GET`    | `/api/v1/me`                           | `requireAuth`                    | Returns `UserPrivateDto` (`id`, `provider`, `displayName`, `email`, `role`, `createdAt`) |
| `PATCH`  | `/api/v1/me`                           | `requireAuth`, CSRF              | Updates `displayName` (`1–40` code points)                                               |
| `GET`    | `/api/v1/me/settings`                  | `requireAuth`                    | Personal editor/layout settings merged with defaults                                     |
| `PUT`    | `/api/v1/me/settings`                  | `requireAuth`, CSRF, `16 KB`     | Replaces personal editor/layout settings                                                 |
| `GET`    | `/api/v1/me/activity`                  | `requireAuth`                    | `?month=YYYY-MM&tz=<IANA>` streak & calendar data                                        |
| `GET`    | `/api/v1/me/saved-problems`            | `requireAuth`                    | Bookmarked problem IDs                                                                   |
| `POST`   | `/api/v1/me/saved-problems/:problemId` | `requireAuth`, CSRF              | Bookmarks readable problem (cap `250`)                                                   |
| `DELETE` | `/api/v1/me/saved-problems/:problemId` | `requireAuth`, CSRF              | Removes bookmark                                                                         |

### 2.4 Owner-Admin (`/api/v1/admin`, `requireOwnerAdmin`, `no-store`, `30 req/min/user`)

| Method  | Path                                 | Auth / Guards               | Notes                                                                                   |
| :------ | :----------------------------------- | :-------------------------- | :-------------------------------------------------------------------------------------- |
| `GET`   | `/api/v1/admin/metrics`              | `owner-admin` (`401`/`403`) | `?window=7d\|30d[&refresh=true\|false]`; zero PII; 30s Mongo-only cache + fresh `OBS-5` |
| `GET`   | `/api/v1/admin/users`                | `owner-admin` (`401`/`403`) | `?q=&disabled=&limit=1..50&cursor=<24hex>`; excludes `email`/`providerId`               |
| `PATCH` | `/api/v1/admin/users/:userId/status` | `owner-admin`, CSRF         | Body `{ disabled, reason? }`; blocks self-disable (`400`); triggers 3-layer revocation  |

### 2.5 Rooms, Members, Chat & Authorship (`/api/v1/rooms`)

| Method   | Path                              | Auth / Role                   | Notes                                                                     |
| :------- | :-------------------------------- | :---------------------------- | :------------------------------------------------------------------------ |
| `POST`   | `/api/v1/rooms`                   | Signed-in user, CSRF, `10/hr` | Create practice/interview room (`Idempotency-Key` supported)              |
| `GET`    | `/api/v1/rooms`                   | Signed-in user                | Paginated list of caller's rooms (`?limit=&cursor=`)                      |
| `GET`    | `/api/v1/rooms/:slug`             | Public preview / full member  | Returns `RoomPublicDto` (non-member) or `RoomDto` (member)                |
| `POST`   | `/api/v1/rooms/:slug/join`        | User or guest, CSRF           | Joins room (enforces capacity `6`, kick `15m`, ban, interview cap)        |
| `POST`   | `/api/v1/rooms/:slug/leave`       | Non-owner member, CSRF        | Voluntary leave (`400 CANNOT_LEAVE_AS_OWNER`)                             |
| `PATCH`  | `/api/v1/rooms/:slug/members/:id` | Owner, CSRF                   | Updates member role; broadcasts `room:role_changed`                       |
| `DELETE` | `/api/v1/rooms/:slug/members/:id` | Owner, CSRF                   | `?action=kick\|ban` (kick `15m` or permanent ban) + closes `/sync`        |
| `POST`   | `/api/v1/rooms/:slug/end`         | Owner / interviewer, CSRF     | Atomically ends session (`session:end`, `timer:sync`)                     |
| `PATCH`  | `/api/v1/rooms/:slug`             | Owner, CSRF                   | Rename room or transfer ownership (`practice` only, non-guest)            |
| `POST`   | `/api/v1/rooms/:slug/rotate-link` | Owner, CSRF                   | Rotates `slug` without disconnecting Yjs (`room:link_rotated`)            |
| `DELETE` | `/api/v1/rooms/:slug`             | Owner, CSRF                   | Cascading room delete (`room:deleted`)                                    |
| `GET`    | `/api/v1/rooms/:slug/problem`     | Room member                   | Attached problem (public/sample fields only; no hidden tests)             |
| `PATCH`  | `/api/v1/rooms/:slug/problem`     | Owner / interviewer, CSRF     | Attach/change/clear problem; seeds per-language starter buffers           |
| `GET`    | `/api/v1/rooms/:slug/messages`    | Room member                   | Paginated chat history & delivery/read receipts                           |
| `GET`    | `/api/v1/rooms/:slug/authorship`  | Member or `?share=`           | Author metadata + `clientMap` (`?share=` aliases `ObjectId` → `author-N`) |

### 2.6 Replay (`/api/v1/rooms`)

| Method | Path                                        | Auth / Role         | Notes                                                                                                                                |
| :----- | :------------------------------------------ | :------------------ | :----------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/rooms/:slug/replay`                | Member or `?share=` | Paginated `doc_updates` + `seq: 0`/compacted snapshot + `events` (`?share=` aliases `ObjectId` → `author-N`, `404` on invalid share) |
| `GET`  | `/api/v1/rooms/:slug/replay/snapshots/:seq` | Member or `?share=` | Fetches specific snapshot state (`404` on invalid `?share=`)                                                                         |

### 2.7 Interviews (`/api/v1/rooms`)

| Method  | Path                                     | Auth / Role       | Notes                                         |
| :------ | :--------------------------------------- | :---------------- | :-------------------------------------------- |
| `POST`  | `/api/v1/rooms/:slug/interview/ready`    | Candidate, CSRF   | Marks candidate ready in lobby                |
| `POST`  | `/api/v1/rooms/:slug/interview/start`    | Interviewer, CSRF | Transitions lobby → live; starts server timer |
| `POST`  | `/api/v1/rooms/:slug/interview/timer`    | Interviewer, CSRF | `pause`, `resume`, `extend`                   |
| `PATCH` | `/api/v1/rooms/:slug/interview/settings` | Interviewer, CSRF | Updates `autocompleteEnabled`, `timeLimitSec` |

### 2.8 Scorecards, Reflections & Share Links (`/api/v1`)

| Method   | Path                             | Auth / Role              | Notes                                                                  |
| :------- | :------------------------------- | :----------------------- | :--------------------------------------------------------------------- |
| `PUT`    | `/api/v1/rooms/:slug/scorecard`  | Interviewer, CSRF        | Autosaved rubric scores/comments (`expectedVersion` optimistic CAS)    |
| `PUT`    | `/api/v1/rooms/:slug/reflection` | Candidate, CSRF          | Private author-only reflection notes (interview rooms only)            |
| `POST`   | `/api/v1/rooms/:slug/share`      | Interviewer, CSRF        | Generates revocable SHA-256-hashed summary share URL                   |
| `DELETE` | `/api/v1/rooms/:slug/share`      | Interviewer, CSRF        | Revokes share link immediately                                         |
| `GET`    | `/api/v1/rooms/:slug/summary`    | Participant or `?share=` | Post-session summary (`share` view omits reflections & raw IDs)        |
| `GET`    | `/api/v1/share/:token`           | Public (valid token)     | Resolves active share token → `404 SHARE_NOT_FOUND` if invalid/revoked |

### 2.9 Problems (`/api/v1/problems`)

| Method   | Path                         | Auth / Role                    | Notes                                                           |
| :------- | :--------------------------- | :----------------------------- | :-------------------------------------------------------------- |
| `GET`    | `/api/v1/problems`           | Signed-in user                 | Filter/paginate public + own private problems (no hidden tests) |
| `GET`    | `/api/v1/problems/catalog`   | Signed-in user                 | Compact catalog metadata for Problem Hub tracks                 |
| `GET`    | `/api/v1/problems/facets`    | Signed-in user                 | Topic/difficulty filter counts                                  |
| `GET`    | `/api/v1/problems/random`    | Signed-in user                 | Picks random readable problem matching filters                  |
| `GET`    | `/api/v1/problems/:idOrSlug` | Signed-in user                 | Public/sample fields only (never returns hidden tests)          |
| `POST`   | `/api/v1/problems`           | Signed-in user, CSRF, `256 KB` | Creates private custom problem + tests (`PB-4`)                 |
| `DELETE` | `/api/v1/problems/:id`       | Creator, CSRF                  | Deletes caller's private custom problem                         |

### 2.10 Code Execution & Judging (`/api/v1`)

| Method | Path                                           | Auth / Role                     | Notes                                                        |
| :----- | :--------------------------------------------- | :------------------------------ | :----------------------------------------------------------- |
| `POST` | `/api/v1/rooms/:slug/run`                      | Owner / editor, CSRF, `192 KB`  | Enqueues stdio run (`15/min/room`, `Idempotency-Key`)        |
| `POST` | `/api/v1/rooms/:slug/run-samples`              | Owner / editor, CSRF, `256 KB`  | Runs visible sample test cases (`class Solution` or stdio)   |
| `GET`  | `/api/v1/rooms/:slug/run-samples/:sampleRunId` | Active member                   | Fetches sample-run status/results                            |
| `GET`  | `/api/v1/runs/:id`                             | Active member                   | Fetches run record (enforces kick/ban)                       |
| `GET`  | `/api/v1/rooms/:slug/runs/latest`              | Active member                   | Most recent run for room                                     |
| `POST` | `/api/v1/rooms/:slug/submit`                   | Active member / candidate, CSRF | Enqueues full hidden-test judging (`INT-5`)                  |
| `GET`  | `/api/v1/rooms/:slug/submissions`              | Active member                   | Lists submissions (candidate DTO strips hidden test details) |
| `GET`  | `/api/v1/submissions/:id`                      | Active member                   | Single submission (`INT-5` role-scoped projection)           |

---

## 3. Socket.IO Events (WebSocket-Only Transport)

Handshake authenticates `pairprep.sid` / `pairprep.guest` cookies, checks allowed `Origin`, and enforces `60/min/IP` handshake rate limiting. Every inbound event is validated via Zod `.strict()`, re-checks DB auth/membership, and returns an `{ ok, data | error }` acknowledgement.

### 3.1 Client → Server

| Event             | Purpose                                              | Auth / Limits                                |
| :---------------- | :--------------------------------------------------- | :------------------------------------------- |
| `room:join`       | Join room event channel & register live presence     | Active member; logs `join` event in `events` |
| `room:leave`      | Leave room channel & clean up follow edges/presence  | Active member                                |
| `chat:send`       | Persist & broadcast chat message (max `1,000` chars) | Active member, `chatRateLimiter`             |
| `chat:delivered`  | Mark message delivered for caller                    | Active member, `receiptRateLimiter`          |
| `chat:read`       | Mark single message read for caller                  | Active member, `receiptRateLimiter`          |
| `chat:read_batch` | Batch mark up to `50` message IDs read               | Active member, `100 / 20s` token bucket      |
| `follow:start`    | Ephemeral Follow Mode start notification (`FM-1..3`) | Active member, `followRateLimiter`           |
| `follow:stop`     | Ephemeral Follow Mode stop notification              | Active member, `followStopRateLimiter`       |

### 3.2 Server → Client

| Event                                                         | Delivery Scope                  | Notes                                                                   |
| :------------------------------------------------------------ | :------------------------------ | :---------------------------------------------------------------------- |
| `room:error`                                                  | Direct socket                   | Structured validation / auth / rate-limit error (when no ack)           |
| `presence:snapshot`                                           | Direct socket (on `room:join`)  | Currently connected room members                                        |
| `presence:status`                                             | Room (`room:<roomId>`)          | Live online/offline transitions                                         |
| `room:member_joined`                                          | Room _(outbox-backed)_          | Member joined notification                                              |
| `room:member_left`                                            | Room _(outbox-backed)_          | Leave / kick / ban notification                                         |
| `room:role_changed`                                           | Room _(outbox-backed / direct)_ | Live role update (mirrors `/sync` permission flip)                      |
| `room:status_changed`                                         | Room _(outbox-backed / direct)_ | Room status transition (`open` → `live` → `ended`)                      |
| `room:deleted`                                                | Room _(outbox-backed)_          | Room deleted; clients disconnect and redirect                           |
| `room:updated`                                                | Room                            | Title / metadata changed (`PATCH /rooms/:slug`)                         |
| `room:link_rotated`                                           | Room                            | Slug rotated; clients replace URL without WS disconnect                 |
| `room:ownership_transferred`                                  | Room                            | Practice room owner changed                                             |
| `room:problem_changed`                                        | Room                            | Attached problem changed/cleared                                        |
| `chat:message`                                                | Room _(outbox-backed or live)_  | Deduplicated persisted chat message with server timestamp               |
| `chat:delivered`                                              | Room                            | Delivery receipt update                                                 |
| `chat:read`                                                   | Room                            | Single read receipt update                                              |
| `chat:read_batch`                                             | Room                            | Batch read receipt update                                               |
| `follow:updated`                                              | Target member sockets           | Ephemeral follower indicator (`active: true\|false`)                    |
| `interview:state`                                             | Room                            | Lobby readiness & membership interview state sync                       |
| `interview:settings_changed`                                  | Room                            | `autocompleteEnabled` / `timeLimitSec` update                           |
| `session:start`                                               | Room                            | Interview transitioned lobby → live                                     |
| `session:end`                                                 | Room                            | Interview ended (manual or timer expiry)                                |
| `timer:start` / `timer:pause` / `timer:extend` / `timer:sync` | Room                            | Server-authoritative timer events (`serverNow` + remaining)             |
| `run:queued` / `run:started` / `run:finished`                 | Room                            | Code execution lifecycle & ANSI-stripped output (max `64 KB`/stream)    |
| `submit:result`                                               | **Per-socket DB-verified**      | **Never** broadcast via `io.to(room)`; strips hidden I/O for candidates |
| `session:revoked`                                             | Direct socket                   | Emitted before forced disconnect on `SEC-7` account disable             |

---

## 4. Hocuspocus `/sync` WebSocket Contract

- **Document Name:** Strictly the 24-hex MongoDB **`roomId`** (room slugs are rejected).
- **Authentication (`onAuthenticate`):** Verifies `pairprep.sid` / `pairprep.guest` cookie, room existence, membership, kick/ban, and capacity (`6`). Sets `readOnly: true` for viewers, pre-start candidates, and ended rooms.
- **Anti-Forgery (`beforeHandleMessage`):** Two-phase Yjs binary frame inspector checks every incoming update item's `clientID` against the connection's authenticated identity strictly before `receiver.apply()`. Forged frames are dropped and the socket is closed with `4003`.
- **Close Codes (`apps/web/src/lib/syncErrors.ts`):**
  - `1001` — Server restarting / shutting down (**non-fatal**, auto-reconnects)
  - `1009` — Oversized WebSocket frame (**fatal**)
  - `4001` — Authentication failed (**fatal**)
  - `4003` — Access denied / kicked / banned / `account_disabled` / forged `clientId` (**fatal**; client calls `invokeWsDisconnect()` to stop reconnect loops)
  - `4004` — Room not found (**fatal**)
  - `4029` — Sync rate limit exceeded (**retryable** backoff)
