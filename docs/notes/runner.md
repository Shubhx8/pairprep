# PairPrep T10 — Sandbox Runner Design & Implementation Notes

This document captures the low-level Docker, OS, compiler, and memory-budget implementation details kept out of [PRD.md](../PRD.md).

## 1. Container Security & Resource Flags (`Object.freeze`)

All sandbox containers are created from a recursively frozen configuration (`SANDBOX_SECURITY_OPTIONS` in `apps/runner/src/sandboxOptions.ts`):

- **Images (pinned by digest, never pulled at runtime):**
  - Python: `python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64` (`176.70 MiB`)
  - JavaScript: `node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070` (`311.00 MiB`)
  - C++ Compile: `gcc:13-bookworm@sha256:923dc680fad02d5dd652b722bd0db26a616aa017d6674389bcaa6141c2e0e872` (`1868.83 MiB`)
  - C++ Run: `debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e` (`108.29 MiB`)
- **Limits & Isolation:**
  - `Memory === MemorySwap`: `134,217,728` (`128 MiB`) for execution; `201,326,592` (`192 MiB`) for C++ compile (zero swap).
  - `NanoCpus: 500_000_000` (`0.5` vCPU), `CpuShares: 256` (lower than `api` and `caddy` `2048`).
  - `PidsLimit: 64` (fork-bomb cap; verified `62` successful forks before `BlockingIOError: [Errno 11] Resource temporarily unavailable`).
  - `NetworkMode: "none"`, `NetworkDisabled: true`.
  - `ReadonlyRootfs: true`, `Volumes: { "/work": {} }` (anonymous volume cleaned up via `DELETE ?force=true&v=true`), `Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=16m" }` (`32m` for compile).
  - `User: "10001:10001"`, `CapDrop: ["ALL"]`, `SecurityOpt: ["no-new-privileges:true"]`, `OomScoreAdj: 1000`.
  - `LogConfig: { Type: "none" }` so Docker never writes unbounded container log files to host disk.
  - `Labels: { pairprep: "sandbox" }` for strict janitor scoping (`10 s` sweep of containers `> 30 s` old, skipping active runs).

## 2. Streaming I/O, Stdin, and C++ Compilation

- **Attach before start:** Runner opens `POST /containers/{id}/attach?stream=1&stdout=1&stderr=1` (omitting `&logs=1`, because Docker Engine returns `0` bytes for `logs=1` under `LogConfig.Type = "none"`) over raw socket before calling `startContainer`. Combined live output stops at `1 MiB` (`1,048,576` bytes), destroys the socket, kills the container with `SIGKILL`, and marks `Output Limit`. Up to `64 KB` per stream is sanitized (`stripAnsiAndControl`) and retained.
- **Stdin & source upload:** Uploaded directly via single-copy streaming POSIX `ustar` into `PUT /containers/{id}/archive?path=/work` owned by `root:root` (`0:0`), with `/work/stdin.txt` mode `0444`. User commands read stdin via fixed `< /work/stdin.txt` shell redirection and never interpolate user code or stdin into `Cmd`.
- **C++20 static compilation:** Compiles via `g++ -pipe -std=c++20 -O2 -static-libstdc++ -static-libgcc -o /tmp/a.out /work/main.cpp 1>&2 && exec cat /tmp/a.out` (redirects any compiler stdout into `stderr` so `stdout` streams strictly the compiled ELF binary up to `16 MiB` into the `debian:bookworm-slim` run container's `PUT /archive?path=/work` without double-copying a `16 MB` buffer). `-pipe` eliminates intermediate `.s` assembly files inside the `32 MiB` `/tmp` tmpfs.
- **Verdict precedence:** `(a) State.OOMKilled === true -> Memory Limit`, `(b) watchdogFired || exitCode === 124 || (exitCode === 137 && !OOMKilled && deadlineReached) -> Time Limit`, `(c) outputCapExceeded -> Output Limit`, `(d) exitCode === 0 -> Completed`, `(e) else -> Compile Error / Runtime Error`.

## 3. Runner Service & Compiled RSS Memory Decision

- **Single-instance fencing:** `apps/runner/Dockerfile` runs as non-root `USER node` (`uid=1000`) with `read_only: true`, `group_add: ["${DOCKER_GID:-999}"]`, and a shared Docker volume at `/var/run/pairprep-runner` so `flock -n /var/run/pairprep-runner/runner.lock` blocks a second runner instance across restarts.
- **Host admission gate:** Reads `MemAvailable` from `/proc/meminfo` (never `os.freemem()`) and rejects runs when `MemAvailable < runMemoryMb + 120 MiB` (`248 MiB` for `128 MiB` execution, `312 MiB` for `192 MiB` compile).
- **Compiled RSS Benchmark (`node apps/runner/dist/index.js`, `NODE_OPTIONS="--max-old-space-size=64"`):**
  - Idle RSS: **`67.18 MiB`**
  - Peak RSS compiling + streaming an **`11,962,424`-byte (`11.41 MiB`)** static C++20 ELF binary: **`81.07 MiB`** (`+13.89 MiB` delta)
  - Decision: **Raise the `runner` Compose container limit from `96M` to `128M` (`128 MiB`)** rather than shrinking the `16 MiB` binary cap or adding temp-file I/O under `read_only: true`. Raising the hard cgroup limit to `128 MiB` allocates `0` extra RAM at idle (`~67 MiB` actual) while preserving ~`47 MiB` of cgroup headroom above the `81.07 MiB` peak (preventing container OOM kills during `16 MiB` compiles and concurrent `503 RUNNER_BUSY` rejections).

## 4. Architecture Overview & Trade-Offs

- **Split service topology & exact runner port:** `apps/server` stays an unprivileged web/WebSocket API container (`proxy_net` on `172.28.0.0/24` + `runner_net` on `172.29.0.0/24`) with zero Docker socket access, while `apps/runner` (`PORT=4000`, `HOST=0.0.0.0`, listening on `0.0.0.0:4000`) sits on the internal-only `runner_net` (`172.29.0.0/24`, `internal: true`, unreachable from Caddy or external callers), matching `RUNNER_URL=http://runner:4000`, and authenticates requests using `X-Runner-Secret` (`crypto.timingSafeEqual`).
- **Runner container budget & Docker operating rule:** Per PairPrep's resource architecture, API, Yjs sync, and Socket.IO room events share one Node process (`512 MiB` limit), while `apps/runner` is a second dedicated process capped at **`128 MiB`** (`128M` Compose limit, up from initial `96 MiB` based on the `81.07 MiB` measured compiled peak RSS). Docker operating rule: `apps/server` never touches `/var/run/docker.sock`; only `apps/runner` talks to `/var/run/docker.sock` (or `DOCKER_SOCKET_PATH` `\\.\pipe\docker_engine` for Windows dev) using digest-pinned pre-pulled images, tagging every execution container with `Labels: { pairprep: "sandbox" }`, and all automated verification runs via repo `npm` scripts scoped strictly to `pairprep=sandbox` containers.
- **In-process FIFO queue & PRD requirement mapping:** Runs execute strictly `1` active + `5` waiting in memory (`30 s` queue timeout), keyed by an internal mutex rather than MongoDB distributed leases (matching [PRD.md](../PRD.md) `EX-1`..`EX-7`: `EX-1` Python/C++/JS execution; `EX-2` custom stdin & separated `stdout`/`stderr`; `EX-3` hard limits `5 s`/`128 MiB`/`0.5` vCPU/`1 MiB` cap/`64 KB` retained/`10 s`+`192 MiB` C++ compile; `EX-4` fresh container isolation & escape suite; `EX-5` C++ compile errors with line numbers; `EX-6` `1` active + `5` queued FIFO queue, `30 s` timeout, and `MemAvailable` busy gate; `EX-7` room-shared result with `runBy` attribution). A single runner process fenced via host `flock -n /var/run/pairprep-runner/runner.lock` eliminates split-brain execution without adding DB lock round-trips.
- **Why Architecture E (`nsjail`, SQLite journal, MongoDB leases, staging VM) was rejected:**
  - `nsjail` / direct cgroup v2 process sandboxing had unresolved crash-recovery and surviving-helper fencing issues (`F-1`/`F-4`) that required a persistent SQLite WAL journal, `clone3(CLONE_INTO_CGROUP)`, custom helper cgroup delegation, and a separate disposable staging VM qualification cycle before writing any application code.
  - Because `dockerd` (`58 MiB`) and `containerd` (`25 MiB`) are already resident on the Azure `Standard_B2ats_v2` VM to serve `api` and `caddy`, Docker-based ephemeral containers reuse existing host daemon overhead while providing hardware-enforced PIDs, rootfs, network, and OOM isolation with a `10 s` label-scoped janitor (`pairprep=sandbox`) and self-terminating `timeout -s KILL` commands.
- **Residual risk & mitigation:** Access to `/var/run/docker.sock` gives the `runner` process effective host-root control if `runner` itself were compromised. Mitigations: user-submitted code never runs inside `runner` (only inside unprivileged `10001:10001` zero-cap `NetworkMode: "none"` containers), container specs are recursively `Object.freeze`d in `apps/runner/src/sandboxOptions.ts`, `RUNNER_SECRET` is required on every call, `runner` has `read_only: true`, non-root `USER node`, `runner_net` has no egress, and host APIs/secrets are absent from `runner`'s environment.

## 5. Measured Disk & Escape Suite Telemetry

- **Runner image build & audit (`apps/runner/Dockerfile`):** `npm ci` + `npm prune --omit=dev` produces `0` runtime production vulnerabilities (`npm audit --omit=dev`).
- **Pinned sandbox disk footprint (sum of the 4 Debian images):** `176.70 + 311.00 + 1868.83 + 108.29 = 2464.82 MiB` (~`2.41 GiB` total layers; zero pull latency at runtime).
- **10-Attack Suite (`npm run test:sandbox`):** Verifies time limit (`6.3 s`), OOM limit (`oomKilled=true`), fork bomb (`62` forks before `BlockingIOError` `EAGAIN`), 10M-char flood (`Output Limit`, `peakOutputBytes=1048576`, `65536` B retained, `LogConfig: none`), blocked network (`ENETUNREACH`), `/tmp` `ENOSPC` + `/work` `EACCES` + `/` `EROFS`, zero cross-run file leakage, zero Docker socket/CLI/bridge access inside container, `/etc/shadow` `EACCES`, runner `503 RUNNER_BUSY`, queue `503 RUN_QUEUE_FULL`, and `429 RATE_LIMIT_EXCEEDED`, with `0` leftover `pairprep=sandbox` containers.

## 6. Production Azure VM Cutover & Rollout Runbook

Because the existing VM (`Standard_B2ats_v2`: `1 GiB` RAM + `2 GiB` swap) currently runs Caddy + Compose/PM2 with `RUNNER_ENABLED=false` by default:

1. **Generate secrets and configure `/opt/pairprep/runner.env` and `/opt/pairprep/.env` on the VM:**
   - Generate a `>=32`-char `RUNNER_SECRET` (`openssl rand -hex 32`).
   - Store `RUNNER_SECRET=<secret>` alone in `/opt/pairprep/runner.env` (`chmod 600`) for the `runner` service (`env_file: ${RUNNER_ENV_FILE:-/opt/pairprep/runner.env}`) so DB, session, and OAuth secrets remain absent from `runner`'s environment.
   - Add `RUNNER_SECRET=<secret>`, `RUNNER_URL=http://runner:4000`, and `RUNNER_ENABLED=false` to `/opt/pairprep/.env` for `api`.
2. **Pre-pull sandbox images once (outside CI deploy):**
   - Run `npm run sandbox:prepull` on the VM so the four digest-pinned Debian images are cached locally before enabling traffic, and verify host free disk (`df -h`).
3. **Resolve host Docker group ID:**
   - CI deploy resolves `DOCKER_GID=$(getent group docker | cut -d: -f3)` dynamically (do not hardcode `999`).
4. **Permanently retire standalone PM2 (if transitioning from PM2):**
   - Run `pm2 kill`, followed by `pm2 unstartup systemd` (and execute the `sudo` command it prints) so PM2 does not restart on reboot and Docker Compose exclusively owns port `3000`.
5. **Deploy with `RUNNER_ENABLED=false` and verify baseline health:**
   - Merge PR to `main`; CI builds/pushes `pairprep-server` and `pairprep-runner`, starts `api`, `runner`, and `caddy`, and verifies `GET /healthz` returns `200` (`"db": "ok"`, `"sandbox": "unavailable"` while disabled). On the very first deploy, `PREV_RUNNER_IMAGE` is empty and CI's `rollback_handler` handles that cleanly by removing `runner` while restoring `api` and `caddy` if health checks fail.
6. **Enable live execution and run bounded smoke verification:**
   - Flip `RUNNER_ENABLED=true` in `/opt/pairprep/.env`, then run `docker compose -f infra/docker-compose.prod.yml config` with the exact same env variables before recreating `api` (`--no-deps` leaves `caddy` and `runner` untouched):
     ```bash
     CURRENT_API_IMAGE=$(sudo docker inspect --format='{{.Config.Image}}' infra-api-1)
     sudo env SERVER_IMAGE="$CURRENT_API_IMAGE" ENV_FILE="/opt/pairprep/.env" docker compose -f infra/docker-compose.prod.yml config
     sudo env SERVER_IMAGE="$CURRENT_API_IMAGE" ENV_FILE="/opt/pairprep/.env" docker compose -f infra/docker-compose.prod.yml up -d --no-deps --force-recreate api
     ```
     *(If recreating `runner` manually, similarly pass `RUNNER_IMAGE=$(sudo docker inspect --format='{{.Config.Image}}' infra-runner-1)`, `DOCKER_GID=$(getent group docker | cut -d: -f3)`, and `RUNNER_ENV_FILE="/opt/pairprep/runner.env"` with `--no-deps --force-recreate runner`.)*
   - Confirm `GET /healthz` reports `"sandbox": "ok"`, execute one Python and one C++ run from a live room, and confirm `docker ps -aq --filter label=pairprep=sandbox` is empty.

## 7. Interview Talking Points

- **Defense-in-depth vs defense-by-obscurity:** Instead of relying on `os.freemem()` (which misreports Linux page cache as unavailable) or Docker CLI subprocess calls, `runner` speaks raw HTTP/POSIX-ustar over the Docker Engine socket, inspects `/proc/meminfo` `MemAvailable`, attaches stdout/stderr *before* `start` with a `1 MiB` byte killer (`LogConfig: none`), and isolates every security flag inside a frozen TypeScript object.
- **Process fencing without distributed lock bloat:** Rather than adding MongoDB lease heartbeats for a single VM, T10 pairs an OS `flock -n` file lock on a persistent volume with an inert-container-then-start state machine and a label-scoped `30 s` janitor, failing closed (`503`) under memory pressure or concurrency overflow without affecting collaborative editing or chat.
- **Graceful degradation under failure:** A dead or busy runner surfaces as `503 SANDBOX_UNAVAILABLE` with `"Run is unavailable right now. You can keep editing."` in the UI, leaving Yjs CRDT synchronization, Monaco editing, and Socket.IO chat uninterrupted.
