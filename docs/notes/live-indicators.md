# T13 — Live Change Indicators (`LIVE-1`–`LIVE-8`)

## What Changed

Client-side live collaboration indicators in `apps/web` (plus shared Okabe-Ito palette helpers in `packages/shared`), requiring **0 new npm dependencies**, **0 server protocol changes**, **0 MongoDB queries**, and **0 infrastructure/env changes**.

1. **Color-blind-safe palette & WCAG AA contrast (`packages/shared/src/index.ts`):**
   - Updated `PARTICIPANT_PALETTE` to Okabe-Ito (`#0072B2`, `#009E73`, `#E69F00`, `#CC79A7`, `#56B4E9`, `#D55E00`).
   - Added `getParticipantColor(identifier)` (stable 32-bit hash matching `presenceTracker.ts`) and `getReadableForeground(bgHex)` (`#090d16` or `#ffffff`). Every palette color now meets **`>= 5.0:1`** contrast (`5.02:1`–`8.63:1`), replacing the previous hardcoded `#ffffff` text (`2.15:1`–`4.23:1`).

2. **Stable binding, `lastEditAt`, and active/idle cursor flags (`apps/web/src/hooks/useMonacoBinding.ts`, `RoomPage.tsx`):**
   - Fixed a latent leak where `RoomPage.tsx` computed `user.color` from `members.findIndex(...)` and `useMonacoBinding.ts` recreated `MonacoBinding` whenever `user.name`/`user.color` changed (`y-monaco@0.1.6` never disposes `onDidChangeCursorSelection`). Awareness `user` (`{ name, color, memberId }`) now publishes in a separate `useEffect`, and color hashes `memberId || id`.
   - Added `200 ms`-throttled `lastEditAt` awareness publishing (leading + trailing) on genuine local edits (`tx.local && tx.origin === activeBinding`).
   - Controlled cursor flag active/idle (`3 s`) visibility inside the rAF-batched `<style data-pairprep-awareness="true">` sheet instead of mutating Monaco's recycled decoration DOM nodes.

3. **Live indicators engine (`apps/web/src/hooks/useLiveChangeIndicators.ts`, `liveIndicators.css`, `liveIndicatorHelpers.ts`):**
   - **`LIVE-1` Remote edit highlight:** Per-entry `editor.createDecorationsCollection()` (so new edits never restart CSS fade animations on earlier decorations), capped at 100 active entries, `2 s` fade cleared within `<= 2.05 s`, neutral `#8190a6` + `"Someone"` (`?`) fallback for departed peers. Pure deletes skip flash highlights.
   - **`LIVE-3` Typing indicator:** Receiver-clock tracking of remote `lastEditAt` changes (immune to cross-laptop clock skew), cleared `2 s` after the last edit. Displayed in both `MembersPanel` (per-row `"Typing…"` + summary line) and `ChatPanel` footer.
   - **`LIVE-4` Gutter marker:** Enabled `glyphMargin: true` explicitly in `CodeEditor.tsx`; renders colored bar + initial (`3 s` TTL, capped at 50 lines).
   - **`LIVE-5` Off-screen activity cue:** `OffscreenActivityCue.tsx` top/bottom edge button showing arrow, initial, author, and line number; click calls `revealLineInCenter`, never auto-scrolls.
   - **`LIVE-6` Never disturb the typist:** Snapshots `{ topVisibleLine, prevScrollTop, preAnchorTop }` in `beforeTransaction`, computes line deltas strictly above the viewport in `ytext.observe`, and compensates `scrollTop` in `afterTransaction` using `editor.getTopForLineNumber(...)` delta (word-wrap safe).
   - **`LIVE-7` Calm & accessible:** `prefers-reduced-motion: reduce` switches to static non-animated `.pairprep-remote-edit--static` (`2 s` JS timer, unaffected by global `0.01ms` animation rule); compact `aria-pressed` header toggle persisted in `localStorage` (`pairprep:live-highlights`, default `true`); `aria-live="polite"` sr-only announcer throttled to `<= 1` per `5 s` (no `role="status"` so `getByRole("status")` remains uniquely bound to `SyncStatusIndicator`).
   - **`LIVE-8` Bulk changes:** Inserts totaling `> 20` lines per author in a transaction show a single dismissible `BulkEditNotice.tsx` (`"<name> pasted N lines"` with `Jump` button) instead of flashing the range.

## Real Bugs Caught & Fixed During Implementation
1. **`event.changes.added` is empty for `Y.Text` inserts in `yjs@13.6.33`:** Replaced with `Y.createRelativePositionFromTypeIndex(ytext, offset).item?.client` (with divide-and-conquer splitting across merged multi-peer inserts).
2. **`Y.applyUpdate` nests `doc.transact` calls (`before -> before -> observe -> after -> after`):** Keyed transaction accumulators by `Map<Y.Transaction, TxAccum>` so inner transactions never wipe the outer transaction's scroll snapshot or pending inserts.
3. **`hasInitialSyncRef` effect order:** Combined session reset + latch into one check so `isSynced=true` on mount isn't immediately reset to `false`.
4. **Trailing newline off-by-one:** `"a\nb\nc\n"` ends at `(line 4, col 1)`; excluded untouched trailing line from gutter markers and `aria-live` announcements (`"lines 1 to 3"`).
5. **Multiple `role="status"` collisions:** Removed `role="status"` from the sr-only announcer and `BulkEditNotice` while preserving `aria-live="polite"`.

## Trade-offs & Decisions
- **Per-entry `createDecorationsCollection()` vs. single collection:** Slightly more lightweight handle objects (capped at 100), zero animation restarts when peers type rapidly.
- **Receiver-clock typing vs. sender timestamp comparison:** Prevents skew bugs between laptops while still honoring `lastEditAt` in awareness (initial snapshot only activates if `|now - lastEditAt|` is fresh).
- **Local `localStorage` toggle until T14/T15:** Avoids prematurely building the Settings Drawer / `/api/v1/me/settings` endpoint before T14.
- **Skipped pure-delete flashes:** Yjs `deleteSet` identifies the deleted item's *original author*, not who deleted it; skipping prevents blaming the wrong person while keeping `LIVE-6` scroll anchoring intact.

## Verification Results (`task/T13-live-indicators`)
- `npm run format:check` → exit `0`
- `npm run lint` → exit `0`
- `npm run typecheck` → exit `0`
- `npm run build` → exit `0` (`CollaborativeEditor` chunk `32.09 kB` / `11.19 kB` gzip)
- New T13 Vitest suites (`liveIndicatorHelpers`, `useLiveChangeIndicators`, `useMonacoBinding`) → **3/3 consecutive runs passed (25/25 each)**
- Full `npm run test` (real MongoDB) → **107/108 files, 1,096/1,097 passed**; 1 pre-existing server test (`backpressureRecovery.test.ts`) hit 5s timeout under parallel CPU load and passed standalone (**2/2 in 4.52s**)
- `npx playwright test test/e2e/live-indicators.spec.ts --repeat-each=3` → **9/9 passed (2.8m)**
- Full `npm run test:e2e` → **31 passed, 1 skipped (pre-existing), 0 failed (3.5m)**

## Interview Talking Points
- Why `Y.Text` attribution requires `RelativePosition.item.client` rather than `event.changes.added`, and how nested `Y.applyUpdate` transactions break naive single-variable `beforeTransaction`/`afterTransaction` state.
- How receiver-clock awareness tracking prevents clock skew in distributed typing indicators and why `getTopForLineNumber` pixel deltas beat `lineHeight * delta` under word wrap.
- How `y-monaco`'s `onDidChangeCursorSelection` leak motivated separating awareness metadata updates from the `MonacoBinding` lifecycle and hashing `memberId` instead of array index.
