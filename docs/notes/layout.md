# PairPrep Editor & Workspace Shortcuts Checklist (T14)

## 1. Required 15 Monaco Editor Shortcuts (`PHASE1-TASKS.md` CHECK #2)

Click inside the Monaco editor first before testing. Verified in Chromium (`test/e2e/room-layout.spec.ts` + manual check):

| # | Shortcut | Action | Status / Notes |
| --- | --- | --- | --- |
| 1 | `Ctrl+F` (`Cmd+F`) | Find in editor | Verified in Chromium (opens `.find-widget`) |
| 2 | `Ctrl+H` (`Cmd+Alt+F`) | Find and Replace in editor | Verified in Chromium (expands replace input in `.find-widget`) |
| 3 | `Ctrl+Z` / `Ctrl+Y` (`Cmd+Z` / `Cmd+Shift+Z`) | Undo / Redo (Yjs-scoped) | Verified in Chromium (`y-monaco` undo/redo) |
| 4 | `Ctrl+D` (`Cmd+D`) | Select next occurrence | Verified when Monaco has focus (note: browser bookmarks `Ctrl+D` if editor is unfocused) |
| 5 | `Alt+Click` | Add extra multi-cursor (`multiCursorModifier: "alt"`) | Verified in `CodeEditor.tsx` (`multiCursorModifier: "alt"`) |
| 6 | `Ctrl+/` (`Cmd+/`) | Toggle line comment | Verified in Chromium (`# ` / `// ` toggled) |
| 7 | `Alt+Up` / `Alt+Down` | Move line up / down | Verified (`editor.all.js` `linesOperations`) |
| 8 | `Shift+Alt+Down` | Copy (duplicate) line down | Verified (`editor.all.js` `linesOperations`) |
| 9 | `Ctrl+Shift+K` (`Cmd+Shift+K`) | Delete line | Verified in Chromium |
| 10 | `Ctrl+]` / `Ctrl+[` | Indent / outdent line | Verified (`editor.all.js` `indentation`) |
| 11 | `Ctrl+G` | Go to line | Verified in Chromium (opens Go to Line quick input) |
| 12 | `Ctrl+Shift+[` | Fold region (`folding: true`) | Verified (`editor.all.js` `folding`) |
| 13 | `Ctrl+Space` | Trigger suggestions | Verified (`editor.all.js` `suggestController`) |
| 14 | `Ctrl+A` (`Cmd+A`) | Select all | Verified (`editor.all.js` `coreCommands`) |
| 15 | `F1` | Open Monaco Command Palette | Verified in Chromium (opens `.quick-input-widget`) |

## 2. Workspace Navigation & Room Shortcuts (`UIX-1` / `UI-1`)

| Shortcut | Action | Scope |
| --- | --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | Run code in sandbox | `CollaborativeEditor` |
| `Ctrl+B` / `Cmd+B` | Toggle Participants panel | `RoomPage` (outside inputs and `.monaco-editor`) |
| `Ctrl+J` / `Cmd+J` | Toggle Chat panel | `RoomPage` (outside inputs and `.monaco-editor`) |
| `Tab` / `Shift+Tab` | Navigate pane separators (`[role="separator"]`), tabs, and status bar controls | `RoomPage` / `EditorStatusBar` |
| `Escape` | Close open modals / shortcuts dialog / Monaco widgets | `RoomPage` / Monaco |
