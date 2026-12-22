# PairPrep Design System

Canonical UI tokens, typography, icons, motion rules, and shared primitives for the PairPrep application (`UIX-11`, `UIX-13`).

## 1. Three-Layer Token Architecture

All authenticated workspace screens (`/dashboard`, `/r/:slug`) and shared UI primitives consume CSS variables defined in [tokens.css](../apps/web/src/styles/tokens.css) (`@theme`) rather than raw color palette classes (`bg-slate-*`, `bg-gray-*`, `text-white`).

| Layer | Examples | Purpose |
| --- | --- | --- |
| **Canvas & Surfaces** | `--bg-canvas`, `--bg-surface`, `--bg-surface-subtle`, `--bg-surface-hover`, `--overlay` | Hierarchical pane elevation (`0dp` canvas, `1dp` panel/card, `2dp` hover, modal scrim) |
| **Borders & Focus** | `--border-subtle`, `--border-input`, `--ring` | `1px` crisp structural dividers and `>= 3.0:1` WCAG UI interactive/focus boundaries |
| **Semantic Ink & Status** | `--text-primary`, `--text-secondary`, `--text-subtle`, `--primary`, `--primary-fg`, `--success`, `--warning`, `--warning-fg`, `--destructive`, `--destructive-text` | Theme-reactive foreground contrast verified across all **14 curated themes** (`9` dark, `5` light) + `Match system` |
| **Collaboration Accents** | `PARTICIPANT_PALETTE` (`@pairprep/shared`) | Colorblind-safe Okabe-Ito 6-color palette paired with `getReadableForeground()` (`>= 5.0:1`) and author names |

> **Isolation Note:** Public marketing routes (`/`, `/login`, `/privacy`, `/terms`, `/contact`) apply warm editorial tokens scoped under `.marketing` ([marketing.css](../apps/web/src/marketing/marketing.css)) while still honoring `data-theme-polarity="dark" | "light"`.

---

## 2. Typography & Scale

- **Interface Sans (`--font-sans`):** System UI sans (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) in workspace views; self-hosted `Geist Sans` + `Instrument Serif` (OFL-1.1) on editorial landing screens.
- **Editor Monospace (`--font-mono`):** Self-hosted lazy-loaded `@fontsource/*` stacks: `JetBrains Mono` (default), `Fira Code`, `Source Code Pro`, `Cascadia Code`, `Roboto Mono`, `IBM Plex Mono`, or `System` (`monospace`).
- **Bounds & Rhythm:**
  - Editor font size: `10–32 px` (default `14 px`), step `1 px` via slider or `Ctrl++` / `Ctrl+-` / `Ctrl+0`.
  - Line spacing ratios: `Compact` (`1.15`), `Normal` (`1.36`), `Relaxed` (`1.72`).
  - Interface scale: `80%–150%` root `font-size`, paired with `tabular-nums` on timers, counters, cursor coordinates (`Ln X, Col Y`), and metrics.

---

## 3. Iconography

- **Single Open-Licensed Set:** All product UI icons come from `lucide-react` (`ISC` License) — uniform `1.5–2px` stroke weight, `aria-hidden="true"` when decorative, or paired with explicit `aria-label` on icon-only controls.
- Full upstream licenses for icons, fonts, and themes are cataloged in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

---

## 4. Shared Component Library

Located under `apps/web/src/components/ui/` and `apps/web/src/components/workspace/`:

- **Actions & Form Inputs:** `Button` (variants: `primary`, `secondary`, `destructive`, `ghost`, `outline`, `link`; sizes: `sm`, `md`, `lg`, `icon`), `Input`.
- **Overlays & Focus Traps:** `Modal` (Radix Dialog with `Escape` closing and focus restoration), `SettingsDrawer` (non-obscuring transparent click-away drawer), `CommandPalette` (`Ctrl+Shift+P` Radix combobox/listbox), `Sheet`.
- **Loading & Feedback:** `Skeleton` (route shell, dashboard cards, room bootstrap, editor/console Suspense placeholders preserving layout geometry for `CLS < 0.1`), `EmptyState`, `ErrorState`, `Toast` (theme-reactive Sonner notifications).
- **Workspace Chrome:** `CollaborativeEditor`, `CodeEditor` (VS Code default or lazy `monaco-vim`), `EditorStatusBar`, `TerminalConsole`, `MembersPanel`, `ChatPanel`, `ProblemPlaceholderPanel`, `ThemeQuickToggle`.

---

## 5. Motion, Transitions & Accessibility Standards

- **150–200 ms Targeted Transitions:** Interactive color, opacity, and height transitions use explicit property classes (`transition-colors duration-150`, `transition-[height] duration-200`) — never unbounded `transition-all`.
- **Reduced Motion (`prefers-reduced-motion: reduce`):**
  - Global CSS rule in [index.css](../apps/web/src/index.css) clamps transition/animation durations to `0.01ms !important`.
  - Live collaboration markers switch from fade animations to static high-clarity markers (`LIVE-7`).
  - Marketing Framer Motion trees are wrapped in `<MotionConfig reducedMotion="user">`.
- **WCAG 2.1 Level AA Compliance:**
  - All `14` themes enforce `>= 4.5:1` text contrast (`>= 7.0:1` AAA on High-Contrast Dark/Light) and `>= 3.0:1` UI borders/focus rings in automated unit tests ([tokens-contrast.test.ts](../apps/web/src/styles/__tests__/tokens-contrast.test.ts)).
  - Every page state renders a valid `<main>` landmark, non-skipping headings (`<h1> -> <h2> -> <h3>`), and full keyboard reachability (`Tab`, `Ctrl+M` Tab-focus toggle inside Monaco, `Ctrl+Shift+P` Command Palette, `Ctrl+B`/`Ctrl+J` panel drawers, `Escape` closing modals).
