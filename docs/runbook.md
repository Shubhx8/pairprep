# PairPrep Operations Runbook

Production procedures for the deployed single-VM stack (`infra/docker-compose.prod.yml`, Caddy, MongoDB Atlas, GitHub Actions CI/CD, and off-VM backups).

> **Note:** Real host IPs, SSH keys, DSNs, emails, and credentials are intentionally omitted. Replace `<PLACEHOLDER>` tokens from your secure password manager.

---

## 1. Deploy

Production deploys are automated exclusively by **`.github/workflows/ci.yml`** on every merge to `main`:

1. `Secret Scan (gitleaks)`, `Sandbox Escape & Abuse Suite`, `Lint, Typecheck, Test & Build`, and `End-to-End Tests (Playwright)` must all pass.
2. `Build Container & Deploy to Azure VM` pushes SHA-tagged `pairprep-server` and `pairprep-runner` images to GHCR, uploads the prebuilt web bundle to `/opt/pairprep/releases/<sha>`, pulls images on the VM, restarts Compose, and polls `GET /healthz` (`12 × 5s = 60s`).
3. Verify post-deploy health:
   ```bash
   curl -sS https://<DOMAIN>/healthz
   ```
   Expect HTTP `200`, matching `"gitSha"`, `"db": "ok"`, `"sandbox": "ok"`, and `queue: { active: 0, waiting: 0 }`.
4. **Deprecated script:** Do **not** run `infra/deploy.sh` — it is marked deprecated and only restarts `api` (missing `runner` and `WEB_DIR`).
5. **Release directory pruning:** Periodically keep only the **last 5** web bundles under `/opt/pairprep/releases/` so the VM disk stays clean (never delete the directory currently referenced by `WEB_DIR`).

---

## 2. Rollback

- **Automatic rollback (`rollback_handler()` in `.github/workflows/ci.yml`):** If a deploy fails health check, the script captures `ORIG_EXIT`, disables `trap - EXIT ERR` and `set +e`, restores `PREV_IMAGE`, `PREV_RUNNER_IMAGE`, and `WEB_DIR`, runs a bounded 6-attempt `/healthz` verification loop, and exits with `ORIG_EXIT`.
- **Manual rollback to a known-good `<PREV_SHA>`:**
  ```bash
  ssh -i <VM_SSH_KEY> <VM_USER>@<VM_HOST>
  cd /opt/pairprep
  export SERVER_IMAGE=ghcr.io/<OWNER>/pairprep-server:<PREV_SHA>
  export RUNNER_IMAGE=ghcr.io/<OWNER>/pairprep-runner:<PREV_SHA>
  export WEB_DIR=/opt/pairprep/releases/<PREV_SHA>
  docker compose -f infra/docker-compose.prod.yml up -d api runner caddy
  curl -sf https://<DOMAIN>/healthz
  ```
- **Live rollback rehearsal timing:** _Pending operator drill._

---

## 3. Daily Off-VM Backups & Restore (`OPS-1` / `OPS-4`)

### 3.1 Automated Backup (`.github/workflows/backup-db.yml`)

- Runs daily at **`02:00 UTC`** (and on `workflow_dispatch`) on GitHub Actions `ubuntu-latest` (`0 MiB` RAM impact on the Azure VM).
- Uses digest-pinned `mongo:7.0.16@sha256:c630c59342c1493d50345136df2af14a76b9e827dd5316bfabee07a0880a5f3a`.
- Adds runner IPv4 temporarily to MongoDB Atlas via Admin API v2 (`Accept: application/vnd.atlas.2023-01-01+json`, `deleteAfterDate: +15m` failsafe) and deletes it in an `if: always()` step using `$GITHUB_ENV` `RUNNER_IP`.
- Encrypts dump using `scripts/ops/backup-crypto.mjs` (streaming **AES-256-GCM**, PBKDF2-SHA256 `600k`, atomic rename) and uploads `.archive.gz.enc` + `.enc.sha256` to a private Cloudflare R2 / S3 bucket configured with a **30-day lifecycle expiry rule** (aligned with `OPS-4` data deletion).
- **Required GitHub Actions Secret names (never commit values):**
  - `BACKUP_MONGODB_URI` (least-privilege `read` user scoped to `pairprep`)
  - `BACKUP_ENCRYPTION_KEY` (`>= 16` chars; store an offline backup copy!)
  - `ATLAS_PROJECT_ID`, `ATLAS_PUBLIC_KEY`, `ATLAS_PRIVATE_KEY`
  - `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`
  - Optional: `BACKUP_S3_REGION` (defaults to `auto`), `SENTRY_DSN` (scrubbed failure alert)

### 3.2 Restore Drill (`scripts/ops/restore-backup.mjs`)

Always restore into an **isolated scratch database** — the script refuses `pairprep` / production hosts unless `--allow-prod-override` is explicitly passed, and always remaps namespaces (`--nsInclude="pairprep.*" --nsFrom="pairprep.*" --nsTo="<scratchDb>.*"`):

```bash
# Linux / macOS (or Windows with --use-docker when native mongorestore isn't installed)
BACKUP_ENCRYPTION_KEY="<SECRET>" node scripts/ops/restore-backup.mjs \
  --file ./pairprep-<STAMP>.archive.gz.enc \
  --target-uri "mongodb://127.0.0.1:27017/<scratch_db>" \
  --db-name <scratch_db> \
  --use-docker
```

The script verifies AES-256-GCM integrity, restores into `<scratch_db>`, asserts non-zero counts on `users`, `problems`, and `problem_tests`, decodes 1 sample room via `yjs`, and drops `<scratch_db>` + temp files in `finally`.

- **Live R2 backup & timed `< 1 hr` restore drill:** _Pending operator drill._

---

## 4. Sandbox Incident Response

1. **Sweep leftover sandbox containers:**
   ```bash
   docker ps -a --filter label=pairprep=sandbox
   docker ps -aq --filter label=pairprep=sandbox | xargs -r docker rm -f
   ```
2. **Check runner health & logs:**
   ```bash
   docker stats --no-stream infra-runner-1
   docker logs --tail=100 infra-runner-1
   ```
3. **Restart stuck runner:**
   ```bash
   docker compose -f infra/docker-compose.prod.yml restart runner
   ```
4. **Emergency kill-switch (keep editing/chat live):** Set `RUNNER_ENABLED=false` in `/opt/pairprep/.env` and restart `api`. `/healthz` stays `200` when `db: "ok"` and `RUNNER_ENABLED=false`.

---

## 5. Secret & Cookie Rotation

| Secret                      | Impact & Rotation Steps                                                                                                                                                                                                                                                                                      |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`SESSION_SECRET`**        | Immediately invalidates all active `pairprep.sid` and `pairprep.guest` sessions. **Coupling note:** if `LOG_HASH_SALT` is unset, `logger.ts` falls back to `SESSION_SECRET` for HMAC log hashing — set an explicit `LOG_HASH_SALT` before rotating `SESSION_SECRET` if you want log `userIdHash` continuity! |
| **`LOG_HASH_SALT`**         | Changes HMAC `userIdHash` in future structured logs (does not affect auth sessions).                                                                                                                                                                                                                         |
| **`RUNNER_SECRET`**         | Update identically in both `/opt/pairprep/.env` and `/opt/pairprep/runner.env`, then restart `api` and `runner` together.                                                                                                                                                                                    |
| **`BACKUP_ENCRYPTION_KEY`** | Update in GitHub Secrets + offline vault; keep the **old key** in your offline vault for `30 days` so existing backups remain decryptable until lifecycle expiry.                                                                                                                                            |
| **OAuth Client Secrets**    | Rotate in Google Cloud / GitHub Developer Settings, update `/opt/pairprep/.env`, restart `api`.                                                                                                                                                                                                              |
| **`SENTRY_DSN`**            | Update in `/opt/pairprep/.env` (and optional GitHub backup secret), restart `api`. Setting `SENTRY_DSN=` (blank) disables outbound Sentry sending safely without crashing boot.                                                                                                                              |
| **Atlas Admin API Keys**    | Rotate in Atlas Access Manager, update `ATLAS_PUBLIC_KEY` / `ATLAS_PRIVATE_KEY` in GitHub Secrets, run `backup-db.yml` via `workflow_dispatch`.                                                                                                                                                              |

---

## 6. Load, VM RAM, Rate Limits & Uptime Triage

1. **Check `/admin/metrics` FIRST before SSHing in:** The `Live since last restart (OBS-5)` panel shows `activeRooms`, `queue`, `sync/run/submit p95`, `httpRequests` (`4xx`/`5xx`/`429`), `RSS`, `heapUsed`, and host `MemAvailable` with zero SSH overhead.
2. **Sustained VM RAM `> 85%`:** SSH in and run `free -m`, `docker stats --no-stream infra-api-1 infra-runner-1 infra-caddy-1`, and `docker ps -aq --filter label=pairprep=sandbox | wc -l`.
3. **Graceful restart (`OPS-2`):** `infra-api-1` uses `stop_grace_period: 15s` so Node's `10s` drain completes cleanly (`1001` close frame triggers automatic client reconnect). Verify via `scripts/ops/verify-graceful-restart.mjs`.
   - **Live restart-during-typing drill (`<= 10 s` reconnect):** _Pending operator drill._
4. **Known rate limits / cooldowns:**
   - `10 rooms/user/hr` (`roomCreationLimiter`) — expected `429` if one account creates >10 rooms/hr.
   - Option B telemetry relay: `10/min/IP`, `30/hr` global, `100/day` global (`204` or `429` without affecting core app routes).
   - Sentry `X-Sentry-Rate-Limits`: category-aware cooldown pauses error envelopes without blocking app requests.
5. **UptimeRobot `503` triage:** `/healthz` returns `503` when `db === "down"` OR (`NODE_ENV === "production" && RUNNER_ENABLED && (sandbox === "degraded" || sandbox === "unavailable")`). Normal user executions report `sandbox: "busy"` and stay HTTP **`200`**.
   - **Live UptimeRobot 2-consecutive-fail email alert test:** _Pending operator drill._
   - **Live `SENTRY_DSN` probe event tagged with `GIT_SHA`:** _Pending operator drill._
6. **`events` retention (PRD §20.4):** Keep raw `events` aligned with the `90-day` retention policy (periodic aggregation/pruning planned separately from `T31` so `T24` replay markers remain intact).

---

## 7. Owner Account Moderation (`SEC-7`)

- **Promote the initial owner account (dry-run by default):**
  ```bash
  MONGODB_URI="<PROD_URI>" node scripts/ops/set-owner-admin.mjs \
    --email <OWNER_EMAIL> --role owner-admin
  # Re-run with --confirm after verifying matched user
  ```
- **Disable / re-enable accounts:** Use **`/admin/metrics`** (User Status panel) or `PATCH /api/v1/admin/users/:userId/status` (`{ disabled: true, reason? }`). Disabling idempotently purges Mongo `sessions`, disconnects Socket.IO sockets (`session:revoked`), and closes Hocuspocus Yjs connections with fatal code `4003` (client stops auto-reconnect immediately).
- **Owner-admin self-disable guard:** Returns `400 CANNOT_DISABLE_SELF` (button disabled in UI).
