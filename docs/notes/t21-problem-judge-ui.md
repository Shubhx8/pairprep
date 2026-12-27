# Task 21 (T21) — 3-Column Problem Hub, Streak Calendar, In-Room Problem Panel, Custom Problems & Judge Results UI

## Summary
- **Branch:** `task/T21-problem-judge-ui` (baseline `a80a9bbaeb1875d82d487e4c3dab282c0bb6b47a`)
- **PRD IDs:** `INT-4`, `INT-5`, `INT-6`, `PB-2`, `PB-4`, `UIX-13`
- **New npm dependencies:** `0`

## Key Engineering Decisions
1. **3-Column Shell & Lazy Bundle Isolation:**
   - `AuthenticatedShell` lives strictly inside lazy route chunks (`ProblemsPage`, `DashboardPage`), keeping `App Entry JS` flat.
   - All `@pairprep/shared/problems` and `@pairprep/shared/submissions` imports inside `apps/web/src/` use `import type` only so Zod runtime schemas never enter the browser entry or room shell chunks.
   - `ProblemPanel`, `ProblemPickerModal`, `CustomProblemForm`, `JudgeResultsView`, `ProblemPreviewDrawer`, and `safeMarkdown` are lazy-loaded.
2. **Real Streak & Activity Calendar (`GET /api/v1/me/activity`):**
   - Aggregates strictly from real MongoDB `submissions` (`ts`, `verdictSummary`, `problemId` — never `hiddenDetails`) and `room_members` (`joinedAt`) using the compound index `{ userId: 1, ts: -1 }`.
   - Timezone-aware local day bucketing via `Intl.DateTimeFormat("en-US", { timeZone: tz })`; defaults omitted `tz` to `"UTC"` and rejects invalid IANA zones with `400 VALIDATION_ERROR`.
   - Streak query window covers both the 400-day lookback and the requested `month` bounds with a ±2-day UTC offset buffer.
   - Grace window keeps `currentStreak` alive when yesterday is active even before today's first session.
3. **Room-Scoped Problem API (`GET /api/v1/rooms/:slug/problem`) & Safe Hot-Doc Swap (`PATCH /api/v1/rooms/:slug/problem`):**
   - `GET /api/v1/problems/:idOrSlug` stays `requireUser` + owner-scoped; `GET /api/v1/rooms/:slug/problem` uses `requirePrincipal` + `requireMember` + `Cache-Control: no-store` so guest candidates and signed-in candidates can read an interviewer's attached private `PB-4` problem without opening private problems to non-members or reading `problem_tests`.
   - `PATCH /api/v1/rooms/:slug/problem` updates cold rooms (`seq: 0` snapshot when 0 updates exist, or append-only `system:problem_change` update + snapshot) AND hot in-RAM Hocuspocus `Y.Doc`s (with explicit `queueUpdate("system:problem_change")` + `flushRoom(roomId, true)`, guarded in `hocuspocus.ts` `onChange` via `data.transactionOrigin === "server:problem_change"` so RAM and MongoDB never diverge and user edits are never overwritten).
4. **Custom Problems (`PB-4`) UTF-8 Enforcement:**
   - Route-scoped `app.post("/api/v1/problems", express.json({ limit: "256kb", inflate: false }))` registered before global `100kb` parser.
   - Explicit `Buffer.byteLength(..., "utf8")` checks (statement `<= 16 KiB`, constraints `<= 4 KiB`, starter code `<= 8 KiB`, test field `<= 16 KiB`, combined `<= 128 KiB`, `>= 1` visible sample test, max `20`/user, `20/hr` rate limit).
   - Collision-safe random-suffix slug generation (`E11000` retry up to 3x) with compensating deletion if `problem_tests` write fails.
5. **XSS-Safe Markdown & Strict `INT-5` UI Separation:**
   - `safeMarkdown.tsx` renders pure React JSX elements (zero `dangerouslySetInnerHTML`, zero `innerHTML`, strict `http:`/`https:` link allowlist).
   - `JudgeResultsView.tsx` renders locked hidden-test rows (icon, verdict, `timeMs` only) for candidates and practice rooms, and expandable hidden I/O labeled `"Hidden from candidate"` strictly for interviewers.
6. **Dark-Mode Remote Edit Contrast Fix:**
   - `useLiveChangeIndicators.ts` emits `0.13` alpha on dark polarity (keeping Python comments `>= 4.5:1`) and `0.24` alpha strictly on the 5 light theme selectors.

## Interview Prep Talking Points
- Why room-scoped `GET /rooms/:slug/problem` exists alongside `GET /problems/:idOrSlug`.
- Why `PATCH /rooms/:slug/problem` handles BOTH cold snapshots and hot in-RAM `Y.Doc` updates without calling `deleteByRoom` behind an active `Y.Doc`.
- How `Buffer.byteLength` stops multi-byte UTF-8 payloads (e.g., emojis/CJK) from slipping past JS `.length` checks.
- How `select: false` on `hiddenDetails`, strict Zod allowlist DTOs, per-socket fanout, and locked candidate rows enforce defense-in-depth `INT-5` confidentiality.
