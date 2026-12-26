# Task 19: Runner OOM Race Fix, Compile-Once Per-Test Judging & `INT-5` Isolation

**Branch:** `task/T19-runner-judge` | **PRD IDs:** `INT-5`, `INT-6` (backend), `CONC-3` (Submit), `PB-3` (runtime upgrade)

## 1. Problem & Architecture Overview

Task 19 resolves the highest-risk security and reliability items in Phase 2:

1. **Deterministic OOM verdict classification (`apps/runner`):** Previously, all container executions ran under `timeout -s KILL <sec> sh -c "exec ..."` so `timeout` was PID 1. When cgroup v2 (`MemorySwap === Memory`) OOM-killed the child interpreter, `timeout` reaped `137` and exited before runc propagated `State.OOMKilled = true`, intermittently reporting `"Runtime Error"` instead of `"Memory Limit"`.
2. **Compile-once + fresh-container-per-test judging (`AD-7`, `POST /judge`):** Compiles C++20 once in `gcc:13-bookworm` (`192 MiB`, `10 s`, no `stdin.txt` or `expected`), streams compiled chunks directly into each sequential fresh runtime container (`128 MiB`, `NetworkMode: "none"`, `ReadonlyRootfs: true`, `CapDrop: ["ALL"]`, `PidsLimit: 64`, UID `10001:10001`), and compares `normalizeJudgeOutput(stdout)` vs `expected` strictly in Node. Expected outputs **never** enter any container.
3. **3-layer `INT-5` hidden-test isolation (`apps/server` + `@pairprep/shared/submissions`):** Protects hidden test inputs, expected outputs, actual outputs, and stderr across MongoDB, HTTP DTOs, and Socket.IO broadcasts — even if submitted code echoes hidden `stdin` verbatim.

```text
Browser ──POST {language, source}──► submissionsRouter (CSRF + Zod .strict() + Idempotency + RateLimit)
                                        │
                                        ▼ (roomMutationBarrier + unified RunQueue: 1 active + 5 waiting)
                                   problemTestRepo.findAllTestsForJudge() [SERVER-ONLY]
                                        │
                                        ▼ (internal runner_net, X-Runner-Secret, 25s ceiling)
                                   apps/runner POST /judge (isBusy check BEFORE reading 1.5 MiB body)
                                        │
                                        ├── C++20: cpp_compile ONCE (no stdin, no expected) -> chunks (no concat)
                                        └── Per test: fresh 128 MiB container (stdin.txt ONLY, PID 1 runtime)
                                                       └─ Node normalizeJudgeOutput() comparison
                                        │
                                        ▼
                                   submissionRepo (codeHash only, sampleDetails vs select:false hiddenDetails)
                                        │
                                        ▼
                                   submitNotifier (io.in(room).fetchSockets() + live DB role/ban/kick check)
                                        ├── Interviewer (interview room): SubmissionInterviewerDto (full I/O)
                                        └── Candidate / Practice room:    SubmissionCandidateDto (hidden stripped)
```

## 2. Key Engineering Decisions

### A. PID-1 OOM Fix & Safe Abort Handling (`apps/runner/src/executor.ts`)

- Dropped the `timeout` parent wrapper so `sh -c "exec ..."` replaces itself with the language runtime directly as PID 1.
- Watchdog (`timeLimitMs + 100 ms`) and `elapsedMs` start **strictly after** `attach` + `startContainer()` complete.
- Verdict precedence: `OOMKilled === true` > `watchdogFired / 124 / (137 && deadlineReached)` > `outputCapExceeded` > PID-1 `137` (`!watchdog && !outputCap && !deadline`) / Node V8 `134` heap-abort regex > `exitCode === 0` > `Compile Error` / `Runtime Error`.
- Ordinary Python `raise MemoryError("user exception")` stays `"Runtime Error"`.
- On `POST /judge`, client disconnect aborts strictly on `res.once("close")` when `!res.writableEnded` (never `req.on("close")` in Node 22). `runContainerStep()` checks `if (params.signal?.aborted)` right after `waitContainer()` so an aborted SIGKILL (`137`) never gets misclassified as `"Memory Limit"`, while `finally` still runs `forceRemoveWithRetry(containerId)`.

### B. Zero-Copy `binaryStdoutChunks` Inside `128 MiB` Runner RAM

- `apps/runner` runs with `NODE_OPTIONS=--max-old-space-size=64` inside a `128 MiB` container limit.
- `POST /judge` checks `deps.executor.isBusy` right after timing-safe `X-Runner-Secret` verification and **before** reading up to `1.5 MiB` body (`MAX_JUDGE_BODY_BYTES`).
- Compiled C++ binaries stay as `readonly Buffer[]` chunks streamed straight into `writeTarArchiveToStream` — **never** `Buffer.concat`'d — and cleared in `finally`.
- Single combined `25_000 ms` HTTP batch ceiling (`compile + tests`, clamped via `Math.min(test.timeLimitMs, remainingMs)`, skipping launch if `< 250 ms`); `HttpRunnerClient.judgeTimeoutMs = 35_000`.
- On early-stop (`TLE`/`MLE`/`OLE`/`Internal Error`) or batch ceiling, `results` contains **executed tests only** (no fabricated rows); if all executed tests passed before the ceiling hit, `verdictSummary = "Time Limit"`.
- `compileStderr` is capped consistently at `8 KiB` UTF-8 and ANSI/control-sanitized via `stripAnsiAndControl` + `truncateUtf8ToBytes`.

### C. 3-Layer `INT-5` Isolation & Bundle Hygiene

1. **Storage layer (`apps/server/src/models/submissions.ts`):** Splits `sampleDetails` (`isHidden === false`, safe for candidates/practice) from `hiddenDetails` (`isHidden === true`, **persisted only for `room.type === "interview"`**, marked Mongoose **`select: false`**, capped `<= 4 KiB`/field and `<= 64 KiB` total prioritizing failing tests first). Detail fields omit `required: true` so empty `stderr`/`stdin` validate cleanly.
2. **DTO layer (`@pairprep/shared/submissions`):** All judge/submission schemas and `SUBMIT_EVENT_NAMES` live in a dedicated subpath export — **0 bytes added** to `App Entry JS` (`351.63 KiB`) or `Room Non-Editor JS` (`440.08 KiB`). `toSubmissionCandidateDto()` strictly checks `entry.isHidden === false` and omits `input`, `expected`, `actual`, and `stderr` for every hidden test.
3. **Socket.IO layer (`apps/server/src/services/submitNotifier.ts`):** Never calls `io.to(room).emit(...)`. Uses `io.in("room:" + roomId).fetchSockets()` and re-checks live DB `room.type`, `roomBanRepo.isBanned`, `roomKickRepo.isKicked`, and `roomMemberRepo.findMember` at emission time to close mid-judge demotion, kick, and ban races.

### D. Lease-Scoped `CONC-3` Idempotency & Data Integrity

- `POST /api/v1/rooms/:slug/submit` places `idempotencyMiddleware` **before** `runRateLimiter` (matching `routes/rooms.ts`) so concurrent duplicate submits return the winner's `202` without burning tokens or colliding with `429`.
- `idempotencyMiddleware` exposes `req.idempotencyStartedAt` so `SubmissionModel`'s partial unique index is `{ roomId: 1, userId: 1, idempotencyKey: 1, idempotencyStartedAt: 1 }` — preventing duplicate inserts within one active lease without colliding when a UUID key is reused after `idempotency_keys`' 24-hour TTL expires.
- Returning early from `submissionRepo.findByLease(...)` prevents duplicate queueing, and ghost-row cleanup only deletes when `createdNow === true`.
- `markStarted()` filters `{ _id: submissionId, status: "queued" }`.
- `appendSubmitEvent()` runs inside `if (finishedDoc)` so mid-judge room deletion never creates orphaned `events` rows.
- `snapshotRef` records the latest periodic `doc_snapshots` entry at submit time (not a forced synchronous snapshot).
- `roomRepo.deleteRoom()` cascades `SubmissionModel.deleteMany({ roomId })`.

## 3. Interview Quick-Prep Pitch (60 Seconds)

> "In PairPrep's judging engine, we had two hard constraints: a 1 GiB RAM production VM with a 128 MiB runner container, and zero-tolerance hidden-test isolation (`INT-5`). First, I fixed an intermittent cgroup v2 OOM race by removing the `timeout` PID-1 wrapper so the runtime itself is PID 1, classifying `137` kills and V8 heap aborts deterministically without false-positiving user `MemoryError`s. Second, I built a compile-once, fresh-container-per-test judge (`POST /judge`): C++20 compiles once, binary chunks stream into disposable `128 MiB` read-only, network-disabled containers without `Buffer.concat`, and expected outputs never enter a container. Finally, I enforced `INT-5` across three layers: `hiddenDetails` uses Mongoose `select: false` (never even stored for practice rooms), candidate DTOs use Zod `.strict()` allowlists that strip hidden I/O even if user code echoes `stdin`, and Socket.IO `submit:result` iterates live sockets with a fresh DB role/ban/kick check at emission time."
