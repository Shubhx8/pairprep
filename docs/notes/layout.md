# PairPrep Editor & Workspace Shortcuts Checklist (T14)

## 1. Required 15 Monaco Editor Shortcuts (`PHASE1-TASKS.md` CHECK #2)

Click inside the Monaco editor first before testing. All 15 shortcuts below are verified in Chromium via `test/e2e/room-layout.spec.ts`:

| # | Shortcut | Action | Status / Notes |
| --- | --- | --- | --- |
| 1 | `Ctrl+F` (`Cmd+F`) | Find in editor | Verified in Chromium (`.find-widget.visible`) |
| 2 | `Ctrl+H` (`Cmd+Alt+F`) | Find and Replace in editor | Verified in Chromium (`.find-widget .replace-part`) |
| 3 | `Ctrl+Z` / `Ctrl+Y` (`Cmd+Z` / `Cmd+Shift+Z`) | Undo / Redo (Monaco native undo stack synced via `y-monaco`) | Verified in Chromium |
| 4 | `Ctrl+D` (`Cmd+D`) | Select next occurrence | Verified in Chromium when Monaco has focus (note: browser bookmarks `Ctrl+D` if editor is unfocused) |
| 5 | `Alt+Click` | Add extra multi-cursor (`multiCursorModifier: "alt"`) | Verified in Chromium (2 `.cursor` elements) |
| 6 | `Ctrl+/` (`Cmd+/`) | Toggle line comment | Verified in Chromium (`# ` toggled) |
| 7 | `Alt+Up` / `Alt+Down` | Move line up / down | Verified in Chromium |
| 8 | `Shift+Alt+Down` | Copy (duplicate) line down | Verified in Chromium |
| 9 | `Ctrl+Shift+K` (`Cmd+Shift+K`) | Delete line | Verified in Chromium |
| 10 | `Ctrl+]` / `Ctrl+[` | Indent / outdent line | Verified in Chromium |
| 11 | `Ctrl+G` | Go to line | Verified in Chromium (`.quick-input-widget`) |
| 12 | `Ctrl+Shift+[` | Fold region (`folding: true`) | Verified in Chromium (`.codicon-folding-collapsed`) |
| 13 | `Ctrl+Space` | Trigger suggestions | Verified in Chromium (`.suggest-widget`) |
| 14 | `Ctrl+A` (`Cmd+A`) | Select all | Verified in Chromium |
| 15 | `F1` | Open Monaco Command Palette | Verified in Chromium (`.quick-input-widget`) |

## 2. Workspace Navigation & Room Shortcuts (`UIX-1` / `UI-1`)

| Shortcut | Action | Scope |
| --- | --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | Run code in sandbox (`-editor.action.insertLineAfter` rule + `addCommand`) | `CollaborativeEditor` |
| `Ctrl+B` / `Cmd+B` | Toggle Participants panel (overrides Monaco when editor textarea is focused; ignored in form inputs) | `RoomPage` |
| `Ctrl+J` / `Cmd+J` | Toggle Chat panel (overrides Monaco Join Lines when editor textarea is focused; ignored in form inputs) | `RoomPage` |
| `Tab` / `Shift+Tab` | Navigate pane separators (`[role="separator"]`), tabs, and status bar controls | `RoomPage` / `EditorStatusBar` |
| `Escape` | Close open modals / shortcuts dialog / Monaco widgets | `RoomPage` / Monaco |
