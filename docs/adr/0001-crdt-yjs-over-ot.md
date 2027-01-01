# ADR 0001: Use Yjs CRDT + Hocuspocus over Operational Transformation

- **Status:** Accepted
- **Date:** 2026-12

## Context

PairPrep needs low-latency collaborative editing inside Monaco Editor with offline tolerance, deterministic convergence across concurrent edits, and a replayable edit history (`RP-1..6`) with tamper-proof authorship attribution (`ATTR-1..8`).

## Decision

Use **Yjs CRDT** with **Hocuspocus** (`/sync` WebSocket server) and **per-language `Y.Text` buffers** (`code:<scope>:<lang>`, legacy `"code"` fallback), validated server-side via a two-phase Yjs binary frame inspector in `beforeHandleMessage`.

## Alternatives Considered

- **Operational Transformation (OT):** Simpler storage footprint, but requires a strict central ordering server for every transform, harder offline reconnect handling, and weaker fit with Monaco bindings + deterministic replay.
- **Last-write-wins REST/WS sync:** Loses concurrent keystrokes and breaks pair programming.

## Consequences

- Edits converge deterministically across reconnects without losing offline work.
- Every update carries a verifiable `clientID` mapped to `actorId` in `client_map` (`__system__` for starter code), and `beforeHandleMessage` drops forged frames with `4003` before `receiver.apply()`.
- Higher historical update metadata overhead is managed via crash-safe 30-day write-first replay compaction (`doc_snapshots` + preserving `seq: 0`).
