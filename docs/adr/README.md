# Architecture Decision Records (ADRs)

Concise records of the major engineering decisions behind PairPrep.

| ADR                                                       | Title                                                                  | Status   |
| :-------------------------------------------------------- | :--------------------------------------------------------------------- | :------- |
| [0001](0001-crdt-yjs-over-ot.md)                          | Use Yjs CRDT + Hocuspocus over Operational Transformation              | Accepted |
| [0002](0002-isolated-docker-sandbox-runner.md)            | Isolate Code Execution in a Separate Docker Runner Service             | Accepted |
| [0003](0003-mongodb-storage-and-replay-compaction.md)     | MongoDB Atlas Schema, Hidden-Test Split & Crash-Safe Replay Compaction | Accepted |
| [0004](0004-single-origin-azure-vm-hosting.md)            | Single-Origin Caddy TLS Hosting on a 1 GiB Azure VM                    | Accepted |
| [0005](0005-auth-sessions-and-hash-only-share-links.md)   | Passwordless OAuth Sessions, Guest Isolation & Hash-Only Share Links   | Accepted |
| [0006](0006-rate-limiting-and-concurrency-guards.md)      | Multi-Tier Rate Limiting, Run Queue & Concurrency Guards               | Accepted |
| [0007](0007-zero-dep-observability-and-off-vm-backups.md) | Zero-Dependency Sentry Envelope Relay & Off-VM AES-256-GCM Backups     | Accepted |
