# ADR 0007: Zero-Dependency Sentry Envelope Relay & Off-VM AES-256-GCM Backups

- **Status:** Accepted
- **Date:** 2026-12

## Context

Production observability (`OBS-2`) and daily encrypted backups (`OPS-1`) had to stay within the `891 MiB` usable-RAM Azure VM budget, preserve Observatory **`A+` (`110`, `12/12`)**, keep `npm audit --omit=dev` at **`0` vulnerabilities**, and avoid leaving MongoDB Atlas `0.0.0.0/0` open.

## Decision

1. **Rejected `@sentry/node@11.10.0`** during the `T29` Early Gate after benchmarking **`+45.93 MiB` RSS overhead** and `2` transitive `glob`/`minimatch` audit advisories. Replaced with a **zero-dependency Sentry v7 Envelope HTTP sender** (`apps/server/src/observability/sentry.ts`, `+0.50 MiB` marginal RSS, category-aware `X-Sentry-Rate-Limits` cooldown, mandatory HTTPS DSN in production).
2. **Option B same-origin browser error relay** (`POST /api/v1/telemetry/client-error`) — keeps zero third-party JS SDKs and zero external `connect-src` CSP relaxations.
3. **Off-VM daily backups** (`.github/workflows/backup-db.yml` on `ubuntu-latest`, `0 MiB` VM impact) using digest-pinned `mongo:7.0.16@sha256:c630c59342c1493d50345136df2af14a76b9e827dd5316bfabee07a0880a5f3a`, ephemeral Atlas Admin API v2 IP allowlist (`deleteAfterDate: +15m` failsafe + `if: always()` `DELETE`), and **streaming AES-256-GCM** (`scripts/ops/backup-crypto.mjs`, PBKDF2-SHA256 `600k`, atomic temp-file rename) uploaded to a private R2/S3 bucket with `30-day` lifecycle expiry.

## Alternatives Considered

- **Official `@sentry/node` + `@sentry/browser`:** Exceeded RSS comfort margin, added audit findings, and required CSP `connect-src` expansion.
- **VM-side cron `mongodump` + `openssl -aes-256-cbc`:** Risks OOM spikes on `891 MiB` RAM; CBC is unauthenticated and inconsistent across Linux vs Windows.

## Consequences

- `0` new npm runtime dependencies and `0` prod audit vulnerabilities.
- `1`-bit tampered or wrong-key backup archives fail `decipher.final()` cleanly with zero leaked output.
- Off-VM backups require one-time provisioning of Cloudflare R2 + Atlas Admin API secrets before running the scheduled workflow.
