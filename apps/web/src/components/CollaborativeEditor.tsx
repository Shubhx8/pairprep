import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
  type FC,
} from "react";
import type * as monaco from "monaco-editor";
import type * as Y from "yjs";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import {
  DEFAULT_EDITOR_SETTINGS,
  type UserAppearanceSettings,
  type UserEditorSettings,
} from "@pairprep/shared";
import type { ProblemStarterCode } from "@pairprep/shared/problems";
import { useUserSettingsContext } from "../lib/UserSettingsContext.js";
import { resolveThemeId } from "../lib/themes.js";
import {
  CodeEditor,
  normalizeLanguage,
  isValidEditorLanguage,
  type SupportedEditorLanguage,
} from "./CodeEditor.js";
import { SyncStatusIndicator } from "./SyncStatusIndicator.js";
import { useMonacoBinding, type AwarenessUser } from "../hooks/useMonacoBinding.js";
import {
  useLiveChangeIndicators,
  type TypingUserInfo,
} from "../hooks/useLiveChangeIndicators.js";
import { useFollowMode } from "../hooks/useFollowMode.js";
import type { AuthorJoinedPayload } from "@pairprep/shared/authorship";
import type { FollowStopReason } from "../hooks/useRoomFollow.js";
import type { FollowTarget } from "@pairprep/shared/follow";
import { OffscreenActivityCue } from "./workspace/OffscreenActivityCue.js";
import { BulkEditNotice } from "./workspace/BulkEditNotice.js";
import { EditorStatusBar, type AuthorReadoutInfo } from "./workspace/EditorStatusBar.js";

const AuthorshipLayer = lazy(() => import("./workspace/AuthorshipLayer.js"));
import {
  loadHighlightsEnabled,
  saveHighlightsEnabled,
} from "../lib/liveIndicatorHelpers.js";
import { buildExportFilename, downloadCodeFile } from "../lib/exportCode.js";
import {
  ROOM_CONFIG_MAP_NAME,
  readActiveDocCode,
  resolveActiveCodeFieldName,
  switchLanguageInDoc,
} from "../lib/languageDrafts.js";
import type { RoomSyncStatus } from "../hooks/useRoomSync.js";
import { FileCode, Lock, Code2, Activity, Sparkles, Download, Eye } from "lucide-react";

export interface CollaborativeEditorProps {
  doc: Y.Doc | null;
  provider: HocuspocusProvider | null;
  status: RoomSyncStatus;
  isSynced: boolean;
  error: Error | null;
  language: SupportedEditorLanguage;
  onLanguageChange?: (newLanguage: SupportedEditorLanguage) => void;
  problemId?: string | null;
  starterCode?: Partial<ProblemStarterCode> | null;
  onRun?: () => void;
  onTypingUsersChange?: (users: TypingUserInfo[]) => void;
  readOnly?: boolean;
  autocompleteEnabled?: boolean;
  interviewAutocompleteEnabled?: boolean;
  user?: AwarenessUser | null;
  roomTitle?: string;
  presentCount?: number;
  editorSettings?: UserEditorSettings;
  onUpdateEditorSettings?: (patch: Partial<UserEditorSettings>) => void;
  appearanceSettings?: UserAppearanceSettings;
  onFontSizeChange?: (nextFontSize: number) => void;
  followingTarget?: FollowTarget | null;
  followingTargetLabel?: string | null;
  followerNames?: readonly string[];
  followNotice?: string | null;
  onStopFollow?: (reason?: FollowStopReason) => void;
  onDismissFollowNotice?: () => void;
  roomSlug?: string | null;
  latestAuthorJoined?: AuthorJoinedPayload | null;
  isVisible?: boolean;
  className?: string;
}

const EXTENSIONS: Record<SupportedEditorLanguage, string> = {
  python: "py",
  cpp: "cpp",
  javascript: "js",
};

/**
 * High-level collaborative editor component for PairPrep rooms.
 * Integrates:
 * - Monaco Editor with JetBrains Mono and PairPrep dark theme
 * - y-monaco bidirectional Y.Doc binding with awareness remote cursors
 * - Language selection (Python, C++, JavaScript)
 * - Real-time synchronization status badge
 * - Role-enforced read-only mode banner
 */
export const CollaborativeEditor: FC<CollaborativeEditorProps> = ({
  doc,
  provider,
  status,
  isSynced,
  error,
  language,
  onLanguageChange,
  problemId = null,
  starterCode: _starterCode = null,
  onRun,
  onTypingUsersChange,
  readOnly = false,
  autocompleteEnabled = true,
  interviewAutocompleteEnabled,
  user,
  roomTitle = "pairprep-code",
  presentCount = 1,
  editorSettings,
  onUpdateEditorSettings,
  appearanceSettings,
  onFontSizeChange,
  followingTarget = null,
  followingTargetLabel = null,
  followerNames = [],
  followNotice = null,
  onStopFollow,
  onDismissFollowNotice,
  roomSlug = null,
  latestAuthorJoined = null,
  isVisible = true,
  className = "",
}) => {
  const settingsCtx = useUserSettingsContext();
  const effectiveAppearanceSettings =
    appearanceSettings ?? settingsCtx.settings.appearance;
  const effectiveResolvedTheme = appearanceSettings?.theme
    ? resolveThemeId(appearanceSettings.theme, settingsCtx.systemScheme)
    : settingsCtx.resolvedTheme;
  const deferFontLoad = !settingsCtx.isAppearanceHydrated;
  const handleFontSizeChange =
    onFontSizeChange ??
    ((nextSize: number) => settingsCtx.updateAppearance({ fontSize: nextSize }));
  const [editor, setEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [monacoApi, setMonacoApi] = useState<typeof monaco | null>(null);
  const [vimStatusNode, setVimStatusNode] = useState<HTMLDivElement | null>(null);
  const [cursorPosition, setCursorPosition] = useState<{ line: number; column: number }>({
    line: 1,
    column: 1,
  });
  const [localHighlightsEnabled, setLocalHighlightsEnabled] = useState<boolean>(() =>
    loadHighlightsEnabled()
  );
  const [localShowAuthors, setLocalShowAuthors] = useState(false);
  const [activeAuthorReadout, setActiveAuthorReadout] =
    useState<AuthorReadoutInfo | null>(null);
  const effectiveEditorSettings: UserEditorSettings = editorSettings ?? {
    ...DEFAULT_EDITOR_SETTINGS,
    liveHighlights: localHighlightsEnabled,
    showAuthors: localShowAuthors,
  };
  const highlightsEnabled = effectiveEditorSettings.liveHighlights;
  const showAuthors = effectiveEditorSettings.showAuthors;

  const onRunRef = useRef(onRun);
  onRunRef.current = onRun;

  const handleToggleHighlights = useCallback(() => {
    const next = !highlightsEnabled;
    saveHighlightsEnabled(next);
    if (onUpdateEditorSettings) {
      onUpdateEditorSettings({ liveHighlights: next });
    } else {
      setLocalHighlightsEnabled(next);
    }
  }, [highlightsEnabled, onUpdateEditorSettings]);

  const handleToggleShowAuthors = useCallback(() => {
    const next = !showAuthors;
    if (onUpdateEditorSettings) {
      onUpdateEditorSettings({ showAuthors: next });
    } else {
      setLocalShowAuthors(next);
    }
  }, [showAuthors, onUpdateEditorSettings]);

  const [configVersion, setConfigVersion] = useState(0);
  const activeFieldName = useMemo(
    () => resolveActiveCodeFieldName(doc, problemId, language),
    [doc, problemId, language, configVersion]
  );

  const handleExportCode = useCallback(() => {
    const code = doc
      ? readActiveDocCode(doc, problemId, language)
      : (editor?.getValue() ?? "");
    downloadCodeFile(code, roomTitle, language);
  }, [doc, editor, roomTitle, language, problemId, configVersion]);

  // Trigger Monaco layout when returning to visible Editor tab on <1024px viewports
  useEffect(() => {
    if (!isVisible || !editor) return;
    const raf = requestAnimationFrame(() => {
      editor.layout();
    });
    return () => cancelAnimationFrame(raf);
  }, [isVisible, editor]);

  const handleMount = useCallback(
    (
      mountedEditor: monaco.editor.IStandaloneCodeEditor,
      monacoInstance: typeof monaco
    ) => {
      setEditor(mountedEditor);
      setMonacoApi(monacoInstance);
    },
    []
  );

  const handleDispose = useCallback(() => {
    setEditor(null);
    setMonacoApi(null);
  }, []);

  // Override Monaco's Ctrl/Cmd+Enter default (editor.action.insertLineAfter) with code execution
  useEffect(() => {
    if (!editor || !monacoApi) return;
    const ruleDisposable = monacoApi.editor.addKeybindingRule({
      keybinding: monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.Enter,
      command: "-editor.action.insertLineAfter",
    });
    editor.addCommand(monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.Enter, () => {
      onRunRef.current?.();
    });
    return () => {
      ruleDisposable.dispose();
    };
  }, [editor, monacoApi]);

  // Bind Monaco to the active per-language Y.Text buffer (preserving legacy "code" fallback)
  const { binding, isBound } = useMonacoBinding({
    editor,
    doc,
    provider,
    fieldName: activeFieldName,
    user,
  });

  // Live change indicators (PRD LIVE-1..8): client-only, zero server storage.
  // Suppress overlapping background fills while Show authors is active (keep 1.5px underline).
  const liveIndicators = useLiveChangeIndicators({
    editor,
    doc,
    provider,
    binding,
    isSynced,
    fieldName: activeFieldName,
    highlightsEnabled,
    suppressBackgroundFill: showAuthors,
  });

  // Follow mode awareness publisher & viewport tracker (PRD FM-1..FM-2)
  useFollowMode({
    editor,
    doc,
    provider,
    followingTarget,
    isVisible,
    onStopFollow,
  });

  useEffect(() => {
    onTypingUsersChange?.(liveIndicators.typingUsers);
  }, [liveIndicators.typingUsers, onTypingUsersChange]);

  // Room-shared language preference synchronized via Yjs Y.Map ("roomConfig" -> "language").
  // Switching languages changes only metadata and rebinds to the target language's Y.Text
  // buffer so Starter (__system__) and multi-peer authorship stay 100% authentic.
  useEffect(() => {
    if (!doc) return;
    const configMap = doc.getMap(ROOM_CONFIG_MAP_NAME);

    const syncLanguage = () => {
      setConfigVersion((v) => v + 1);
      const sharedLang = configMap.get("language");
      if (typeof sharedLang === "string") {
        const normalized = normalizeLanguage(sharedLang);
        if (isValidEditorLanguage(normalized) && normalized !== language) {
          onLanguageChange?.(normalized);
        }
      }
    };

    syncLanguage();
    configMap.observe(syncLanguage);
    return () => {
      configMap.unobserve(syncLanguage);
    };
  }, [doc, language, onLanguageChange]);

  const handleLanguageSelect = (newLang: SupportedEditorLanguage) => {
    if (!isValidEditorLanguage(newLang) || readOnly || newLang === language) return;
    if (doc) {
      switchLanguageInDoc({
        doc,
        prevLang: language,
        nextLang: newLang,
        problemId,
      });
    } else {
      onLanguageChange?.(newLang);
    }
  };

  // Latency debug probe (?debug=latency - Section 5.2)
  // Dual-mechanism protocol:
  // 1. Primary: Client-to-server-to-client WebSocket RTT via Hocuspocus stateless ping/pong.
  // 2. Peer: Dual-client awareness ping/echo.
  // Samples every 5000ms (5s) per PRD / Section 5.2 requirement.
  const isLatencyDebug =
    typeof window !== "undefined" && window.location.search.includes("debug=latency");

  const [latencyStats, setLatencyStats] = useState<{
    p50: number;
    p95: number;
    max: number;
    count: number;
  } | null>(null);

  useEffect(() => {
    if (!isLatencyDebug || !provider || !doc) return;

    const awareness = provider.awareness;
    const pendingProbes = new Map<string, number>();
    const samples: number[] = [];
    const myClientId = doc.clientID;

    const recordSample = (rtt: number, nonce: string) => {
      if (rtt < 0 || rtt > 10000) return;
      samples.push(rtt);
      if (samples.length > 50) samples.shift();
      const sorted = [...samples].sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? p50;
      const max = sorted[sorted.length - 1] ?? 0;
      const stats = {
        p50: Math.round(p50),
        p95: Math.round(p95),
        max: Math.round(max),
        count: samples.length,
      };
      setLatencyStats(stats);
      console.log(
        `[ED-4 Latency Probe] Sample #${stats.count}: RTT=${Math.round(rtt)}ms | Median(P50)=${stats.p50}ms | P95=${stats.p95}ms | Max=${stats.max}ms | Nonce=${nonce}`
      );
    };

    // 1. Listen for stateless WebSocket server pongs
    const onStateless = ({ payload }: { payload: string }) => {
      try {
        const msg = JSON.parse(payload);
        if (msg && msg.type === "latency_pong" && typeof msg.nonce === "string") {
          const sentAt = pendingProbes.get(msg.nonce);
          if (sentAt !== undefined) {
            pendingProbes.delete(msg.nonce);
            recordSample(performance.now() - sentAt, msg.nonce);
          }
        }
      } catch {
        // ignore malformed message
      }
    };

    if (typeof (provider as unknown as { on?: unknown }).on === "function") {
      (
        provider as unknown as {
          on: (evt: string, cb: (data: { payload: string }) => void) => void;
        }
      ).on("stateless", onStateless);
    }

    // 2. Sample every 5 seconds (5000ms) per Section 5.2
    const interval = setInterval(() => {
      const now = performance.now();
      for (const [id, sentAt] of pendingProbes.entries()) {
        if (now - sentAt > 5000) {
          pendingProbes.delete(id);
        }
      }

      const nonce = `${myClientId}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      pendingProbes.set(nonce, performance.now());

      // Send stateless WebSocket ping to server
      try {
        if (
          typeof (provider as unknown as { sendStateless?: unknown }).sendStateless ===
          "function"
        ) {
          (
            provider as unknown as { sendStateless: (payload: string) => void }
          ).sendStateless(
            JSON.stringify({
              type: "latency_ping",
              nonce,
              sentAt: performance.now(),
            })
          );
        }
      } catch {
        // ignore on closed socket
      }

      // Also set awareness ping for peer echo fallback
      if (awareness) {
        try {
          awareness.setLocalStateField("latencyPing", {
            probeId: nonce,
            initiatorId: myClientId,
          });
        } catch {
          // ignore
        }
      }
    }, 5000);

    // 3. Awareness change handling for peer echo
    const onAwarenessChange = () => {
      if (!awareness) return;
      const states = awareness.getStates();

      states.forEach((st, cid) => {
        // Echo back remote ping
        if (cid !== myClientId && st["latencyPing"]) {
          const ping = st["latencyPing"] as { probeId: string; initiatorId: number };
          if (ping.initiatorId !== myClientId) {
            const currentEcho = awareness.getLocalState()?.["latencyEcho"] as
              { probeId: string; echoedFor: number } | undefined;
            if (!currentEcho || currentEcho.probeId !== ping.probeId) {
              awareness.setLocalStateField("latencyEcho", {
                probeId: ping.probeId,
                echoedFor: ping.initiatorId,
              });
            }
          }
        }

        // Measure RTT when echo for our ping is received
        if (cid !== myClientId && st["latencyEcho"]) {
          const echo = st["latencyEcho"] as { probeId: string; echoedFor: number };
          if (echo.echoedFor === myClientId && pendingProbes.has(echo.probeId)) {
            const sentAt = pendingProbes.get(echo.probeId)!;
            pendingProbes.delete(echo.probeId);
            recordSample(performance.now() - sentAt, echo.probeId);
          }
        }
      });
    };

    if (awareness) {
      awareness.on("change", onAwarenessChange);
    }

    return () => {
      clearInterval(interval);
      if (typeof (provider as unknown as { off?: unknown }).off === "function") {
        (provider as unknown as { off: (evt: string, cb: unknown) => void }).off(
          "stateless",
          onStateless
        );
      }
      if (awareness) {
        awareness.off("change", onAwarenessChange);
        try {
          awareness.setLocalStateField("latencyPing", null);
          awareness.setLocalStateField("latencyEcho", null);
        } catch {
          // ignore
        }
      }
      pendingProbes.clear();
    };
  }, [isLatencyDebug, provider, doc]);

  const ext = EXTENSIONS[language] || "txt";
  const exportFilename = buildExportFilename(roomTitle, language);

  return (
    <div
      data-testid="collaborative-editor"
      data-active-field={activeFieldName}
      className={`flex-1 bg-surface border border-border-subtle rounded-xl flex flex-col overflow-hidden shadow-inner ${className}`}
    >
      {/* Editor Header Bar */}
      <div className="border-b border-border-subtle bg-surface-subtle px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-mono text-text-secondary">
            <FileCode className="h-4 w-4 text-primary" />
            <span className="font-semibold text-text-primary">main.{ext}</span>
          </div>

          <span className="text-text-subtle text-xs">|</span>

          {/* Language Selector */}
          <div className="flex items-center gap-1.5">
            <label htmlFor="language-select" className="sr-only">
              Programming Language
            </label>
            <select
              id="language-select"
              value={language}
              disabled={readOnly}
              onChange={(e) =>
                handleLanguageSelect(e.target.value as SupportedEditorLanguage)
              }
              className="text-xs font-mono bg-surface border border-border-subtle rounded px-2 py-1 text-text-primary focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
            >
              <option value="python">Python</option>
              <option value="javascript">JavaScript</option>
              <option value="cpp">C++</option>
            </select>
          </div>

          {/* Accessible Title identifying the Collaborative Code Editor */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-text-subtle">
            <Code2 className="h-3.5 w-3.5 text-text-subtle" />
            <span className="font-medium">Collaborative Code Editor</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Latency Debug Probe Badge (Active only when ?debug=latency is present) */}
          {isLatencyDebug && (
            <div
              data-testid="latency-debug-probe"
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono bg-surface-subtle text-primary border border-primary/30"
              title="Localhost dual-client RTT"
            >
              <Activity className="h-3 w-3 animate-pulse" />
              <span>
                RTT: P50: {latencyStats ? `${latencyStats.p50}ms` : "--"} | P95:{" "}
                {latencyStats ? `${latencyStats.p95}ms` : "--"} | Max:{" "}
                {latencyStats ? `${latencyStats.max}ms` : "--"} (n=
                {latencyStats?.count ?? 0}, Localhost dual-client RTT)
              </span>
            </div>
          )}

          {readOnly && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-warning/10 text-warning border border-warning/30"
              title="You are currently viewing in read-only mode."
            >
              <Lock className="h-3 w-3" />
              <span>Read-Only</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleExportCode}
            aria-label={`Download ${exportFilename}`}
            title={`Download ${exportFilename}`}
            data-testid="export-code-button"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span className="hidden md:inline">Download</span>
          </button>

          <button
            type="button"
            onClick={handleToggleHighlights}
            aria-pressed={highlightsEnabled}
            aria-label="Toggle remote edit highlights"
            title={
              highlightsEnabled
                ? "Remote edit highlights on (click to turn off)"
                : "Remote edit highlights off (click to turn on)"
            }
            data-testid="toggle-live-highlights"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              highlightsEnabled
                ? "bg-primary/10 text-primary border-primary/30 hover:bg-primary/20"
                : "bg-surface text-text-subtle border-border-subtle hover:text-text-primary hover:bg-surface-hover"
            }`}
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            <span className="hidden md:inline">Highlights</span>
          </button>

          <SyncStatusIndicator
            status={status}
            isSynced={isSynced && isBound}
            error={error}
          />
        </div>
      </div>

      {/* Screen-reader polite announcer (LIVE-7, throttled <= 1 per 5s).
          Uses aria-live="polite" without role="status" so getByRole("status") remains
          uniquely bound to SyncStatusIndicator. */}
      <div
        aria-live="polite"
        aria-atomic="true"
        data-testid="live-edit-announcer"
        className="sr-only"
      >
        {liveIndicators.announcement}
      </div>

      {/* Bulk edit notice banner (LIVE-8: > 20 lines pasted) */}
      {liveIndicators.bulkNotice && (
        <BulkEditNotice
          notice={liveIndicators.bulkNotice}
          onJump={liveIndicators.jumpToLine}
          onDismiss={liveIndicators.dismissBulkNotice}
        />
      )}

      {/* Lazy-loaded Authorship Layer (hook + legend, 0 B when showAuthors is false) */}
      {showAuthors && (
        <Suspense fallback={null}>
          <AuthorshipLayer
            editor={editor}
            monacoApi={monacoApi}
            doc={doc}
            roomSlug={roomSlug}
            language={language}
            fieldName={activeFieldName}
            latestAuthorJoined={latestAuthorJoined}
            onActiveAuthorChange={setActiveAuthorReadout}
          />
        </Suspense>
      )}

      {/* Editor Body */}
      <div className="flex-1 relative min-h-[120px]">
        {followingTarget && (
          <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-20 flex justify-center max-w-[calc(100%-2rem)]">
            <div
              aria-live="polite"
              data-testid="floating-follow-pill"
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-surface/95 backdrop-blur-sm px-2.5 py-1 text-[11px] font-medium text-primary shadow-sm transition-opacity duration-150 motion-reduce:transition-none"
            >
              <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Following {followingTargetLabel ?? followingTarget.displayName}
              </span>
              {onStopFollow && (
                <button
                  type="button"
                  onClick={() => onStopFollow("manual")}
                  data-testid="stop-following-button"
                  aria-label={`Stop following ${followingTargetLabel ?? followingTarget.displayName}`}
                  className="ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold bg-primary/10 hover:bg-primary/20 text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                >
                  Stop
                </button>
              )}
            </div>
          </div>
        )}
        {liveIndicators.topCue && (
          <OffscreenActivityCue
            cue={liveIndicators.topCue}
            onJump={liveIndicators.jumpToLine}
          />
        )}
        <CodeEditor
          language={language}
          readOnly={readOnly}
          autocompleteEnabled={autocompleteEnabled}
          editorOptions={effectiveEditorSettings}
          appearanceSettings={effectiveAppearanceSettings}
          resolvedTheme={effectiveResolvedTheme}
          deferFontLoad={deferFontLoad}
          vimStatusBarNode={vimStatusNode}
          onFontSizeChange={handleFontSizeChange}
          onCursorPositionChange={setCursorPosition}
          onMount={handleMount}
          onDispose={handleDispose}
          className="absolute inset-0 w-full h-full"
        />
        {liveIndicators.bottomCue && (
          <OffscreenActivityCue
            cue={liveIndicators.bottomCue}
            onJump={liveIndicators.jumpToLine}
          />
        )}
      </div>

      {/* VS Code-style Bottom Status Bar (UIX-2) */}
      <EditorStatusBar
        line={cursorPosition.line}
        column={cursorPosition.column}
        language={language}
        syncStatus={status}
        isSynced={isSynced && isBound}
        presentCount={presentCount}
        editorSettings={effectiveEditorSettings}
        onUpdateEditorSettings={onUpdateEditorSettings}
        interviewAutocompleteEnabled={interviewAutocompleteEnabled}
        followingTargetName={null}
        followerNames={followerNames}
        followNotice={followNotice}
        onStopFollowing={onStopFollow ? () => onStopFollow("manual") : undefined}
        onDismissFollowNotice={onDismissFollowNotice}
        showAuthors={showAuthors}
        onToggleShowAuthors={handleToggleShowAuthors}
        activeAuthorReadout={activeAuthorReadout}
        vimStatusBarRef={setVimStatusNode}
      />
    </div>
  );
};

export default CollaborativeEditor;
