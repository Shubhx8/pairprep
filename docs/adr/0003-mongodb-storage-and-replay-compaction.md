# ADR 0003: MongoDB Atlas Schema, Hidden-Test Split & Crash-Safe Replay Compaction

- **Status:** Accepted
- **Date:** 2026-12

## Context

PairPrep stores rooms, users, problem metadata, secret hidden test cases, chat, scorecards, and high-frequency Yjs updates on MongoDB Atlas (targeting free-tier M0 storage hygiene).

## Decision

1. Split public `problems` from server-only **`problem_tests`** (`INT-5`), and mark `submissions.hiddenDetails` as `select: false`.
2. Persist Yjs updates in `doc_updates` (`{ roomId: 1, seq: 1 }` unique) and snapshots in `doc_snapshots`, **never pruning `seq: 0`** starter snapshots.
3. Run **write-first 30-day compaction** (persist & verify compacted snapshot before deleting superseded `doc_updates`).
4. Keep `events.roomId`, `events.userId`, and `scorecards.roomId` consistently typed as **`string`** and add targeted window indexes (`{ ts: 1 }`, `{ createdAt: 1, type: 1 }`, `{ ts: -1, status: 1 }`) for `MET-1` aggregations.

## Alternatives Considered

- **Embedding hidden tests on `problems` with projection:** One accidental omitted projection leaks secret tests.
- **PostgreSQL:** Strong relational joins, but slower velocity given the existing Mongoose stack and flexible Yjs/problem subdocuments.

## Consequences

- Public problem APIs cannot leak hidden tests even by projection mistake.
- Replay stays byte-exact (`RP-4`) across compacted and uncompacted rooms while controlling Atlas storage growth.
- Cross-collection queries in `metricsService.ts` must explicitly cast `ObjectId` → `string` where matching `events.roomId` or `scorecards.roomId`.
