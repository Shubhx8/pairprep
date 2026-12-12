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
- **C++20 static compilation:** Compiles via `g++ -pipe -std=c++20 -O2 -static-libstdc++ -static-libgcc -o /tmp/a.out /work/main.cpp && exec cat /tmp/a.out` (diagnostics on `stderr`, binary chunks streamed out via `stdout` up to `16 MiB` and streamed directly into the `debian:bookworm-slim` run container's `PUT /archive?path=/work` without double-copying a `16 MB` buffer). `-pipe` eliminates intermediate `.s` assembly files inside the `32 MiB` `/tmp` tmpfs.
- **Verdict precedence:** `(a) State.OOMKilled === true -> Memory Limit`, `(b) watchdogFired || exitCode === 124 || (exitCode === 137 && !OOMKilled && deadlineReached) -> Time Limit`, `(c) outputCapExceeded -> Output Limit`, `(d) exitCode === 0 -> Completed`, `(e) else -> Compile Error / Runtime Error`.

## 3. Runner Service & Compiled RSS Memory Decision

- **Single-instance fencing:** `apps/runner/Dockerfile` runs as non-root `USER node` (`uid=1000`) with `read_only: true`, `group_add: ["${DOCKER_GID:-999}"]`, and a shared Docker volume at `/var/run/pairprep-runner` so `flock -n /var/run/pairprep-runner/runner.lock` blocks a second runner instance across restarts.
- **Host admission gate:** Reads `MemAvailable` from `/proc/meminfo` (never `os.freemem()`) and rejects runs when `MemAvailable < runMemoryMb + 120 MiB` (`248 MiB` for `128 MiB` execution, `312 MiB` for `192 MiB` compile).
- **Compiled RSS Benchmark (`node apps/runner/dist/index.js`, `NODE_OPTIONS="--max-old-space-size=64"`):**
  - Idle RSS: **`67.18 MiB`**
  - Peak RSS compiling + streaming an **`11,962,424`-byte (`11.41 MiB`)** static C++20 ELF binary: **`81.07 MiB`** (`+13.89 MiB` delta)
  - Decision: **Raise the `runner` Compose container limit from `96M` to `128M` (`128 MiB`)** rather than shrinking the `16 MiB` binary cap or adding temp-file I/O under `read_only: true`. Raising the hard cgroup limit to `128 MiB` allocates `0` extra RAM at idle (`~67 MiB` actual) while preserving ~`47 MiB` of cgroup headroom above the `81.07 MiB` peak (preventing container OOM kills during `16 MiB` compiles and concurrent `503 RUNNER_BUSY` rejections).
