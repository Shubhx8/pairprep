# Task 22 (`T22`) — Follow Mode (`FM-1`, `FM-2`, `FM-3`)

## Summary
- **Zero persistence / zero new deps / zero Zod runtime bytes in frontend:**
  - `@pairprep/shared/follow` (`packages/shared/src/follow/index.ts`): pure constants and TypeScript interfaces only (`+0.00 KiB` Zod bytes in `apps/web`).
  - `@pairprep/shared/follow/schemas` (`packages/shared/src/follow/schemas.ts`): strict Zod `.strict()` schemas imported exclusively by `apps/server` and tests.
- **Canonical participant ID = `memberId` (principal `user.id` / `guestDoc.id`):** eliminated all `m.memberId || m.id` fallbacks in Follow Mode and `RoomPage.tsx` `awareness.user.memberId`.
- **Server (`apps/server/src/events/`):**
  - `followRateLimiter.ts`: bounded sliding-window rate limiter (`10/10s` per user, `60/10s` per IP, `maxEntries = 10_000`).
  - `followTracker.ts`: ephemeral in-memory map (`roomId -> followerSocketId -> FollowEntry`) with `0->1` / `1->0` multi-tab debouncing, socket-owned `stopFollow` (ignores client-supplied `targetMemberId`), and immediate empty-`roomId` Map pruning.
  - `presenceTracker.ts` + `roomEvents.ts`: caller presence gate, self-follow rejection, same-room online target check, single top-level `socket.once("disconnect")` guard (outside `room:join`), forced-kick synchronous hook, and `FM-3` `room:join` re-hydration to target Tab 2 / refreshed sockets. Allowed in `ended` read-only rooms (`requireWritable: false`).
- **Frontend (`apps/web/src/`):**
  - `useRoomFollow.ts`: single Socket.IO owner mounted once in `RoomPage.tsx`; direct `presence:status` offline exit (no `onlineMemberIds` reconnect race) + reconnect `follow:start` re-sync.
  - `useFollowMode.ts`: split into Effect A (mount publish + `100 ms` leading+trailing local awareness publisher) and Effect B (idle-zero-cost remote tracker + passive `wheel`/`touchmove`, `pointerdown`, `onKeyDown` ignoring pure modifiers & `Ctrl`/`Meta` shortcuts). Tracks `viewportTopLine` via `setScrollTop` and checks `cursorLine` against the *projected* visible range so reading-scrolls never snap back.
  - `MembersPanel.tsx`: left avatar+name block becomes a semantic `<button type="button" aria-pressed>` (zero nested interactive controls; right role/Kick/Ban menus remain siblings).
  - `EditorStatusBar.tsx`: `"Following <Name>"` + `Stop`, `"<Name> is following you"`, and polite `follow-notice` (`aria-live="polite"`, NO `role="status"` so `SyncStatusIndicator` remains uniquely bound to `role="status"`).

## Interview Talking Points
- Why avoid exiting on raw `onDidScrollChange`? Programmatic `ScrollType.Smooth` animations emit continuous scroll events lasting `200–400 ms` — listening strictly to real DOM user-input signals (`wheel`, `touchmove`, `pointerdown`, non-shortcut `keydown`) eliminates self-cancellation races cleanly.
- Why projected visible range? `editor.getVisibleRanges()` is stale immediately after calling `setScrollTop(..., Smooth)`. Computing `[clampedTop, clampedTop + visibleLineSpan - 1]` avoids false snap-backs to an older cursor line.
- Why split `@pairprep/shared/follow` vs `./schemas`? `packages/shared/package.json` lacks global `"sideEffects": false`; splitting pure TS/constants from Zod guarantees `+0 B` schema bloat in `App Entry JS` and `Room Non-Editor JS`.
