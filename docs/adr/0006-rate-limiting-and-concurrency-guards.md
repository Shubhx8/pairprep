# ADR 0006: Multi-Tier Rate Limiting, Run Queue & Concurrency Guards

- **Status:** Accepted
- **Date:** 2026-12

## Context

A single `891 MiB` usable-RAM VM can be exhausted by room-creation spam, concurrent execution bursts, chat/receipt floods, or TOCTOU races between membership checks and mutations.

## Decision

Enforce layered controls:

- **Rate limits:** `100 req/min/IP` general API, `10 rooms/user/hr`, `15 runs/min/room`, `100/20s` chat receipt token bucket, `5/hr` account deletion, `30 req/min/user` owner-admin (bounded `1,000`-entry map), and `10/min/IP` + `30/hr` + `100/day` on Option B telemetry relay.
- **Execution queue:** `1` active + `5` waiting, `30s` wait cap, `/proc/meminfo` `MemAvailable` busy gate (`runMemoryMb + 120 MiB`).
- **Concurrency & idempotency:** `roomMutationBarrier` per room, `Idempotency-Key` lease-scoped unique indexes (`24h` TTL), transactional `durable_operations` outbox, and idempotent **3-layer `SEC-7` revocation** (Mongo `sessions` purge + Socket.IO disconnect + Hocuspocus `4003` close + client `invokeWsDisconnect()`).

## Alternatives Considered

- **External Redis queue/limiter:** Adds memory overhead and operational complexity unnecessary for a single Node process.

## Consequences

- Bounded memory under abuse and zero duplicate rooms/submissions on double-click retries.
- Horizontal multi-node scaling later will replace in-memory limiters and `RunQueue` with Redis.
