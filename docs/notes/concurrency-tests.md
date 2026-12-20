# T12 — Concurrency, Replay, Fuzz, Resilience & Folded T11 Notes

## What changed

Task 12 (`task/T12-concurrency-tests`) closed Phase 1 concurrency verification and folded the 3 remaining T11 checklist items (`PHASE1-TASKS.md` lines 921, 930, 931) into one branch:

1. **Commit 1 (`fb97b57`) — Concurrency test suites (`test(concurrency): ...`)**
   - `apps/server/src/__tests__/concurrency/helpers.ts`: deterministic `createDeferred`, `createBarrier`, Mulberry32 PRNG, fake broadcaster, isolated Express app helper, and real-MongoDB room/user/guest helpers.
   - `apps/server/src/__tests__/concurrency/runConcurrency.test.ts`: 10-from-5 fair burst (`5x202`, `5x409`), 7-distinct-user queue cap (`1 active + 5 waiting`, 7th gets `503 RUN_QUEUE_FULL`), and parallel 3-layer rate-limiter isolation (`10/min` user, `10/min` IP, `15/min` room).
   - `apps/server/src/__tests__/concurrency/idempotencyMatrix.test.ts`: sequential replay, 20-parallel burst, and `422 IDEMPOTENCY_KEY_REUSED` mismatch across `POST /rooms`, `POST /rooms/:slug/run` (with raised `100/100/100` test-only limiters so all 20 hits actually reach `idempotencyMiddleware` and return identical `202` + `runId` with zero `409`s), `PATCH /members/:id`, `POST /leave`, `POST /end`, and `DELETE /:slug`.
   - `apps/server/src/__tests__/concurrency/roomModerationRaces.test.ts`: 10-way guest join cap (`5x200`, `5x409 ROOM_FULL`), 5-way duplicate newcomer join at `memberCount=5`, 10-way existing-member rejoin `appliedOpIds` preservation, 5 `POST /run` TOCTOU races paused inside `idempotencyRepo.reserveKey` (`demote`, `kick`, `ban`, `end`, `delete`), and concurrent `End Session` + `Delete Room`.
   - `apps/server/src/__tests__/concurrency/yjsReplay.test.ts`: 6 clients, 180 mixed edits + periodic peer syncs; doubled + shuffled + reversed replay matches single in-order reference byte-for-byte.
   - `apps/server/src/__tests__/concurrency/realtimeOrdering.test.ts`: 4 real Socket.IO clients firing 20 concurrent `chat:send` messages + join/leave churn + 3 overlapping runs; verifies unique gap-free sequence numbers, identical sorted total message order across all clients, `queued -> started -> finished` per `runId`, and presence count `4`.
   - `test/concurrency/convergenceFuzz.ts` (+ `test/concurrency/package.json` `{ "type": "module" }`): real Hocuspocus + real MongoDB convergence fuzz harness kept **outside `apps/server/dist`** so test tooling never enters the production server Docker image. Supports `--trials`, `--duration-ms`, `--clients`, `--seed`, and `--concurrency`, drops each trial's temporary DB in `finally`, and prints a replay command on divergence.
   - `apps/runner/src/__tests__/runnerConcurrency.integration.test.ts`: 6 simultaneous HTTP `/execute` calls with an aggressive janitor (`intervalMs: 250`, `maxAgeMs: 400`); asserts `1x200`, `5x503 RUNNER_BUSY`, janitor skipped the active container, and `0` leftover `pairprep=sandbox` containers.

2. **Commit 2 (`e576849`) — Production race fixes reproduced by Commit 1 (`fix(concurrency): ...`)**
   - `apps/server/src/routes/runs.ts`: extracted `verifyRunRoomPermissions` and re-verified room status, ban/kick, membership, and role inside `roomMutationBarrier.withAdmission(initialRoom.id, ...)` **after** `idempotencyMiddleware` and immediately before `queue.enqueue(...)` (closing all 5 TOCTOU races that previously returned `202` and dispatched code for revoked users or closed/deleted rooms).
   - `apps/server/src/repos/roomMemberRepo.ts`:
     - Replaced `existing.save()` on existing-member rejoin with atomic `findOneAndUpdate` + `$addToSet: { appliedOpIds: data.opId }` (eliminating lost updates).
     - On `!updatedRoom` right before throwing `RoomFullError`, re-checked `RoomMemberModel.findOne({ roomId, memberId })` and returned the concurrent winner (fixing spurious `RoomFullError` when the same newcomer fires 5 parallel joins at `memberCount=5`).
   - `apps/server/src/repos/roomRepo.ts` & `apps/server/src/routes/rooms.ts`: changed `allocateMessageSeq` to throw `AppError(..., 404, "ROOM_NOT_FOUND")` and aborted `POST /:slug/end`'s mutation with `404 ROOM_NOT_FOUND` when `updateStatus` returns `null` (fixing `500` when `Delete Room` wins over concurrent `End Session`).
   - `apps/server/src/services/runStore.ts` & `apps/server/src/services/runQueue.ts`: added `updateQueuePosition` and `refreshQueuePositions()` on shift/timeout (no new Socket.IO event schemas or frontend rewrite), and skipped jobs whose room admission barrier closed before `dispatchNext()`.

3. **Commit 3 (`1fd66eb`) — Playwright E2E queue position, Viewer denial & keyboard a11y (`test(e2e): ...`)**
   - `test/e2e/code-execution.spec.ts`:
     - Fixed stub runner health endpoint from `/health` to `/healthz`.
     - Converted stub runner to a shared `beforeAll`/`afterAll` controller with `reset()` and a deterministic deferred hold gate (`HOLD_RUN_1`, held once so the shared editor doc lets Run #2 proceed cleanly).
     - Added T11 line 921 test: 2 users (`Alice Host` + `Bob Peer`) trigger overlapping runs; both visibly display `Queued (#1)` while Run #1 is held, then finish in strict FIFO order `[run1Id, run2Id]`.
     - Added T11 line 931 test: demoted Viewer sees `Run` disabled with reason, explicitly focuses `.monaco-editor` + `textarea.inputarea` before `Ctrl/Cmd+Enter` (0 `POST /run` requests), keyboard `Tab` traverses `Output -> Errors -> Input -> Run -> Copy`, and `aria-live="polite"` announces `Run finished: Completed by Alice Host`.

4. **Commit 4 — Runner-stop resilience, nightly fuzz & CI wiring**
   - `infra/docker-compose.yml`: passes through `JANITOR_INTERVAL_MS` and `JANITOR_MAX_AGE_MS` with production defaults (`10000` / `30000`).
   - `infra/sandbox/runner_resilience.mjs` (`npm run test:runner-resilience`, T11 line 930): runs strictly against isolated `-p pairprep-smoke` (`runner`-only, no MongoDB port `27017` collision, `down -v` in pre-clean and `finally`) with `JANITOR_INTERVAL_MS=500`, `JANITOR_MAX_AGE_MS=4000`. Verifies: (1) baseline Python `Completed`, (2) idle `stop runner` -> unreachable, (3) `start runner` -> recovered `Completed`, (4) mid-flight `stop -t 2 runner` while a real Python container runs -> client aborts cleanly -> `start runner` -> janitor/timeout drains all `pairprep=sandbox` containers to `0` -> recovery `Completed`.
   - `.github/workflows/nightly-fuzz.yml`: daily `03:00 UTC` + manual dispatch, `mongo:7.0` service, `timeout-minutes: 35`, runs `npm run test:fuzz -- --trials=100 --duration-ms=60000 --concurrency=5`.
   - `.github/workflows/ci.yml`: adds `npm run test:fuzz -- --trials=3 --duration-ms=5000` to `verify`, and adds `npm run test:runner:integration` + `npm run test:runner-resilience` to `sandbox`.

## Requirement deltas & design notes

- **`CONC-4` cap (`1` active vs `PHASE1-TASKS.md:971`):** Kept the authoritative `docs/PRD.md` / `EX-6` single-active-run rule (`1 active + 5 waiting + 1 pending per user`). The earlier `PHASE1-TASKS.md:971` note mentioning `2` parallel executions is superseded by `EX-6` on the 1 GiB VM (`Standard B2ats v2`).
- **Guest `POST /leave` idempotency replay:** Departing guests have their guest identity deleted immediately on `POST /leave` (`routes/rooms.ts:584-587`) for T09 privacy/cleanup, so a subsequent sequential replay using the deleted guest cookie returns `401` in `requirePrincipal` before reaching `idempotencyMiddleware`. Authenticated peers preserve their session and verify full 20-parallel + replay (`200`) + mismatch (`422`) idempotency; guest deletion semantics were intentionally not weakened.
- **E2E `10/min` per-IP limiter under `--repeat-each=3`:** The real `runRateLimiter` (`10/min` user, `10/min` IP, `15/min` room) was intentionally kept unmodified in E2E (no test-only bypass). Running `code-execution.spec.ts --repeat-each=3` in one server process (<60s) sends 12 runs from `127.0.0.1` and correctly receives `429` on run #11 (Repeat 3 Test 2 Guest) and #12 (Repeat 3 Test 3 Host). Fresh-server repeatability is verified by 3 consecutive runs of `code-execution.spec.ts`.
- **Nightly fuzz concurrency:** Option A (`60s` wall-clock per trial) with `--concurrency=5` (`30` clients, `~20 min` total, `35 min` timeout) avoids event-loop starvation from 60 simultaneous Hocuspocus clients on GitHub Actions. Local verification runs PR mode (`3 x 5s`) plus `100 x 2s` (`concurrency=5`).

## Mutation checks (captured real failures, immediately reverted)

| # | Mutation | Failing Test / Output Excerpt | Reverted |
|---|---|---|---|
| 1 | Drop final un-snapshotted Yjs update (`updateLog.slice(0, -1)`) in `yjsReplay.test.ts` (note: dropping `updateLog[0]` alone was recovered by a later periodic peer full-state sync) | `1 failed (1)` — `AssertionError: expected '[C1:45][Cfor (let i = 0;def solve(x):...' to be '[C1:45][Cfor (let i = 0;def solve(x):...'` (`M1_EXIT=1`) | Yes |
| 2 | Bypass `completed` / `in_progress` duplicate checks in `idempotency.ts` | `3 failed (3)` — `AssertionError: expected false to be true` (`POST /rooms`), `AssertionError: expected 20 to be 1` (`POST /run`) (`M2_EXIT=1`) | Yes |
| 3 | Disable `this.activeJob !== null` gate in `runQueue.ts` `dispatchNext()` | `2 failed | 1 passed (3)` — 10-from-5 and 7-user cap tests failed (`M3_EXIT=1`) | Yes |
| 4 | Remove `memberCount: { $lt: 6 }` guard in `roomMemberRepo.ts` | `1 failed | 8 passed (9)` — `AssertionError: expected [] to have a length of 5 but got +0` (`M4_EXIT=1`) | Yes |

## Trade-offs & interview talking points

- **Why keep `test/concurrency/convergenceFuzz.ts` outside `apps/server/dist`?** `apps/server/tsconfig.json` includes `src/**/*` (including `__tests__`). Putting the fuzz harness in root `test/concurrency/` with its own `{ "type": "module" }` manifest keeps dev/fuzz tooling out of the production Docker image (`apps/server/Dockerfile` copies only `apps/server/dist`).
- **Why re-check auth inside `roomMutationBarrier.withAdmission` after `idempotencyMiddleware`?** Middleware checks run before async MongoDB `reserveKey` I/O. Any role downgrade, kick, ban, room end, or room delete that commits during that gap creates a classic TOCTOU window. Wrapping the fresh DB check + synchronous `queue.enqueue` inside the admission barrier closes the gap without deadlocking `DELETE` drain.
- **Why did `runner_resilience.mjs` hit `exit=137` on the first draft?** The HTTP helper container carried `--label pairprep=sandbox` while waiting ~4.5s under `JANITOR_MAX_AGE_MS=1500` — so the runner's own janitor reaped the helper container. Raising the smoke runner's `JANITOR_MAX_AGE_MS` to `4000` kept the helper alive during the mid-flight stop while still draining orphaned sandbox containers cleanly on restart.
- **Deterministic Playwright queueing without sleeps:** Holding `HOLD_RUN_1` with a deferred promise in the stub runner (instead of `waitForTimeout`) eliminates flake on both Windows and `ubuntu-22.04`.
