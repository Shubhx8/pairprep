# ADR 0004: Single-Origin Caddy TLS Hosting on a 1 GiB Azure VM

- **Status:** Accepted
- **Date:** 2026-12

## Context

PairPrep must stay within student-credit / zero-extra-cost limits on a single Azure `Standard B2ats v2` VM (`891 MiB` usable RAM, `2 GiB` swap) while serving secure `httpOnly` sessions, WebSockets (`/sync`, `/socket.io`), and a strict CSP (`Observatory A+`).

## Decision

Place **Caddy (`caddy:alpine`)** in front of both static `/srv/web` assets and `infra-api-1:3000` on one HTTPS origin. Caddy owns canonical security headers (stripping duplicate Express/Helmet headers), enforces `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` on `/r/*`, `/s/*`, `/dashboard*`, `/problems*`, and `/admin*`, scopes `SAMEORIGIN` CSP strictly to `/landing-page/*`, and uses `try_files {path} /index.html` for SPA fallback. API uses `--max-old-space-size=384` and `stop_grace_period: 15s`.

## Alternatives Considered

- **Split static CDN + separate API origin:** Complicates `SameSite=Lax` cookies, CORS preflights, and WebSocket origin checks.
- **Nginx + manual Certbot:** More config and renewal boilerplate than Caddy's automatic HTTPS.

## Consequences

- Zero CORS friction for session cookies and WSS on port `:443`.
- Consistently scores **Mozilla HTTP Observatory v2 Grade `A+` (`110`, `12/12`)**.
- Single-VM topology cannot offer multi-AZ HA; graceful restart (`stop_grace_period: 15s`), automated rollback (`QA-5`), and daily off-VM backups (`OPS-1`) mitigate downtime and data loss.
