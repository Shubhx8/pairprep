# ADR 0002: Isolate Code Execution in a Separate Docker Runner Service

- **Status:** Accepted
- **Date:** 2026-12

## Context

Running untrusted Python, C++20, and JavaScript code is the highest-risk surface in PairPrep. Interview judging also requires strict hidden-test confidentiality (`INT-5`) and reliable cgroup v2 OOM detection on a `1 GiB` VM.

## Decision

Run a dedicated **`apps/runner`** service on an internal-only Docker bridge (`runner_net`) with `read_only: true`, `cap_drop: ALL`, `no-new-privileges`, and `128 MiB` memory limit. Every run spawns a fresh ephemeral container (`label=pairprep=sandbox`, `NetworkMode: "none"`, `10001:10001`, `pids_limit: 64`, `128 MiB` run / `192 MiB` C++ compile) with the language runtime as **PID 1** (fixing `timeout` wrapper OOM races). Expected outputs never enter sandbox containers.

## Alternatives Considered

- **Executing code inside `apps/server`:** Gives untrusted code paths closer to DB/OAuth/session secrets and Docker socket access.
- **Third-party hosted judge API:** Adds external latency, billing risk, and hides sandbox internals.

## Consequences

- Compromised code cannot reach the internet, MongoDB Atlas, API memory, or other runs' files.
- `10/10` automated sandbox escape suite runs on every PR in CI.
- Hosting the runner on the same `1 GiB` VM constrains execution concurrency to `1` active run (`5` waiting).
