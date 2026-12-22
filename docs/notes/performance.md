# PairPrep Performance, Bundle Budget, Latency & Accessibility Report (T16)

Measured on branch `task/T16-polish` against the production Vite build (`apps/web/dist`) and full local stack (`apps/server` + MongoDB `7.0` + Chromium).

## 1. Bundle Budget (`npm run perf:budget`)

Measured with `node scripts/check-bundle-budget.mjs` (`1 KiB = 1024 B`):

| Metric | Raw Size | Gzip Size | CI Budget Cap | Status |
| :--- | ---: | ---: | ---: | :--- |
| App Entry JS (`index` + `react-vendor`) | `351.34 KiB` | `108.69 KiB` | `<= 380 KiB` | PASS |
| Landing Delta JS | `211.62 KiB` | `69.12 KiB` | `<= 260 KiB` | PASS |
| Landing Total Initial JS | `562.96 KiB` | `177.81 KiB` | `<= 640 KiB` | PASS |
| Room Non-Editor JS (incl. `yjs`/UI) | `438.23 KiB` | `126.85 KiB` | `<= 480 KiB` | PASS |
| App CSS (excl. Monaco/fonts) | `97.59 KiB` | `17.80 KiB` | `<= 120 KiB` | PASS |

### Lazy-Only Chunks & Self-Hosted Fonts (Excluded from Initial App Budget)

| Asset Group | Raw Size | Gzip Size | Loading Trigger |
| :--- | ---: | ---: | :--- |
| Monaco + Worker + Codicon | `3087.06 KiB` | `819.37 KiB` | Room route only (`CollaborativeEditor` lazy chunk) |
| `monaco-vim` | `197.02 KiB` | `62.04 KiB` | Dynamic `import("monaco-vim")` only when `keymap === "vim"` |
| Self-hosted `@fontsource/*` files | `773.85 KiB` | `774.24 KiB` | Selected font family only (`0` unselected `.woff2` requests) |

## 2. `main` (`dbeedef`) vs. `T16` Lazy Isolation Comparison

- **Before T16 (`main` `dbeedef`):** Rollup placed `@rollup/plugin-commonjs` helpers, `vite/preload-helper`, and shared `yjs`/`lib0` modules inside the `monaco-editor` manual chunk, causing `dist/index.html` to emit `<link rel="modulepreload" href="/assets/monaco-editor-*.js">` and `monaco-editor-*.css` across initial routes (`/` Landing, `/dashboard`, and the `RoomPage` shell).
- **After T16 (`task/T16-polish`):** Isolating `commonjsHelpers`, `vite/preload-helper`, and `react`/`react-dom`/`scheduler` into `react-vendor`, `yjs`/`lib0`/`@hocuspocus` into `yjs-sync`, and `monaco-vim` into its own lazy chunk completely eliminated `monaco-editor`, `monaco-vim`, and `editor.worker` from `dist/index.html` and from static closures of `landing`, `login`, `DashboardPage`, and `RoomPage`.
- Verified by `check-bundle-budget.mjs`: `Lazy Isolation Check: PASS (0 Monaco/Vim imports in index, landing, login, dashboard, or RoomPage shell)`.

## 3. Built-Dist Google Lighthouse (`node scripts/run-lighthouse.mjs`)

Audited against the served `apps/web/dist` production build proxied to `apps/server` (authenticated via `--extra-headers` for `/dashboard` and `/r/:slug`, default Lighthouse mobile throttling):

| Route | Performance | Accessibility | Best Practices | CLS | FCP | LCP | TTI |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Landing (`/`) | `88` | `100` | `96` | `0` | `2182 ms` | `2521 ms` | `4438 ms` |
| Dashboard (`/dashboard`) | `100` | `100` | `100` | `0` | `905 ms` | `905 ms` | `2096 ms` |
| Room (`/r/:slug`) | `79` | `96` | `88` | `0` | `914 ms` | `914 ms` | `8841 ms` |

Note on `/r/:slug` TTI: the room shell and `<EditorLoadingSkeleton />` render at `~0.9 s` (`FCP/LCP = 914 ms`, `CLS = 0`), while `TTI` reflects full main-thread boot of the lazy `monaco-editor` + web worker chunk (`3087.06 KiB`) under Lighthouse's simulated mobile CPU throttling.

Best Practices audit deductions (confirmed non-bugs):

- **Landing (`BP = 96`):** Only `errors-in-console` triggered by the expected unauthenticated `401 Unauthorized` response from `GET /api/v1/me` on initial anonymous page load.
- **Room (`BP = 88`):** Only `paste-preventing-inputs` (Monaco Editor's internal hidden `textarea.inputarea` handles clipboard paste via custom JS) and `valid-source-maps` (production source maps are intentionally omitted on `monaco-editor-*.js`).

## 4. Runtime Performance & 6-Participant Concurrency (`test/e2e/perf-and-a11y.spec.ts`)

- **Cold-cache room interactive (with deterministic `CollaborativeEditor` chunk gate verifying `editor-loading-fallback` renders before Monaco mounts):** `813 ms`
- **Layout stability (`PerformanceObserver` `layout-shift`):** `< 0.1` on `/`, `/dashboard`, and `/r/:slug` (`0.0190` on `/r/:slug`)
- **6-Participant concurrent editing latency** (`1` Chromium Playwright editor + `5` concurrent headless `HocuspocusProvider` peers pushing periodic remote Yjs edits and awareness updates; `3` warmup + `30` measured keystrokes):
  - `keydown -> modelCommit` (DOM `.view-lines` commit): `P50 = 12.3 ms`, `P95 = 14.6 ms`, `Max = 15.30 ms` (target `< 50 ms` P95)
  - `keydown -> rAF paint`: `P50 = 26.4 ms`, `P95 = 29.7 ms`, `Max = 31.60 ms` (target `< 50 ms` P95)

## 5. WCAG 2.1 AA Automated Audits (`@axe-core/playwright`)

Zero violations (`violations = []`) with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` across:

- Landing (`/`)
- Dashboard (`/dashboard`)
- Collaborative Room (`/r/:slug`)
- Open Settings Drawer (`SettingsDrawer`)
- Open Command Palette (`CommandPalette`)

Real issues caught and fixed during T16 axe-core & visual verification:

- Resolved circular CSS custom property declarations (`--primary: var(--color-primary)`, `--destructive`, `--ring`) in dark polarity inside `apps/web/src/marketing/marketing.css`, plus cursor pill foreground contrast in `landing.tsx` and `auth.tsx`.
- Fixed `Members` and `Chat` header toggles (`label-content-name-mismatch` via `sr-only` accessible text), paired `aria-controls` with `id="members-panel"` / `id="chat-panel"`, added `role="img"` on online avatar indicator dots, switched destructive outline buttons/errors to `--destructive-text`, removed invalid `role="badge"`, and restored `<kbd>` contrast in `TerminalConsole`.
