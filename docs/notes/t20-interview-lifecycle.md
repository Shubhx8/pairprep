# T20 — Interview Mode Lifecycle, Lobby, Server Timer, Locking & `UIX-9` Autocomplete

## What We Built
- **Shared subpath contracts (`@pairprep/shared/interview`)**: Isolated strict Zod schemas (`InterviewReadyRequestSchema`, `InterviewTimerActionSchema`, `InterviewSettingsPatchSchema`, `TimerSyncPayloadSchema`) and pure drift-free timer helpers (`computeRemainingMs`, `formatTimerLabel`) without bloating `packages/shared/src/index.ts`.
- **Typed Room Settings & Timer State (`apps/server/src/models/rooms.ts`)**: Replaced `settings: Mixed` with a typed subdocument schema (`autocompleteEnabled`, `candidateCanEdit`, `candidateReady`) so dot-path `$set` never fails on `null`, and added optional `timerState`, `timerEndsAt`, `timerRemainingMs`, `timerPausedAt` with a partial recovery index covering only running live interviews.
- **Strict `INT-1` Role & Cap Enforcement (`roomMemberRepo.ts`, `routes/rooms.ts`, `routes/runs.ts`)**:
  - Interview creator gets `role: "interviewer"` (`ownerId === user.id`); first joiner gets `role: "candidate"`; 3rd+ joiner gets `409 INTERVIEW_ROOM_FULL` atomically under `roomMutationBarrier`.
  - Attaching a `problemId` stores canonical `String(problem._id)` and atomically seeds `doc_snapshots` (`seq: 0`, `doc.getText("code")`) so simultaneous clients never duplicate starter code (`doc.destroy()` in `finally`).
  - Enabled `interviewer`/`candidate` on `POST /api/v1/rooms/:slug/run` (blocking candidate with `409 ROOM_NOT_LIVE` in lobby and `409 ROOM_CLOSED` after end).
  - Leaving or removing a candidate in `open` lobby resets `settings.candidateReady = false`.
- **Server-Authoritative Timer Engine (`interviewTimerService.ts`)**:
  - In-memory active map + `1 s` `.unref()` sweeper (`0` DB queries when idle), boot recovery strictly after `attachSocketServer()`, single-flight `endRoomAtomically(roomId, "manual" | "timer_expired")` reusing `outboxService` with `AlreadyEndedError` CAS protection, `deleteRoom()` cleanup hook, and graceful shutdown `stop()`.
  - Atomic `pause`/`resume`/`extend` guards prevent resurrecting expired timers (`409 TIMER_EXPIRED`) and cap total session duration at `14400 s` (4 h).
- **Dynamic Hocuspocus Locking (`syncRegistry.ts`, `hocuspocus.ts`)**: Recomputes `connection.readOnly` in place on already-connected candidate sockets when `candidateCanEdit` toggles (`< 1 s`, no reconnect required) and enforces it on connect.
- **Lazy Web UI (`CreateRoomDialog`, `InterviewLobby`, `InterviewTimerPill`, `CodeEditor`, `EditorStatusBar`, `RoomPage`)**:
  - Flipped `features.interviewMode = true`.
  - Lazy-loaded lobby & timer pill; `MM:SS` under 60 min and `HH:MM:SS` at `>= 60 min`; monotonic `serverNow` offset math; `aria-live="off"` on rapid ticks with milestone announcements at 5m/1m/0m.
  - `UIX-9` Monaco context key (`pairprepAutocompleteAllowed`) guards `Ctrl+Space` and `Shift+Ctrl+Space` cleanly while disabling suggestions/parameter hints strictly for the candidate and displaying `Autocomplete: On/Off` to both.

## Interview Talking Points
1. **Why not decrement a React timer counter?** Tab throttling and client clock skew drift timers by minutes. Storing `timerEndsAt` in MongoDB and sending `serverNow` lets every client compute `timerEndsAt - (Date.now() + serverOffsetMs)` within `<= 1 s`, surviving reloads and server restarts.
2. **Why `AlreadyEndedError` inside `outboxService`?** Manual `End` and timer expiry can fire in the same millisecond. Throwing a sentinel when the conditional `findOneAndUpdate({ status: { $in: ["open", "live"] } })` returns `null` marks the losing outbox intent `abandoned`, guaranteeing exactly one `session:end` event and immutable `endedAt`.
3. **Why enforce `candidateCanEdit` in `syncRegistry` instead of only Monaco `readOnly`?** Client-side `readOnly` is trivial to bypass in DevTools. Updating `connection.readOnly` on the server causes Hocuspocus `beforeHandleMessage` to drop candidate Yjs frames immediately without tearing down awareness.
