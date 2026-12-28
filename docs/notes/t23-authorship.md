# T23 — Authorship Attribution Engine, Tooltip, Legend & Breakdown

## Summary
Implements PRD `ATTR-1`–`ATTR-5`, `ATTR-7`, and `ATTR-8` on branch `task/T23-authorship` from `main` (`04596bb`) with **0 new npm dependencies**.

## Architecture & Security Proof (`ATTR-1`)
- **Root cause of legacy `"Conflicting Yjs clientId claim detected"` warnings:** In `@hocuspocus/server@4.7.1` (`hocuspocus-server.esm.js:1543`), `onAwarenessUpdate`'s `data.states` contains **every connected participant's awareness state in the room**, not just the sender.
- **Fix across `hocuspocus.ts` & `yjsFrameInspector.ts`:**
  1. `onAwarenessUpdate` no longer iterates `data.states` — inspects only `data.added` and never overwrites a `clientId` owned by another `actorId`.
  2. `beforeHandleMessage` decodes raw Hocuspocus sync frames (`SyncStep2` and `Update`) via pure TypeScript `extractYjsSyncUpdate()` and validates ALL advancing `clientId`s (`meta.to[cid] > serverSV[cid]`) in two phases strictly before `receiver.apply()`. Any conflict (including `SYSTEM_ACTOR_ID`) logs `event: "attr_forgery_attempt"`, calls `webSocket.close(4003, "authorship_client_id_conflict")`, and throws `AuthorshipForgeryError` — closing ONLY the offending socket while leaving the server, `Y.Doc`, `client_map`, and peers untouched.
  3. `onChange` persists only newly reserved `clientId`s (never historical `meta.from`) and emits `authorship:author_joined` when `isNew === true`.
- **Explicit `SYSTEM_ACTOR_ID` (`"__system__"`) wiring:** Registered on room creation (`POST /api/v1/rooms`), `PATCH /:slug/problem` resets (hot `liveDoc` and cold `ydoc`/`nextDoc`), and `onLoadDocument` (`data.document.clientID`). `GET /api/v1/rooms/:slug/authorship` includes `{ [cid]: "__system__" }` in `clientMap` while omitting `"__system__"` from `authors[]`.

## Shared Split, Lazy Boundary & Bundle Numbers
- `@pairprep/shared/authorship` (zero runtime Zod): `SYSTEM_ACTOR_ID`, `UNKNOWN_ACTOR_ID`, `computeContributionBreakdown()`, `computeLineAuthors()`, `computeLargestRemainderPcts()`, `buildAuthorLabelSuffixes()` (reusing `buildDisplayNameLabels()` from `@pairprep/shared/follow`).
- `@pairprep/shared/authorship/schemas` (server-only `.strict()` Zod).
- `UserEditorSettingsSchema.showAuthors` (default `false`, `USER_SETTINGS_VERSION = 1`); guests persist automatically through `useUserSettings`'s existing `localStorage` path.
- **Lazy `AuthorshipLayer.tsx` (`14.50 kB`, gzip `5.74 kB`):** Mounted inside `<Suspense fallback={null}>` ONLY when `showAuthors === true`, removing all eager imports of `useAuthorship`, `AuthorshipLegend`, and `@pairprep/shared/authorship` from `CollaborativeEditor.tsx` and `RoomPage.tsx`.
- **Final `perf:budget`:**
  - `App Entry JS`: `356.11 KiB` (cap `<= 380 KiB`)
  - `Room Non-Editor JS`: **`466.68 KiB`** (reclaimed `-10.30 KiB` from `476.98 KiB`; **`13.32 KiB` free** under `480 KiB`)
  - `App CSS`: `111.44 KiB` (cap `<= 120 KiB`)
  - `Lazy Isolation Check`: `PASS`

## GitHub-Blame UI Polish
- Subtle `0.08` (dark) / `0.12` (light) text tints; untinted `Starter` (`SYSTEM_ACTOR_ID`) lines; live-edit background fills suppressed when `showAuthors === true` (keeping the crisp `1.5px` underline flash).
- Block-grouped left gutters: circular initial badge on the first line of each contiguous block, continuous `2px` vertical accent rail on subsequent lines, dashed accent indicator for mixed-author lines.
- Compact single-row `AuthorshipLegend` with `5px` rounded stacked proportional share bar, all room participants visible immediately (`Sam #2` at `0.0%`), and single-line `ATTR-7` note.
- Fixed-cap `max-w-[170px] truncate` keyboard caret readout pill in `EditorStatusBar` (zero layout jitter).
- Share-ready `AuthoredCodeView.tsx` with `6px` stacked bar, pill breakdown, and block-grouped gutter for `T25` reuse.
