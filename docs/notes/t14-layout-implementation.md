# Task 14 (`T14`) Implementation Notes — Resizable Layout, Editor Features, Export & Responsive

## Summary
Implemented Task 14 on `task/T14-layout` (`UIX-1`, `UIX-2`, `PER-3`, `UI-1`):
- **Shared & Server (`GET`/`PUT /api/v1/me/settings`):** Versioned `UserSettingsSchema` (`version: 1`, `.strict()`, `16 KB` cap returning `413 PAYLOAD_TOO_LARGE`, deep-merged over defaults on `GET`) persisted on `UserSchema.settings` (excluded from `toUserPrivateDto()`).
- **Resizable Workspace (`react-resizable-panels@4.27.1`):** LeetCode-style 4-pane desktop layout (`>= 1024 px`) with collapsible left Problem placeholder (`"Problem panel, coming in Phase 2"`), vertical Editor + Console split, and right tabbed Participants/Chat dock, plus `Reset layout`.
- **Monaco Options & Status Bar:** Dynamic `editor.updateOptions(...)` and `model.updateOptions({ tabSize, insertSpaces })` without remounting Monaco, plus `EditorStatusBar` (`Ln X, Col Y`, language, connection, people present, and quick toggles) without competing `role="status"`.
- **Code Export (`PER-3`):** Safe filename builder (`buildExportFilename`) with exhaustive `.py`/`.cpp`/`.js` mapping, Windows reserved-name guard, and deferred `URL.revokeObjectURL`.
- **Responsive (`< 1024 px` / `360 px`):** Tabbed workspace (`Editor`, `Console`, `Problem`, `Participants`, `Chat`) keeping `CollaborativeEditor` mounted via CSS `hidden` so Monaco/Yjs state never resets.
