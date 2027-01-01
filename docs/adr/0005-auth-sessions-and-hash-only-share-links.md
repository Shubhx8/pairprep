# ADR 0005: Passwordless OAuth Sessions, Guest Isolation & Hash-Only Share Links

- **Status:** Accepted
- **Date:** 2026-12

## Context

PairPrep handles authenticated users, frictionless room guests, and public read-only interview summary share links (`/s/:token`) without storing passwords or leaking MongoDB `ObjectId`s/emails.

## Decision

1. Authenticate signed-in users via Google/GitHub OAuth 2.0 + `connect-mongo` **`pairprep.sid`** (`httpOnly`, `SameSite=Lax`, `7d` rolling).
2. Issue single-room **`pairprep.guest`** cookies backed by `guests` documents with a `7d` TTL index; guests cannot create rooms or delete accounts.
3. Store only **SHA-256 `shareTokenHash`** on `scorecards` for revocable share links; return `404` immediately on invalid/revoked `?share=` tokens (never falling through to `401`/`403`).
4. Deterministically remap human actor IDs to opaque **`author-1`, `author-2`, ...** across `?share=` responses (`summary`, `replay`, and `authorship`) while preserving `__system__` (`Starter`).

## Alternatives Considered

- **JWTs in `localStorage`:** Harder to revoke immediately on logout or `SEC-7` account disable and exposed to XSS.
- **Plaintext share tokens in DB:** A DB read leak would expose every active interview summary.

## Consequences

- Zero password storage or credential-stuffing surface.
- Instant session revocation on `DELETE /api/v1/me` and `PATCH /api/v1/admin/users/:userId/status`.
- Guest counts in a `30d` metrics window reflect only retained (`<= 7d`) guest records — disclosed honestly in the UI.
