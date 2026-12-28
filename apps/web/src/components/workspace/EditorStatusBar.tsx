import type { FC } from "react";
import type { TabSize, UserEditorSettings } from "@pairprep/shared";
import type { SupportedEditorLanguage } from "../CodeEditor.js";
import type { RoomSyncStatus } from "../../hooks/useRoomSync.js";
import { getReadableForeground } from "@pairprep/shared";

export interface AuthorReadoutInfo {
  label: string;
  color: string;
  initial: string;
  isMixed: boolean;
}
import {
  Users,
  Wifi,
  WifiOff,
  WrapText,
  Map,
  Hash,
  Palette,
  Sparkles,
  Slash,
  Eye,
  PenLine,
  X,
} from "lucide-react";
import { useUserSettingsContext } from "../../lib/UserSettingsContext.js";
import { getThemeDisplayLabel, getThemeMeta } from "../../lib/themes.js";

export interface EditorStatusBarProps {
  line: number;
  column: number;
  language: SupportedEditorLanguage;
  syncStatus: RoomSyncStatus;
  isSynced: boolean;
  presentCount: number;
  editorSettings: UserEditorSettings;
  onUpdateEditorSettings?: (patch: Partial<UserEditorSettings>) => void;
  interviewAutocompleteEnabled?: boolean;
  followingTargetName?: string | null;
  followerNames?: readonly string[];
  followNotice?: string | null;
  onStopFollowing?: () => void;
  onDismissFollowNotice?: () => void;
  showAuthors?: boolean;
  onToggleShowAuthors?: () => void;
  activeAuthorReadout?: AuthorReadoutInfo | null;
  vimStatusBarRef?: (node: HTMLDivElement | null) => void;
  className?: string;
}

const LANGUAGE_LABELS: Record<SupportedEditorLanguage, string> = {
  python: "Python",
  cpp: "C++",
  javascript: "JavaScript",
};

const TAB_SIZE_CYCLE: readonly TabSize[] = [2, 4, 8];

export const EditorStatusBar: FC<EditorStatusBarProps> = ({
  line,
  column,
  language,
  syncStatus,
  isSynced,
  presentCount,
  editorSettings,
  onUpdateEditorSettings,
  interviewAutocompleteEnabled,
  followingTargetName,
  followerNames = [],
  followNotice,
  onStopFollowing,
  onDismissFollowNotice,
  showAuthors = false,
  onToggleShowAuthors,
  activeAuthorReadout = null,
  vimStatusBarRef,
  className = "",
}) => {
  const { settings, openSettings, systemScheme } = useUserSettingsContext();
  const activeTheme = settings.appearance.theme;
  const activeThemeMeta = getThemeMeta(activeTheme, systemScheme);
  const activeThemeLabel = getThemeDisplayLabel(activeTheme, systemScheme);

  const isConnected = syncStatus === "connected";
  const connectionLabel =
    syncStatus === "error"
      ? "Sync error"
      : isConnected && isSynced
        ? "Connected"
        : isConnected
          ? "Syncing"
          : syncStatus === "connecting"
            ? "Connecting"
            : "Disconnected";

  const handleCycleTabSize = () => {
    if (!onUpdateEditorSettings) return;
    const idx = TAB_SIZE_CYCLE.indexOf(editorSettings.tabSize);
    const next = TAB_SIZE_CYCLE[(idx + 1) % TAB_SIZE_CYCLE.length];
    onUpdateEditorSettings({ tabSize: next });
  };

  return (
    <div
      data-testid="editor-status-bar"
      aria-label="Editor status bar"
      className={`border-t border-border-subtle bg-surface px-3 py-1 flex items-center justify-between gap-2 text-[11px] font-mono text-text-secondary shrink-0 flex-wrap select-none ${className}`}
    >
      {/* Left group: Cursor position, Language, Connection, People present */}
      <div className="flex items-center gap-3 min-w-0 flex-wrap">
        <span data-testid="status-bar-cursor" className="text-text-primary tabular-nums">
          Ln {line}, Col {column}
        </span>

        <span className="text-border-subtle" aria-hidden="true">
          |
        </span>

        <span data-testid="status-bar-language" className="text-text-secondary">
          {LANGUAGE_LABELS[language] ?? language}
        </span>

        <span className="text-border-subtle" aria-hidden="true">
          |
        </span>

        <span
          data-testid="status-bar-connection"
          className={`inline-flex items-center gap-1 ${
            isConnected ? "text-success" : "text-warning"
          }`}
        >
          {isConnected ? (
            <Wifi className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          <span>{connectionLabel}</span>
        </span>

        <span className="text-border-subtle" aria-hidden="true">
          |
        </span>

        <span
          data-testid="status-bar-present"
          className="inline-flex items-center gap-1 text-text-secondary tabular-nums"
        >
          <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            {presentCount} {presentCount === 1 ? "person" : "people"} present
          </span>
        </span>

        {typeof interviewAutocompleteEnabled === "boolean" && (
          <>
            <span className="text-border-subtle" aria-hidden="true">
              |
            </span>
            <span
              data-testid="status-bar-autocomplete"
              title="Interview autocomplete and parameter hints setting (UIX-9)"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border transition-colors duration-150 ${
                interviewAutocompleteEnabled
                  ? "border-success/35 bg-success/10 text-success"
                  : "border-warning/45 bg-warning/10 text-warning"
              }`}
            >
              {interviewAutocompleteEnabled ? (
                <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              ) : (
                <Slash className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              )}
              <span>Autocomplete: {interviewAutocompleteEnabled ? "On" : "Off"}</span>
            </span>
          </>
        )}

        {followingTargetName && (
          <>
            <span className="text-border-subtle" aria-hidden="true">
              |
            </span>
            <span
              data-testid="status-bar-following"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border border-primary/35 bg-primary/10 text-primary transition-colors duration-150 motion-reduce:transition-none"
            >
              <Eye className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span>Following {followingTargetName}</span>
              {onStopFollowing && (
                <button
                  type="button"
                  onClick={onStopFollowing}
                  data-testid="stop-following-button"
                  aria-label={`Stop following ${followingTargetName}`}
                  className="ml-0.5 rounded px-1 py-0 text-[10px] font-semibold hover:bg-primary/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Stop
                </button>
              )}
            </span>
          </>
        )}

        {followerNames.length > 0 && (
          <>
            <span className="text-border-subtle" aria-hidden="true">
              |
            </span>
            <span
              data-testid="status-bar-followers"
              aria-label={
                followerNames.length === 1
                  ? `${followerNames[0]} is following you`
                  : `${followerNames.length} participants are following you`
              }
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border border-primary/25 bg-surface-subtle text-primary transition-colors duration-150 motion-reduce:transition-none"
            >
              <Eye className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span>
                {followerNames.length === 1
                  ? `${followerNames[0]} is following you`
                  : `${followerNames.length} following you`}
              </span>
            </span>
          </>
        )}

        {/* Polite announcement without role="status" so SyncStatusIndicator owns role="status" */}
        {followNotice && (
          <span
            aria-live="polite"
            data-testid="follow-notice"
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border border-border-subtle bg-surface-subtle text-text-secondary transition-colors duration-150 motion-reduce:transition-none"
          >
            <span>{followNotice}</span>
            {onDismissFollowNotice && (
              <button
                type="button"
                onClick={onDismissFollowNotice}
                aria-label="Dismiss follow notice"
                className="hover:text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                <X className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            )}
          </span>
        )}

        {showAuthors && activeAuthorReadout && (
          <>
            <span className="text-border-subtle" aria-hidden="true">
              |
            </span>
            <span
              aria-live="polite"
              data-testid="status-bar-author-readout"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border border-border-subtle bg-surface-subtle text-text-primary max-w-[170px] overflow-hidden transition-colors duration-150 motion-reduce:transition-none"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[8px] font-bold leading-none"
                style={{
                  backgroundColor: activeAuthorReadout.color,
                  color: getReadableForeground(activeAuthorReadout.color),
                }}
              >
                {activeAuthorReadout.initial}
              </span>
              <span className="truncate">
                {activeAuthorReadout.label}
                {activeAuthorReadout.isMixed ? " (mixed)" : ""}
              </span>
            </span>
          </>
        )}

        {editorSettings.keymap === "vim" && (
          <>
            <span className="text-border-subtle" aria-hidden="true">
              |
            </span>
            <div
              ref={vimStatusBarRef}
              data-testid="status-bar-vim-mode"
              aria-label="Vim mode status"
              className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/30 text-[10px] font-mono tabular-nums"
            />
          </>
        )}
      </div>

      {/* Right group: Quick Monaco option controls */}
      {onUpdateEditorSettings && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleCycleTabSize}
            data-testid="status-bar-tabsize"
            title="Cycle tab size (2, 4, 8)"
            className="px-1.5 py-0.5 rounded hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Tab: {editorSettings.tabSize}
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateEditorSettings({ insertSpaces: !editorSettings.insertSpaces })
            }
            data-testid="status-bar-indent-mode"
            aria-pressed={editorSettings.insertSpaces}
            title="Toggle Spaces or Tabs"
            className="px-1.5 py-0.5 rounded hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {editorSettings.insertSpaces ? "Spaces" : "Tabs"}
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateEditorSettings({
                wordWrap: editorSettings.wordWrap === "on" ? "off" : "on",
              })
            }
            data-testid="status-bar-wordwrap"
            aria-pressed={editorSettings.wordWrap === "on"}
            title="Toggle word wrap (Alt+Z)"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              editorSettings.wordWrap === "on"
                ? "bg-primary/15 text-primary"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <WrapText className="h-3 w-3" aria-hidden="true" />
            <span>Wrap</span>
          </button>

          <button
            type="button"
            onClick={() => onUpdateEditorSettings({ minimap: !editorSettings.minimap })}
            data-testid="status-bar-minimap"
            aria-pressed={editorSettings.minimap}
            title="Toggle minimap"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              editorSettings.minimap
                ? "bg-primary/15 text-primary"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <Map className="h-3 w-3" aria-hidden="true" />
            <span>Minimap</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateEditorSettings({
                lineNumbers: editorSettings.lineNumbers === "on" ? "off" : "on",
              })
            }
            data-testid="status-bar-linenumbers"
            aria-pressed={editorSettings.lineNumbers === "on"}
            title="Toggle line numbers"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              editorSettings.lineNumbers === "on"
                ? "bg-primary/15 text-primary"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <Hash className="h-3 w-3" aria-hidden="true" />
            <span>Lines</span>
          </button>

          <button
            type="button"
            onClick={
              onToggleShowAuthors ??
              (() => onUpdateEditorSettings({ showAuthors: !editorSettings.showAuthors }))
            }
            data-testid="show-authors-toggle"
            aria-pressed={showAuthors}
            title={
              showAuthors
                ? "Hide code authorship colors and initials"
                : "Show who wrote each part of the code"
            }
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              showAuthors
                ? "bg-primary/15 text-primary"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <PenLine className="h-3 w-3" aria-hidden="true" />
            <span>Authors</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateEditorSettings({
                keymap: editorSettings.keymap === "vim" ? "vscode" : "vim",
              })
            }
            data-testid="status-bar-keymap"
            aria-pressed={editorSettings.keymap === "vim"}
            title={
              editorSettings.keymap === "vim"
                ? "Keymap: Vim (click to switch to VS Code)"
                : "Keymap: VS Code (click to switch to Vim)"
            }
            className={`px-1.5 py-0.5 rounded transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              editorSettings.keymap === "vim"
                ? "bg-primary/15 text-primary"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            {editorSettings.keymap === "vim" ? "Vim" : "VS Code"}
          </button>

          <button
            type="button"
            onClick={openSettings}
            data-testid="status-bar-theme"
            title={`Theme: ${activeThemeLabel} — Click to customize`}
            className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className="h-2 w-2 rounded-full border border-border-subtle shrink-0"
              style={{ backgroundColor: activeThemeMeta.swatches.primary }}
              aria-hidden="true"
            />
            <Palette className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{activeThemeLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
};
