import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
  type FormEvent,
} from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/authContext.js";
import {
  apiClient,
  ApiClientError,
  problemApi,
  roomApi,
  runApi,
  submissionApi,
  type SubmissionAnyDto,
} from "../lib/apiClient.js";
import {
  Group,
  Panel,
  Separator,
  useGroupRef,
  usePanelRef,
  type Layout,
  type LayoutChangedMeta,
} from "react-resizable-panels";
import type {
  RoomDto,
  PublicRoomDto,
  RoomMemberDetailDto,
  UserRole,
  RunRecordDto,
  UserLayoutSettings,
} from "@pairprep/shared";
import type {
  InterviewStateDto,
  TimerSyncPayload,
  InterviewSettingsChangedPayload,
  InterviewStateEventPayload,
  SessionStartEventPayload,
  SessionEndEventPayload,
} from "@pairprep/shared/interview";
import {
  SampleRunServerEventName,
  type SampleRunCaseInput,
  type SampleRunQueuedEventPayload,
  type SampleRunRecordDto,
  type SampleRunStartedEventPayload,
} from "@pairprep/shared/judge";
import type { ProblemDetailDto } from "@pairprep/shared/problems";
import type {
  SubmitQueuedEventPayload,
  SubmitStartedEventPayload,
} from "@pairprep/shared/submissions";
import type { AuthorJoinedPayload } from "@pairprep/shared/authorship";
import { features } from "../config/features.js";
import { readActiveDocCode } from "../lib/languageDrafts.js";
import { getParticipantColor } from "@pairprep/shared";
import { useUserSettingsContext } from "../lib/UserSettingsContext.js";
import { useCommandPalette } from "../lib/CommandPaletteContext.js";
import { ThemeQuickToggle } from "../components/workspace/ThemeQuickToggle.js";
import { Button } from "../components/ui/Button.js";
import { Input } from "../components/ui/Input.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { EmptyState } from "../components/ui/EmptyState.js";
import { ErrorState } from "../components/ui/ErrorState.js";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from "../components/ui/Modal.js";
import type { SupportedEditorLanguage } from "../components/CodeEditor.js";
import { useRoomSync } from "../hooks/useRoomSync.js";
import { useParticipantSync } from "../hooks/useParticipantSync.js";
import { useRoomSocket } from "../hooks/useRoomSocket.js";
import { useRoomFollow } from "../hooks/useRoomFollow.js";
import type { TypingUserInfo } from "../hooks/useLiveChangeIndicators.js";
import { ChatPanel, ChatUnreadBadge } from "../components/chat/index.js";
import { getSampleRunApi, runSamplesApi } from "../lib/sampleRunApi.js";
import {
  TerminalConsole,
  INITIAL_CONSOLE_RUN_STATE,
  type ConsoleRunState,
  type ConsoleTabType,
} from "../components/workspace/TerminalConsole.js";
import { cn } from "../lib/utils.js";
import { isValidRoomId } from "../lib/roomId.js";

// PRD Performance & Section 14: Dynamic lazy-loading boundary for Monaco collaborative editor
const CollaborativeEditor = lazy(() => import("../components/CollaborativeEditor.js"));
const InterviewLobby = lazy(() => import("../components/workspace/InterviewLobby.js"));
const InterviewTimerPill = lazy(
  () => import("../components/workspace/InterviewTimerPill.js")
);
const MembersPanel = lazy(() =>
  import("../components/workspace/MembersPanel.js").then((m) => ({
    default: m.MembersPanel,
  }))
);
const ProblemPanel = lazy(() =>
  import("../components/workspace/ProblemPanel.js").then((m) => ({
    default: m.ProblemPanel,
  }))
);
const ProblemPickerModal = lazy(() =>
  import("../components/workspace/ProblemPickerModal.js").then((m) => ({
    default: m.ProblemPickerModal,
  }))
);
const CustomProblemForm = lazy(() =>
  import("../components/workspace/CustomProblemForm.js").then((m) => ({
    default: m.CustomProblemForm,
  }))
);
const LazyScorecardPanel = lazy(() =>
  import("../components/workspace/ScorecardPanel.js").then((m) => ({
    default: m.ScorecardPanel,
  }))
);
const LazyRoomSettingsModal = lazy(() =>
  import("../components/workspace/RoomSettingsModal.js").then((m) => ({
    default: m.RoomSettingsModal,
  }))
);
import {
  Code2,
  Users,
  Copy,
  Check,
  AlertTriangle,
  Lock,
  ArrowLeft,
  Sparkles,
  MessageSquare,
  Clock,
  Keyboard,
  LogOut,
  StopCircle,
  Trash2,
  FileText,
  RotateCcw,
  Terminal,
  PanelRightClose,
  Settings,
  SlidersHorizontal,
  Command,
  ClipboardCheck,
  History,
  Pencil,
  Slash,
  X,
} from "lucide-react";

function toConsoleStateFromRecord(record: RunRecordDto): ConsoleRunState {
  return {
    status: record.status,
    runId: record.runId,
    language: record.language,
    queuePosition: record.queuePosition,
    verdict: record.verdict,
    stdout: record.stdout ?? "",
    stderr: record.stderr ?? "",
    truncated: record.truncated,
    stdoutTruncated: record.stdoutTruncated,
    stderrTruncated: record.stderrTruncated,
    exitCode: record.exitCode,
    signal: record.signal,
    durationMs: record.durationMs,
    compileDurationMs: record.compileDurationMs,
    runBy: record.runBy,
    finishedAt: record.finishedAt,
    errorKind: null,
    errorMessage: null,
    retryAfterSec: null,
  };
}

function EditorLoadingSkeleton() {
  return (
    <div
      data-testid="editor-loading-fallback"
      role="status"
      aria-label="Loading collaborative editor"
      className="flex flex-1 min-h-0 flex-col bg-surface border border-border-subtle rounded-xl p-4 space-y-3"
    >
      <div className="flex items-center justify-between pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-6 w-24 rounded" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      </div>
      <div className="flex-1 space-y-2.5 pt-1">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    </div>
  );
}

export default function RoomPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [scorecardMounted, setScorecardMounted] = useState(false);
  const scorecardFlushRef = useRef<(() => Promise<void>) | null>(null);
  const didNavigateSummaryRef = useRef(false);
  const handleRegisterScorecardFlush = useCallback((fn: (() => Promise<void>) | null) => {
    scorecardFlushRef.current = fn;
  }, []);
  const { user } = useAuth();
  const { settings, updateLayout, updateEditor, resetLayout, openSettings } =
    useUserSettingsContext();
  const { openPalette, registerCommands } = useCommandPalette();

  const [room, setRoom] = useState<RoomDto | PublicRoomDto | null>(null);
  const [currentMember, setCurrentMember] = useState<RoomMemberDetailDto | null>(null);
  const [members, setMembers] = useState<RoomMemberDetailDto[]>([]);
  const [onlineMemberCount, setOnlineMemberCount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<{
    code: string;
    message: string;
    retryAfterSec?: number;
  } | null>(null);

  const [guestName, setGuestName] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [selectedLanguage, setSelectedLanguage] =
    useState<SupportedEditorLanguage | null>(null);
  const [runState, setRunState] = useState<ConsoleRunState>(INITIAL_CONSOLE_RUN_STATE);
  const [stdinText, setStdinText] = useState("");
  const stdinRef = useRef(stdinText);
  stdinRef.current = stdinText;
  const myPendingRunIdRef = useRef<string | null>(null);
  const hydratedLatestRunKeyRef = useRef<string | null>(null);
  const [isSubmittingRun, setIsSubmittingRun] = useState(false);
  const [typingUsers, setTypingUsers] = useState<TypingUserInfo[]>([]);
  const [latestAuthorJoined, setLatestAuthorJoined] =
    useState<AuthorJoinedPayload | null>(null);
  const typingMemberIds = useMemo(() => {
    const ids = new Set<string>();
    for (const u of typingUsers) {
      if (u.memberId) ids.add(u.memberId);
    }
    return ids;
  }, [typingUsers]);
  const typingMemberNames = useMemo(() => typingUsers.map((u) => u.name), [typingUsers]);

  // Leave & End Session state
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [isEndModalOpen, setIsEndModalOpen] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);

  // Delete Room state (Owner / Interviewer creator only)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirmationInput, setDeleteConfirmationInput] = useState("");
  const [isRoomSettingsOpen, setIsRoomSettingsOpen] = useState(false);
  const rotatedSlugRef = useRef<string | null>(null);

  // Interview mode state (INT-1..3, INT-7, INT-8, UIX-9)
  const [interviewState, setInterviewState] = useState<InterviewStateDto | null>(null);
  const [interviewServerOffsetMs, setInterviewServerOffsetMs] = useState(0);
  const [isInterviewBusy, setIsInterviewBusy] = useState(false);
  const [interviewError, setInterviewError] = useState<string | null>(null);
  const lastServerNowMsRef = useRef<number>(0);

  // T21 Problem statement & Submit/Judge state (INT-4, INT-5, INT-6, PB-4)
  const [problemDetail, setProblemDetail] = useState<ProblemDetailDto | null>(null);
  const [problemLoading, setProblemLoading] = useState(false);
  const [problemError, setProblemError] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isCustomProblemOpen, setIsCustomProblemOpen] = useState(false);
  const [consoleActiveTab, setConsoleActiveTab] = useState<ConsoleTabType>("output");
  const [roomSubmissions, setRoomSubmissions] = useState<SubmissionAnyDto[]>([]);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(false);
  const [latestSubmission, setLatestSubmission] = useState<SubmissionAnyDto | null>(null);
  const [judgeStatus, setJudgeStatus] = useState<
    "idle" | "queued" | "running" | "finished" | "failed"
  >("idle");
  const [judgeQueuePosition, setJudgeQueuePosition] = useState<number | null>(null);
  const [judgeErrorMessage, setJudgeErrorMessage] = useState<string | null>(null);
  const [isSubmittingJudge, setIsSubmittingJudge] = useState(false);
  // T22a Function-mode sample-run state (zero DB persistence, reset on problem/slug change)
  const [sampleCases, setSampleCases] = useState<SampleRunCaseInput[]>([]);
  const [selectedSampleCaseIndex, setSelectedSampleCaseIndex] = useState(0);
  const [sampleRunStatus, setSampleRunStatus] = useState<
    "idle" | "queued" | "running" | "finished" | "failed"
  >("idle");
  const [sampleRunQueuePosition, setSampleRunQueuePosition] = useState<number | null>(
    null
  );
  const [sampleRunErrorMessage, setSampleRunErrorMessage] = useState<string | null>(null);
  const [sampleRunResult, setSampleRunResult] = useState<SampleRunRecordDto | null>(null);
  const activeSampleRunIdRef = useRef<string | null>(null);
  const lastFinishedSampleRunIdRef = useRef<string | null>(null);
  const runSamplesRef = useRef<(() => Promise<void>) | null>(null);
  const autoOpenedProblemSlugRef = useRef<string | null>(null);

  const applyMonotonicServerNow = useCallback((serverNowIso?: string) => {
    if (!serverNowIso) return false;
    const ms = Date.parse(serverNowIso);
    if (!Number.isFinite(ms)) return false;
    if (ms < lastServerNowMsRef.current) return false;
    lastServerNowMsRef.current = ms;
    setInterviewServerOffsetMs(ms - Date.now());
    return true;
  }, []);

  // Reset per-room interview & problem/judge state whenever navigating between distinct rooms
  useEffect(() => {
    if (slug && rotatedSlugRef.current === slug) return;
    setInterviewState(null);
    setInterviewError(null);
    setInterviewServerOffsetMs(0);
    lastServerNowMsRef.current = 0;
    setProblemDetail(null);
    setProblemError(null);
    setRoomSubmissions([]);
    setLatestSubmission(null);
    setJudgeStatus("idle");
    setJudgeQueuePosition(null);
    setJudgeErrorMessage(null);
    setSampleCases([]);
    setSelectedSampleCaseIndex(0);
    setSampleRunStatus("idle");
    setSampleRunQueuePosition(null);
    setSampleRunErrorMessage(null);
    setSampleRunResult(null);
    activeSampleRunIdRef.current = null;
    lastFinishedSampleRunIdRef.current = null;
    setConsoleActiveTab("output");
    autoOpenedProblemSlugRef.current = null;
  }, [slug]);

  // Resizable & responsive workspace layout state (persisted via useUserSettings)
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  type MobileWorkspaceTab = "editor" | "console" | "problem" | "participants" | "chat";
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>("editor");

  useEffect(() => {
    const onResize = () => {
      setIsDesktop(window.innerWidth >= 1024);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const horizontalGroupRef = useGroupRef();
  const verticalGroupRef = useGroupRef();
  const problemPanelRef = usePanelRef();
  const consolePanelRef = usePanelRef();
  const rightPanelRef = usePanelRef();

  const isProblemOpen = isDesktop
    ? !settings.layout.problemCollapsed
    : mobileTab === "problem";
  const isMembersOpen = isDesktop
    ? !settings.layout.rightCollapsed && settings.layout.rightActiveTab === "members"
    : mobileTab === "participants";
  const isChatOpen = isDesktop
    ? !settings.layout.rightCollapsed && settings.layout.rightActiveTab === "chat"
    : mobileTab === "chat";

  const [unreadCount, setUnreadCount] = useState(0);
  const [sessionSeconds, setSessionSeconds] = useState<number | null>(null);
  const [isConsoleExpanded, setIsConsoleExpanded] = useState(false);
  const previousConsoleHeightPctRef = useRef<number>(
    settings.layout.consoleHeightPct < 60 ? settings.layout.consoleHeightPct : 22
  );
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const membersTriggerRef = useRef<HTMLButtonElement | null>(null);
  const chatTriggerRef = useRef<HTMLButtonElement | null>(null);
  const serverOffsetRef = useRef<number>(0);

  // Sync imperative panel sizes when persisted settings hydrate from server or reset
  useEffect(() => {
    if (!isDesktop) return;
    const p = problemPanelRef.current;
    if (p) {
      if (settings.layout.problemCollapsed) {
        if (!p.isCollapsed()) p.collapse();
      } else {
        if (p.isCollapsed()) p.expand();
        p.resize(`${settings.layout.problemWidthPct}%`);
      }
    }

    const r = rightPanelRef.current;
    if (r) {
      if (settings.layout.rightCollapsed) {
        if (!r.isCollapsed()) r.collapse();
      } else {
        if (r.isCollapsed()) r.expand();
        r.resize(`${settings.layout.rightWidthPct}%`);
      }
    }

    const c = consolePanelRef.current;
    if (c) {
      if (settings.layout.consoleCollapsed) {
        if (!c.isCollapsed()) c.collapse();
      } else {
        if (c.isCollapsed()) c.expand();
        c.resize(`${settings.layout.consoleHeightPct}%`);
      }
    }
  }, [
    isDesktop,
    settings.layout.problemCollapsed,
    settings.layout.problemWidthPct,
    settings.layout.rightCollapsed,
    settings.layout.rightWidthPct,
    settings.layout.consoleCollapsed,
    settings.layout.consoleHeightPct,
    problemPanelRef,
    rightPanelRef,
    consolePanelRef,
  ]);

  const handleHorizontalLayoutChanged = useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      if (!meta.isUserInteraction) return;
      const problemPct = layout["problem"];
      const rightPct = layout["right"];
      const patch: Partial<UserLayoutSettings> = {};

      if (typeof problemPct === "number") {
        patch.problemCollapsed = problemPct < 1;
        if (problemPct >= 15) {
          patch.problemWidthPct = Math.round(Math.min(45, Math.max(15, problemPct)));
        }
      }
      if (typeof rightPct === "number") {
        patch.rightCollapsed = rightPct < 1;
        if (rightPct >= 15) {
          patch.rightWidthPct = Math.round(Math.min(50, Math.max(15, rightPct)));
        }
      }

      if (Object.keys(patch).length > 0) {
        updateLayout(patch);
      }
    },
    [updateLayout]
  );

  const handleVerticalLayoutChanged = useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      if (!meta.isUserInteraction) return;
      const consolePct = layout["console"];
      if (typeof consolePct === "number") {
        const collapsed = consolePct < 1;
        const patch: Partial<UserLayoutSettings> = { consoleCollapsed: collapsed };
        if (consolePct >= 12) {
          const clamped = Math.round(Math.min(65, Math.max(12, consolePct)));
          patch.consoleHeightPct = clamped;
          if (clamped < 60) {
            previousConsoleHeightPctRef.current = clamped;
          }
          setIsConsoleExpanded(clamped >= 60);
        } else {
          setIsConsoleExpanded(false);
        }
        updateLayout(patch);
      }
    },
    [updateLayout]
  );

  // Derive authoritative room session duration from server creation timestamp
  useEffect(() => {
    if (!room || !("createdAt" in room) || !room.createdAt) {
      setSessionSeconds(null);
      return;
    }

    const startMs = new Date(room.createdAt).getTime();
    if (isNaN(startMs)) {
      setSessionSeconds(null);
      return;
    }

    // Freeze duration if room has ended (Phase 5 / PRD ROOM-6)
    if (room.status === "ended") {
      const endedAt =
        "endedAt" in room ? (room as { endedAt?: string }).endedAt : undefined;
      const endedMs = endedAt ? new Date(endedAt).getTime() : Date.now();
      const frozenSeconds = Math.max(0, Math.floor((endedMs - startMs) / 1000));
      setSessionSeconds(frozenSeconds);
      return;
    }

    // Monotonic client ticking using performance.now()
    const initialPerf = performance.now();
    const initialNow = Date.now() + (serverOffsetRef.current || 0);

    const updateTimer = () => {
      const perfElapsed = performance.now() - initialPerf;
      const currentNow = initialNow + perfElapsed;
      const elapsed = Math.max(0, Math.floor((currentNow - startMs) / 1000));
      setSessionSeconds(elapsed);
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [room]);

  const formatTimer = (totalSec: number | null) => {
    if (totalSec === null) return "--:--";
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const toggleProblem = useCallback(() => {
    if (!isDesktop) {
      setMobileTab((prev) => (prev === "problem" ? "editor" : "problem"));
      return;
    }
    if (settings.layout.problemCollapsed) {
      problemPanelRef.current?.expand();
      updateLayout({ problemCollapsed: false });
    } else {
      problemPanelRef.current?.collapse();
      updateLayout({ problemCollapsed: true });
    }
  }, [isDesktop, settings.layout.problemCollapsed, problemPanelRef, updateLayout]);

  const toggleMembers = useCallback(() => {
    if (!isDesktop) {
      setMobileTab((prev) => (prev === "participants" ? "editor" : "participants"));
      return;
    }
    if (settings.layout.rightCollapsed) {
      rightPanelRef.current?.expand();
      updateLayout({ rightCollapsed: false, rightActiveTab: "members" });
    } else if (settings.layout.rightActiveTab !== "members") {
      updateLayout({ rightActiveTab: "members" });
    } else {
      rightPanelRef.current?.collapse();
      updateLayout({ rightCollapsed: true });
    }
  }, [
    isDesktop,
    settings.layout.rightCollapsed,
    settings.layout.rightActiveTab,
    rightPanelRef,
    updateLayout,
  ]);

  const toggleChat = useCallback(() => {
    if (!isDesktop) {
      setMobileTab((prev) => (prev === "chat" ? "editor" : "chat"));
      return;
    }
    if (settings.layout.rightCollapsed) {
      rightPanelRef.current?.expand();
      updateLayout({ rightCollapsed: false, rightActiveTab: "chat" });
    } else if (settings.layout.rightActiveTab !== "chat") {
      updateLayout({ rightActiveTab: "chat" });
    } else {
      rightPanelRef.current?.collapse();
      updateLayout({ rightCollapsed: true });
    }
  }, [
    isDesktop,
    settings.layout.rightCollapsed,
    settings.layout.rightActiveTab,
    rightPanelRef,
    updateLayout,
  ]);

  const toggleConsole = useCallback(() => {
    if (!isDesktop) {
      setMobileTab((prev) => (prev === "console" ? "editor" : "console"));
      return;
    }
    if (settings.layout.consoleCollapsed) {
      consolePanelRef.current?.expand();
      updateLayout({ consoleCollapsed: false });
    } else {
      consolePanelRef.current?.collapse();
      setIsConsoleExpanded(false);
      updateLayout({ consoleCollapsed: true });
    }
  }, [isDesktop, settings.layout.consoleCollapsed, consolePanelRef, updateLayout]);

  const handleToggleConsoleExpand = useCallback(() => {
    if (!isDesktop) return;
    if (isConsoleExpanded) {
      const restorePct = Math.round(
        Math.min(55, Math.max(12, previousConsoleHeightPctRef.current || 22))
      );
      if (consolePanelRef.current?.isCollapsed()) {
        consolePanelRef.current.expand();
      }
      consolePanelRef.current?.resize(`${restorePct}%`);
      setIsConsoleExpanded(false);
      updateLayout({ consoleCollapsed: false, consoleHeightPct: restorePct });
    } else {
      const currentPct = settings.layout.consoleHeightPct;
      if (currentPct >= 12 && currentPct < 60) {
        previousConsoleHeightPctRef.current = currentPct;
      } else {
        previousConsoleHeightPctRef.current = 22;
      }
      if (consolePanelRef.current?.isCollapsed()) {
        consolePanelRef.current.expand();
      }
      consolePanelRef.current?.resize("65%");
      setIsConsoleExpanded(true);
      updateLayout({ consoleCollapsed: false, consoleHeightPct: 65 });
    }
  }, [
    isDesktop,
    isConsoleExpanded,
    settings.layout.consoleHeightPct,
    consolePanelRef,
    updateLayout,
  ]);

  const handleResetLayout = useCallback(() => {
    resetLayout();
    setIsConsoleExpanded(false);
    previousConsoleHeightPctRef.current = 22;
    if (!isDesktop) {
      setMobileTab("editor");
    }
  }, [resetLayout, isDesktop]);

  // Global workspace keyboard shortcuts (Ctrl+B, Ctrl+J, Ctrl+,)
  // Allow Ctrl+B and Ctrl+J inside Monaco's editor textarea (.inputarea) so panel
  // toggles match VS Code ergonomics, while still ignoring regular inputs/textareas.
  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod || e.shiftKey || e.altKey) {
        return;
      }

      const keyLower = e.key.toLowerCase();
      if (keyLower !== "b" && keyLower !== "j" && e.key !== ",") {
        return;
      }

      const target = e.target as HTMLElement | null;
      const isMonacoEditorInput = Boolean(
        target?.classList?.contains("inputarea") && target?.closest?.(".monaco-editor")
      );
      if (target && !isMonacoEditorInput) {
        const tagName = target.tagName;
        if (
          tagName === "INPUT" ||
          tagName === "TEXTAREA" ||
          tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(target.closest?.(".monaco-editor")) ||
          Boolean(target.closest?.("[role='textbox']"))
        ) {
          return; // Never hijack typing inside regular inputs, textareas, or Monaco widgets
        }
      }

      if (keyLower === "b") {
        e.preventDefault();
        e.stopPropagation();
        toggleMembers();
      } else if (keyLower === "j") {
        e.preventDefault();
        e.stopPropagation();
        toggleChat();
      } else if (e.key === "," && !isMonacoEditorInput) {
        e.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts, { capture: true });
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcuts, { capture: true });
  }, [toggleMembers, toggleChat, openSettings]);
  const [lifecycleNotice, setLifecycleNotice] = useState<{
    type: "removed" | "deleted" | "ended";
    message: string;
  } | null>(null);

  const currentMemberRef = useRef(currentMember);
  useEffect(() => {
    currentMemberRef.current = currentMember;
  }, [currentMember]);

  // Sync client hook: only enabled when visitor is an active room member with valid 24-char ObjectId
  const roomId = room && "id" in room && isValidRoomId(room.id) ? room.id : null;
  const isSyncEnabled = Boolean(currentMember && roomId);
  const sync = useRoomSync({ roomId, enabled: isSyncEnabled });

  // Room socket hook: enabled only when visitor is an active room member with valid 24-char ObjectId
  const isSocketEnabled = Boolean(currentMember && roomId && slug);
  const roomSocket = useRoomSocket({
    roomId,
    slug: slug ?? null,
    currentMember,
    enabled: isSocketEnabled,
    onRoomJoined: () => {
      void refreshRoom().catch(() => {});
    },
    onRoleChanged: (newRole: UserRole, memberId?: string) => {
      const myId = currentMemberRef.current?.id;
      const myMemberId = (currentMemberRef.current as { memberId?: string })?.memberId;
      if (
        !memberId ||
        (myId && memberId === myId) ||
        (myMemberId && memberId === myMemberId)
      ) {
        setCurrentMember((prev) => (prev ? { ...prev, role: newRole } : prev));
      }
      setMembers((prev) =>
        prev.map((m) =>
          !memberId ||
          m.id === memberId ||
          (m as { memberId?: string }).memberId === memberId
            ? { ...m, role: newRole }
            : m
        )
      );
    },
    onMemberRemoved: (memberId: string) => {
      const myId = currentMemberRef.current?.id;
      const myMemberId = (currentMemberRef.current as { memberId?: string })?.memberId;
      if ((myId && memberId === myId) || (myMemberId && memberId === myMemberId)) {
        setLifecycleNotice({
          type: "removed",
          message: "You have been removed from this room by the host.",
        });
      } else {
        setMembers((prev) =>
          prev.filter(
            (m) => m.id !== memberId && (m as { memberId?: string }).memberId !== memberId
          )
        );
      }
    },
    onMemberJoined: (newMember) => {
      if (!newMember || typeof newMember !== "object") return;
      const memberId =
        typeof newMember.memberId === "string" ? newMember.memberId.trim() : "";
      if (!memberId) return;

      setMembers((prev) => {
        if (
          prev.some(
            (m) => m.id === memberId || (m as { memberId?: string }).memberId === memberId
          )
        ) {
          return prev;
        }
        return [
          ...prev,
          {
            id: memberId,
            memberId,
            displayName: newMember.displayName || "Member",
            role: newMember.role || "editor",
            isGuest: Boolean(newMember.isGuest),
            isOnline: true,
            joinedAt: newMember.joinedAt || new Date().toISOString(),
            lastSeenAt: newMember.lastSeenAt,
          },
        ];
      });
      void refreshRoom().catch(() => {});
    },
    onPresenceSnapshot: (payload) => {
      const onlineSet = new Set<string>();
      for (const p of payload.members) {
        if (p.isOnline) {
          if (p.memberId) onlineSet.add(p.memberId);
          if ((p as { memberDocId?: string }).memberDocId) {
            onlineSet.add((p as { memberDocId?: string }).memberDocId!);
          }
        }
      }
      setMembers((prev) =>
        prev.map((m) => {
          const isOnline =
            onlineSet.has(m.id) || (m.memberId ? onlineSet.has(m.memberId) : false);
          return { ...m, isOnline };
        })
      );
    },
    onPresenceStatus: (payload) => {
      const docId = (payload as { memberDocId?: string }).memberDocId;
      setMembers((prev) =>
        prev.map((m) => {
          const matches =
            (docId && m.id === docId) ||
            m.id === payload.memberId ||
            (m as { memberId?: string }).memberId === payload.memberId;
          return matches ? { ...m, isOnline: payload.isOnline } : m;
        })
      );
    },
    onMemberLeft: (memberId: string, reason?: string) => {
      const myId = currentMemberRef.current?.id;
      const myMemberId = (currentMemberRef.current as { memberId?: string })?.memberId;
      if (
        (myId && memberId === myId && (reason === "removed" || reason === "kicked")) ||
        (myMemberId &&
          memberId === myMemberId &&
          (reason === "removed" || reason === "kicked"))
      ) {
        setLifecycleNotice({
          type: "removed",
          message:
            reason === "kicked"
              ? "You have been temporarily removed from this room by the host."
              : "You have been removed from this room by the host.",
        });
      } else {
        setMembers((prev) =>
          prev.filter(
            (m) => m.id !== memberId && (m as { memberId?: string }).memberId !== memberId
          )
        );
      }
    },
    onRoomEnded: () => {
      setRoom((prev) => (prev ? { ...prev, status: "ended" } : prev));
      setLifecycleNotice((prev) =>
        prev?.type === "removed" || prev?.type === "deleted"
          ? prev
          : {
              type: "ended",
              message: "This room has ended and is now in read-only mode.",
            }
      );
    },
    onRoomDeleted: () => {
      setLifecycleNotice({
        type: "deleted",
        message: "This practice room has been deleted.",
      });
    },
    onMembersUpdated: (updatedMembers) => {
      setMembers(updatedMembers);
    },
    onRunQueued: (payload) => {
      setRunState((prev) => {
        if (
          prev.runId === payload.runId &&
          (prev.status === "running" || prev.status === "finished")
        ) {
          return prev;
        }
        return {
          ...INITIAL_CONSOLE_RUN_STATE,
          status: "queued",
          runId: payload.runId,
          language: payload.language,
          queuePosition: payload.queuePosition,
          runBy: payload.runBy,
        };
      });
    },
    onRunStarted: (payload) => {
      setRunState((prev) => {
        if (prev.runId === payload.runId && prev.status === "finished") {
          return prev;
        }
        return {
          ...INITIAL_CONSOLE_RUN_STATE,
          status: "running",
          runId: payload.runId,
          language: payload.language,
          queuePosition: null,
          runBy: payload.runBy,
        };
      });
    },
    onRunFinished: (payload) => {
      if (myPendingRunIdRef.current === payload.runId) {
        myPendingRunIdRef.current = null;
      }
      setRunState({
        status: "finished",
        runId: payload.runId,
        language: payload.language,
        queuePosition: null,
        verdict: payload.verdict,
        stdout: payload.stdout,
        stderr: payload.stderr,
        truncated: payload.truncated,
        stdoutTruncated: payload.stdoutTruncated,
        stderrTruncated: payload.stderrTruncated,
        exitCode: payload.exitCode,
        signal: payload.signal,
        durationMs: payload.durationMs,
        compileDurationMs: payload.compileDurationMs,
        runBy: payload.runBy,
        finishedAt: payload.finishedAt,
        errorKind: null,
        errorMessage: null,
        retryAfterSec: null,
      });
    },
    syncProvider: sync.provider,
  });

  // Single Socket.IO owner for Follow Mode (PRD FM-1..FM-3, zero persistence)
  const roomFollow = useRoomFollow({
    socketRef: roomSocket.socketRef,
    connectionStatus: roomSocket.connectionStatus,
    roomId,
    members,
    onStartFollowOnMobile: () => {
      if (!isDesktop) {
        setMobileTab("editor");
      }
    },
  });

  // Hydrate latest room run once per active membership for late joiners (EX-7)
  useEffect(() => {
    if (!currentMember || !slug) return;
    const key = `${slug}:${currentMember.id}`;
    if (hydratedLatestRunKeyRef.current === key) return;
    hydratedLatestRunKeyRef.current = key;

    let cancelled = false;
    void runApi
      .getLatestRun(slug)
      .then((latest) => {
        if (cancelled || !latest) return;
        setRunState((prev) =>
          prev.status === "idle" ? toConsoleStateFromRecord(latest) : prev
        );
      })
      .catch(() => {
        // Non-fatal: room continues cleanly without pre-existing run state
      });

    return () => {
      cancelled = true;
    };
  }, [currentMember, slug]);

  const handleClearConsole = useCallback(() => {
    setRunState((prev) => ({
      ...INITIAL_CONSOLE_RUN_STATE,
      language: prev.language,
    }));
  }, []);

  const handleRunCode = useCallback(
    async (explicitStdin?: string) => {
      if (explicitStdin === undefined && runSamplesRef.current) {
        await runSamplesRef.current();
        return;
      }
      if (!slug || !currentMember || isSubmittingRun) return;
      if (currentMember.role === "viewer") return;
      const roomEndedNow = Boolean(
        roomSocket.isRoomEnded ||
        (room &&
          "status" in room &&
          (room.status === "ended" || room.status === "archived")) ||
        lifecycleNotice?.type === "ended"
      );
      if (roomEndedNow) return;

      // Ensure Console pane is visible when a run is triggered
      if (isDesktop && settings.layout.consoleCollapsed) {
        consolePanelRef.current?.expand();
        updateLayout({ consoleCollapsed: false });
      } else if (!isDesktop && mobileTab !== "console") {
        setMobileTab("console");
      }

      const activeLang: SupportedEditorLanguage =
        selectedLanguage ?? (room?.language as SupportedEditorLanguage) ?? "python";
      const code = readActiveDocCode(sync.doc, attachedProblemId, activeLang);
      if (!code.trim()) {
        setRunState((prev) => ({
          ...INITIAL_CONSOLE_RUN_STATE,
          language: activeLang,
          status: "failed",
          errorKind: "error",
          errorMessage: "Write some code in the editor before running.",
          stdout: prev.stdout,
          stderr: prev.stderr,
        }));
        return;
      }

      const usedStdin = explicitStdin !== undefined ? explicitStdin : stdinRef.current;
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;

      setIsSubmittingRun(true);
      try {
        const res = await runApi.runCode(
          slug,
          {
            language: activeLang,
            source: code,
            stdin: usedStdin,
          },
          idempotencyKey
        );
        myPendingRunIdRef.current = res.runId;
        setRunState((prev) => {
          if (
            prev.runId === res.runId &&
            (prev.status === "running" || prev.status === "finished")
          ) {
            return prev;
          }
          return {
            ...INITIAL_CONSOLE_RUN_STATE,
            status: "queued",
            runId: res.runId,
            language: activeLang,
            queuePosition: res.queuePosition,
            runBy: {
              id: user?.id || currentMember.id,
              displayName:
                currentMember.displayName || user?.displayName || guestName || "You",
              type: currentMember.isGuest ? "guest" : "user",
            },
          };
        });
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (err.status === 429) {
            setRunState((prev) => ({
              ...prev,
              status: "failed",
              errorKind: "rate_limit",
              retryAfterSec: err.retryAfterSec ?? 60,
              errorMessage: err.message,
            }));
          } else if (
            err.status === 503 ||
            err.code === "SANDBOX_UNAVAILABLE" ||
            err.code === "RUNNER_BUSY" ||
            err.code === "RUN_QUEUE_FULL"
          ) {
            setRunState((prev) => ({
              ...prev,
              status: "failed",
              errorKind: "unavailable",
              retryAfterSec: null,
              errorMessage: "Run is unavailable right now. You can keep editing.",
            }));
          } else {
            setRunState((prev) => ({
              ...prev,
              status: "failed",
              errorKind: "error",
              retryAfterSec: null,
              errorMessage: err.message,
            }));
          }
        } else {
          setRunState((prev) => ({
            ...prev,
            status: "failed",
            errorKind: "unavailable",
            retryAfterSec: null,
            errorMessage: "Run is unavailable right now. You can keep editing.",
          }));
        }
      } finally {
        setIsSubmittingRun(false);
      }
    },
    [
      slug,
      currentMember,
      isSubmittingRun,
      roomSocket.isRoomEnded,
      room,
      lifecycleNotice?.type,
      selectedLanguage,
      sync.doc,
      user?.id,
      user?.displayName,
      guestName,
      isDesktop,
      settings.layout.consoleCollapsed,
      mobileTab,
      consolePanelRef,
      updateLayout,
    ]
  );

  // Expose sync handle for integration and E2E collaboration testing ONLY in DEV/test and when VITE_PAIRPREP_E2E=1
  useEffect(() => {
    if (
      import.meta.env.DEV &&
      import.meta.env["VITE_PAIRPREP_E2E"] === "1" &&
      typeof window !== "undefined"
    ) {
      (window as unknown as { __pairprep_sync?: unknown }).__pairprep_sync = {
        doc: sync.doc,
        provider: sync.provider,
        status: sync.status,
        isSynced: sync.isSynced,
        error: sync.error,
      };
      return () => {
        delete (window as unknown as { __pairprep_sync?: unknown }).__pairprep_sync;
      };
    }
    return undefined;
  }, [sync.doc, sync.provider, sync.status, sync.isSynced, sync.error]);

  // Rate limit countdown effect
  useEffect(() => {
    let meta = document.querySelector('meta[name="robots"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "noindex, nofollow");
    return () => {
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta) {
        meta.setAttribute("content", "index, follow");
      }
    };
  }, []);

  useEffect(() => {
    if (countdown === null || countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown((prev) => (prev && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  const fetchRoom = useCallback(async () => {
    if (!slug || rotatedSlugRef.current === slug) return;
    setIsLoading(true);
    setError(null);

    try {
      const reqStart = performance.now();
      const res = await apiClient.get<{
        room: RoomDto | PublicRoomDto;
        currentMember?: RoomMemberDetailDto;
        members?: RoomMemberDetailDto[];
        onlineMemberCount?: number;
        serverTime?: string;
        serverNow?: string;
        interview?: InterviewStateDto;
      }>(`/rooms/${slug}`);
      const reqEnd = performance.now();

      const authoritativeNow = res.serverNow ?? res.serverTime;
      if (authoritativeNow) {
        const roundTripMs = reqEnd - reqStart;
        const serverMs = new Date(authoritativeNow).getTime();
        serverOffsetRef.current = serverMs - (Date.now() - roundTripMs / 2);
      }
      if (res.room.type !== "interview") {
        setInterviewState(null);
      } else if (authoritativeNow) {
        if (applyMonotonicServerNow(authoritativeNow) && res.interview) {
          setInterviewState(res.interview);
        }
      } else if (res.interview) {
        setInterviewState(res.interview);
      }

      setRoom(res.room);
      setCurrentMember(res.currentMember ?? null);
      setMembers(res.members ?? []);
      if (typeof res.onlineMemberCount === "number") {
        setOnlineMemberCount(res.onlineMemberCount);
      }
      document.title = `${res.room.title} · PairPrep`;
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (
          err.code === "MEMBER_BANNED" ||
          (err.status === 403 && err.code === "MEMBER_BANNED")
        ) {
          setLifecycleNotice({
            type: "removed",
            message:
              "You have been removed from this room by the host and cannot rejoin.",
          });
          return;
        }
        if (
          err.code === "MEMBER_BANNED" ||
          (err.status === 403 && err.code === "MEMBER_BANNED")
        ) {
          setLifecycleNotice({
            type: "removed",
            message:
              "You have been removed from this room by the host and cannot rejoin.",
          });
          return;
        }
        setError({
          code: err.code,
          message: err.message,
          retryAfterSec: err.retryAfterSec,
        });
        if (err.status === 429 && err.retryAfterSec) {
          setCountdown(err.retryAfterSec);
        }
      } else {
        setError({
          code: "UNKNOWN_ERROR",
          message: "Failed to connect to room. Please try again.",
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    fetchRoom();
  }, [fetchRoom]);

  // Background participant refresh helper (silent refresh without loading skeletons)
  const refreshRoom = useCallback(async () => {
    if (!slug) return;
    try {
      const reqStart = performance.now();
      const res = await apiClient.get<{
        room: RoomDto | PublicRoomDto;
        currentMember?: RoomMemberDetailDto;
        members?: RoomMemberDetailDto[];
        onlineMemberCount?: number;
        serverTime?: string;
        serverNow?: string;
        interview?: InterviewStateDto;
      }>(`/rooms/${slug}`);
      const reqEnd = performance.now();

      const authoritativeNow = res.serverNow ?? res.serverTime;
      if (authoritativeNow) {
        const roundTripMs = reqEnd - reqStart;
        const serverMs = new Date(authoritativeNow).getTime();
        serverOffsetRef.current = serverMs - (Date.now() - roundTripMs / 2);
      }
      if (res.room.type !== "interview") {
        setInterviewState(null);
      } else if (authoritativeNow) {
        if (applyMonotonicServerNow(authoritativeNow) && res.interview) {
          setInterviewState(res.interview);
        }
      } else if (res.interview) {
        setInterviewState(res.interview);
      }

      setRoom(res.room);
      setCurrentMember(res.currentMember ?? null);
      setMembers(res.members ?? []);
      if (typeof res.onlineMemberCount === "number") {
        setOnlineMemberCount(res.onlineMemberCount);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 429 && err.retryAfterSec) {
        setCountdown(err.retryAfterSec);
      }
      throw err;
    }
  }, [slug]);

  // Event-driven participant synchronization with 30s fallback & 429 backoff (Finding 1 / ROOM-5)
  // When socket is connected, fallback polling is disabled; if disconnected/error, 30s fallback is active.
  useParticipantSync({
    enabled: Boolean(currentMember && slug),
    slug: slug ?? null,
    provider: sync.provider,
    localClientId: sync.doc?.clientID,
    onRefresh: refreshRoom,
    socketStatus: roomSocket.connectionStatus,
    fallbackIntervalMs: import.meta.env["VITE_PAIRPREP_E2E"] === "1" ? 4000 : 30000,
    debounceMs: 500,
  });

  // When Hocuspocus connects or reconnects, refresh room to sync live presence without waiting (Phase 4.3)
  const prevSyncStatusRef = useRef(sync.status);
  useEffect(() => {
    if (prevSyncStatusRef.current !== "connected" && sync.status === "connected") {
      void refreshRoom().catch(() => {});
    }
    prevSyncStatusRef.current = sync.status;
  }, [sync.status, refreshRoom]);

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleJoin = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!slug || isJoining || countdown) return;

    setIsJoining(true);
    setJoinError(null);

    const displayName = user ? user.displayName : guestName.trim();
    if (!user && (!displayName || displayName.length < 1 || displayName.length > 40)) {
      setJoinError("Display name must be between 1 and 40 characters.");
      setIsJoining(false);
      return;
    }

    try {
      const res = await apiClient.post<{
        room: RoomDto;
        currentMember: RoomMemberDetailDto;
      }>(`/rooms/${slug}/join`, { displayName });

      setRoom(res.room);
      setCurrentMember(res.currentMember);
      fetchRoom();
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (
          err.code === "MEMBER_BANNED" ||
          (err.status === 403 && err.code === "MEMBER_BANNED")
        ) {
          setLifecycleNotice({
            type: "removed",
            message:
              "You have been removed from this room by the host and cannot rejoin.",
          });
          return;
        }
        if (
          err.code === "MEMBER_BANNED" ||
          (err.status === 403 && err.code === "MEMBER_BANNED")
        ) {
          setLifecycleNotice({
            type: "removed",
            message:
              "You have been removed from this room by the host and cannot rejoin.",
          });
          return;
        }
        if (
          err.code === "ROOM_FULL" ||
          err.code === "INTERVIEW_ROOM_FULL" ||
          err.status === 409
        ) {
          const isInterviewFull = err.code === "INTERVIEW_ROOM_FULL";
          setRoom((prev) =>
            prev ? { ...prev, memberCount: isInterviewFull ? 2 : 6 } : prev
          );
          setError({
            code: isInterviewFull ? "INTERVIEW_ROOM_FULL" : "ROOM_FULL",
            message: isInterviewFull
              ? "This interview room is full (maximum 1 interviewer and 1 candidate)."
              : "This room has reached its maximum capacity of 6 participants.",
          });
        } else if (err.status === 429 && err.retryAfterSec) {
          setCountdown(err.retryAfterSec);
          setJoinError(`Too many join attempts. Please wait ${err.retryAfterSec}s.`);
        } else {
          setJoinError(err.message);
        }
      } else {
        setJoinError("Failed to join room. Please try again.");
      }
    } finally {
      setIsJoining(false);
    }
  };

  const handleLeaveRoom = async () => {
    if (!slug || isLeaving) return;
    try {
      setIsLeaving(true);
      setLeaveError(null);
      await roomApi.leaveRoom(slug);
      setIsLeaveModalOpen(false);
      navigate("/problems");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to leave room";
      setLeaveError(message);
    } finally {
      setIsLeaving(false);
    }
  };

  const handleEndRoom = async () => {
    if (!slug || isEnding) return;
    try {
      setIsEnding(true);
      setEndError(null);
      if (scorecardFlushRef.current) {
        await scorecardFlushRef.current();
      }
      const res = await roomApi.endRoom(slug);
      setRoom((prev) => (prev ? { ...prev, status: "ended" } : prev));
      if (res.serverNow) {
        applyMonotonicServerNow(res.serverNow);
      }
      if (res.interview) {
        setInterviewState(res.interview as InterviewStateDto);
      }
      setInterviewError(null);
      setLifecycleNotice({
        type: "ended",
        message: "This room has ended and is now in read-only mode.",
      });
      setIsEndModalOpen(false);
      if (
        features.scorecard &&
        room?.type === "interview" &&
        !didNavigateSummaryRef.current
      ) {
        didNavigateSummaryRef.current = true;
        navigate(`/r/${encodeURIComponent(slug)}/summary`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to end session";
      setEndError(message);
    } finally {
      setIsEnding(false);
    }
  };

  const handleToggleCandidateReady = useCallback(
    async (ready: boolean) => {
      if (!slug || isInterviewBusy) return;
      setIsInterviewBusy(true);
      setInterviewError(null);
      try {
        const res = await apiClient.post<{
          room: RoomDto;
          interview: InterviewStateDto;
          serverNow: string;
        }>(
          `/rooms/${slug}/interview/ready`,
          { ready },
          { idempotencyKey: crypto.randomUUID() }
        );
        if (applyMonotonicServerNow(res.serverNow)) {
          setInterviewState(res.interview);
          setRoom(res.room);
        }
      } catch (err) {
        setInterviewError(
          err instanceof Error ? err.message : "Failed to update ready state"
        );
      } finally {
        setIsInterviewBusy(false);
      }
    },
    [slug, isInterviewBusy, applyMonotonicServerNow]
  );

  const handleStartInterview = useCallback(async () => {
    if (!slug || isInterviewBusy) return;
    setIsInterviewBusy(true);
    setInterviewError(null);
    try {
      const res = await apiClient.post<{
        room: RoomDto;
        interview: InterviewStateDto;
        serverNow: string;
      }>(`/rooms/${slug}/interview/start`, {}, { idempotencyKey: crypto.randomUUID() });
      if (applyMonotonicServerNow(res.serverNow)) {
        setInterviewState(res.interview);
        setRoom(res.room);
      }
    } catch (err) {
      setInterviewError(err instanceof Error ? err.message : "Failed to start interview");
    } finally {
      setIsInterviewBusy(false);
    }
  }, [slug, isInterviewBusy, applyMonotonicServerNow]);

  const handleInterviewTimerAction = useCallback(
    async (action: "pause" | "resume" | "extend", extendSec?: number) => {
      if (!slug || isInterviewBusy) return;
      setIsInterviewBusy(true);
      setInterviewError(null);
      try {
        const body = action === "extend" ? { action, extendSec } : { action };
        const res = await apiClient.post<{
          room: RoomDto;
          interview: InterviewStateDto;
          serverNow: string;
        }>(`/rooms/${slug}/interview/timer`, body, {
          idempotencyKey: crypto.randomUUID(),
        });
        if (applyMonotonicServerNow(res.serverNow)) {
          setInterviewState(res.interview);
          setRoom(res.room);
        }
      } catch (err) {
        setInterviewError(
          err instanceof Error ? err.message : "Failed to update interview timer"
        );
      } finally {
        setIsInterviewBusy(false);
      }
    },
    [slug, isInterviewBusy, applyMonotonicServerNow]
  );

  const handleInterviewSettingsPatch = useCallback(
    async (patch: { candidateCanEdit?: boolean; autocompleteEnabled?: boolean }) => {
      if (!slug || isInterviewBusy) return;
      setIsInterviewBusy(true);
      setInterviewError(null);
      try {
        const res = await apiClient.patch<{
          room: RoomDto;
          interview: InterviewStateDto;
          serverNow: string;
        }>(`/rooms/${slug}/interview/settings`, patch, {
          idempotencyKey: crypto.randomUUID(),
        });
        if (applyMonotonicServerNow(res.serverNow)) {
          setInterviewState(res.interview);
          setRoom(res.room);
        }
      } catch (err) {
        setInterviewError(
          err instanceof Error ? err.message : "Failed to update interview settings"
        );
      } finally {
        setIsInterviewBusy(false);
      }
    },
    [slug, isInterviewBusy, applyMonotonicServerNow]
  );

  // Fetch room-scoped problem statement (works for guest candidates & private PB-4 problems)
  const attachedProblemId = room && "problemId" in room ? (room.problemId ?? null) : null;

  useEffect(() => {
    if (!currentMember || !slug || !attachedProblemId) {
      setProblemDetail(null);
      setProblemError(null);
      setProblemLoading(false);
      return;
    }
    let cancelled = false;
    setProblemLoading(true);
    setProblemError(null);
    problemApi
      .getRoomProblem(slug)
      .then((detail) => {
        if (!cancelled) setProblemDetail(detail);
      })
      .catch((err) => {
        if (cancelled) return;
        setProblemDetail(null);
        setProblemError(
          err instanceof ApiClientError
            ? err.message
            : "This problem is no longer available."
        );
      })
      .finally(() => {
        if (!cancelled) setProblemLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentMember, slug, attachedProblemId]);

  // Auto-open desktop Problem Panel once per room load when a problem is attached
  useEffect(() => {
    if (!isDesktop || !currentMember || !roomId || !attachedProblemId) return;
    if (autoOpenedProblemSlugRef.current === roomId) return;
    autoOpenedProblemSlugRef.current = roomId;
    if (settings.layout.problemCollapsed) {
      problemPanelRef.current?.expand();
      updateLayout({ problemCollapsed: false });
    }
  }, [
    isDesktop,
    currentMember,
    roomId,
    attachedProblemId,
    settings.layout.problemCollapsed,
    problemPanelRef,
    updateLayout,
  ]);

  const fetchSubmissions = useCallback(async () => {
    if (!slug || !currentMember) return;
    setIsLoadingSubmissions(true);
    try {
      const res = await submissionApi.listForRoom(slug, { limit: 20 });
      setRoomSubmissions(res.items);
      if (res.items.length > 0) {
        setLatestSubmission((prev) => prev ?? res.items[0]!);
        setJudgeStatus((prev) => (prev === "idle" ? "finished" : prev));
      }
    } catch {
      // Non-fatal
    } finally {
      setIsLoadingSubmissions(false);
    }
  }, [slug, currentMember]);

  useEffect(() => {
    if (!currentMember || !slug || !attachedProblemId) return;
    void fetchSubmissions();
  }, [currentMember, slug, attachedProblemId, fetchSubmissions]);

  const handleUseSampleStdin = useCallback(
    (sampleInput: string) => {
      setStdinText(sampleInput);
      setConsoleActiveTab("input");
      if (isDesktop && settings.layout.consoleCollapsed) {
        consolePanelRef.current?.expand();
        updateLayout({ consoleCollapsed: false });
      } else if (!isDesktop && mobileTab !== "console") {
        setMobileTab("console");
      }
    },
    [
      isDesktop,
      settings.layout.consoleCollapsed,
      consolePanelRef,
      updateLayout,
      mobileTab,
    ]
  );

  const isFunctionMode = Boolean(
    problemDetail?.executionMode === "function" &&
    problemDetail.paramMeta &&
    problemDetail.paramMeta.length > 0
  );

  const canonicalSamples = useMemo(
    () =>
      isFunctionMode && problemDetail ? problemDetail.samples.map((s) => s.input) : [],
    [isFunctionMode, problemDetail]
  );

  // Guard #3: Reset sample-run state whenever attachedProblemId or roomId changes
  useEffect(() => {
    setSampleCases([]);
    setSelectedSampleCaseIndex(0);
    setSampleRunStatus("idle");
    setSampleRunQueuePosition(null);
    setSampleRunErrorMessage(null);
    setSampleRunResult(null);
    activeSampleRunIdRef.current = null;
    lastFinishedSampleRunIdRef.current = null;
  }, [attachedProblemId, roomId]);

  // Hydrate default sample cases when a function-mode problem loads; reset tabs otherwise
  useEffect(() => {
    if (!isFunctionMode || !problemDetail) {
      setConsoleActiveTab((prev) =>
        prev === "testcase" || prev === "test_result" ? "output" : prev
      );
      return;
    }
    setSampleCases(
      problemDetail.samples.map((s, i) => ({
        caseIndex: i,
        input: s.input,
        isCustom: false,
      }))
    );
    setSelectedSampleCaseIndex(0);
    setConsoleActiveTab((prev) =>
      prev === "output" || prev === "errors" || prev === "input" ? "testcase" : prev
    );
  }, [isFunctionMode, problemDetail]);

  const handleLoadSampleTestcase = useCallback(
    (caseIndex: number) => {
      setSelectedSampleCaseIndex(caseIndex);
      setConsoleActiveTab("testcase");
      if (isDesktop && settings.layout.consoleCollapsed) {
        consolePanelRef.current?.expand();
        updateLayout({ consoleCollapsed: false });
      } else if (!isDesktop && mobileTab !== "console") {
        setMobileTab("console");
      }
    },
    [
      isDesktop,
      settings.layout.consoleCollapsed,
      consolePanelRef,
      updateLayout,
      mobileTab,
    ]
  );

  const handleRunSamples = useCallback(async () => {
    if (
      !slug ||
      !currentMember ||
      !attachedProblemId ||
      !isFunctionMode ||
      sampleRunStatus === "queued" ||
      sampleRunStatus === "running"
    ) {
      return;
    }
    if (currentMember.role === "viewer") return;
    const roomEndedNow = Boolean(
      roomSocket.isRoomEnded ||
      (room &&
        "status" in room &&
        (room.status === "ended" || room.status === "archived")) ||
      lifecycleNotice?.type === "ended"
    );
    if (roomEndedNow) return;

    setConsoleActiveTab("test_result");
    if (isDesktop && settings.layout.consoleCollapsed) {
      consolePanelRef.current?.expand();
      updateLayout({ consoleCollapsed: false });
    } else if (!isDesktop && mobileTab !== "console") {
      setMobileTab("console");
    }

    const activeLang: SupportedEditorLanguage =
      selectedLanguage ?? (room?.language as SupportedEditorLanguage) ?? "python";
    const code = readActiveDocCode(sync.doc, attachedProblemId, activeLang);
    if (!code.trim()) {
      setSampleRunStatus("failed");
      setSampleRunErrorMessage("Write some code in the editor before running.");
      return;
    }

    setSampleRunErrorMessage(null);
    setSampleRunStatus("queued");
    setSampleRunQueuePosition(null);
    try {
      const res = await runSamplesApi(
        slug,
        {
          language: activeLang,
          source: code,
          cases: [...sampleCases],
        },
        crypto.randomUUID()
      );
      if (lastFinishedSampleRunIdRef.current !== res.sampleRunId) {
        const alreadyKnown = activeSampleRunIdRef.current === res.sampleRunId;
        activeSampleRunIdRef.current = res.sampleRunId;
        setSampleRunStatus((prev) =>
          prev === "running" || prev === "finished" ? prev : "queued"
        );
        if (!alreadyKnown) {
          setSampleRunQueuePosition(res.queuePosition);
        }
      }
    } catch (err) {
      activeSampleRunIdRef.current = null;
      setSampleRunStatus("failed");
      setSampleRunErrorMessage(
        err instanceof ApiClientError
          ? err.status === 429 && err.retryAfterSec
            ? `Rate limit reached. Retry in ${err.retryAfterSec}s.`
            : err.message
          : "Sample run failed. Please try again."
      );
    }
  }, [
    slug,
    currentMember,
    attachedProblemId,
    isFunctionMode,
    sampleRunStatus,
    roomSocket.isRoomEnded,
    room,
    lifecycleNotice?.type,
    isDesktop,
    settings.layout.consoleCollapsed,
    consolePanelRef,
    updateLayout,
    mobileTab,
    selectedLanguage,
    sync.doc,
    sampleCases,
  ]);

  useEffect(() => {
    runSamplesRef.current = isFunctionMode ? handleRunSamples : null;
  }, [isFunctionMode, handleRunSamples]);

  const handleAttachProblem = useCallback(
    async (problemId: string | null) => {
      if (!slug || !currentMember) return;
      try {
        const res = await problemApi.attachToRoom(slug, problemId);
        setRoom((prev) => (prev ? { ...(res.room as RoomDto) } : prev));
        setProblemError(null);
      } catch (err) {
        setProblemError(
          err instanceof ApiClientError ? err.message : "Failed to update room problem."
        );
      }
    },
    [slug, currentMember]
  );

  const handleSubmitCode = useCallback(async () => {
    if (!slug || !currentMember || !attachedProblemId || isSubmittingJudge) return;
    if (currentMember.role === "viewer") return;
    const roomEndedNow = Boolean(
      roomSocket.isRoomEnded ||
      (room &&
        "status" in room &&
        (room.status === "ended" || room.status === "archived")) ||
      lifecycleNotice?.type === "ended"
    );
    if (roomEndedNow) return;

    setConsoleActiveTab("results");
    if (isDesktop && settings.layout.consoleCollapsed) {
      consolePanelRef.current?.expand();
      updateLayout({ consoleCollapsed: false });
    } else if (!isDesktop && mobileTab !== "console") {
      setMobileTab("console");
    }

    const activeLang: SupportedEditorLanguage =
      selectedLanguage ?? (room?.language as SupportedEditorLanguage) ?? "python";
    const code = readActiveDocCode(sync.doc, attachedProblemId, activeLang);
    if (!code.trim()) {
      setJudgeStatus("failed");
      setJudgeErrorMessage("Write some code in the editor before submitting.");
      return;
    }

    setIsSubmittingJudge(true);
    setJudgeErrorMessage(null);
    setJudgeStatus("queued");
    setJudgeQueuePosition(null);
    try {
      const res = await submissionApi.submit(
        slug,
        { language: activeLang, source: code },
        crypto.randomUUID()
      );
      setJudgeStatus((prev) => (prev === "finished" ? prev : "queued"));
      setJudgeQueuePosition(res.queuePosition);
    } catch (err) {
      setJudgeStatus("failed");
      setJudgeErrorMessage(
        err instanceof ApiClientError
          ? err.status === 429 && err.retryAfterSec
            ? `Rate limit reached. Retry in ${err.retryAfterSec}s.`
            : err.message
          : "Submission failed. Please try again."
      );
    } finally {
      setIsSubmittingJudge(false);
    }
  }, [
    slug,
    currentMember,
    attachedProblemId,
    isSubmittingJudge,
    roomSocket.isRoomEnded,
    room,
    lifecycleNotice?.type,
    isDesktop,
    settings.layout.consoleCollapsed,
    consolePanelRef,
    updateLayout,
    mobileTab,
    selectedLanguage,
    sync.doc,
  ]);

  // Subscribe to real-time judge submit:* and room:problem_changed events
  useEffect(() => {
    const socket = roomSocket.socketRef.current;
    if (!socket || roomSocket.connectionStatus !== "connected") return;

    const onSubmitQueued = (payload: SubmitQueuedEventPayload) => {
      if (payload.roomId !== roomId) return;
      setJudgeErrorMessage(null);
      setJudgeStatus((prev) => (prev === "running" ? prev : "queued"));
      setJudgeQueuePosition(payload.queuePosition);
      setConsoleActiveTab("results");
    };

    const onSubmitStarted = (payload: SubmitStartedEventPayload) => {
      if (payload.roomId !== roomId) return;
      setJudgeErrorMessage(null);
      setJudgeStatus("running");
      setJudgeQueuePosition(null);
      setConsoleActiveTab("results");
    };

    const onSubmitResult = (payload: SubmissionAnyDto) => {
      if (payload.roomId !== roomId) return;
      setLatestSubmission(payload);
      setJudgeStatus("finished");
      setJudgeQueuePosition(null);
      setJudgeErrorMessage(null);
      setRoomSubmissions((prev) => [
        payload,
        ...prev.filter((s) => s.submissionId !== payload.submissionId),
      ]);
      setConsoleActiveTab("results");
    };

    const onProblemChanged = (payload: { roomId: string; problemId: string | null }) => {
      if (payload.roomId !== roomId) return;
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              problemId: payload.problemId ?? undefined,
            }
          : prev
      );
    };

    const onSampleQueued = (payload: SampleRunQueuedEventPayload) => {
      if (payload.roomId !== roomId) return;
      activeSampleRunIdRef.current = payload.sampleRunId;
      setSampleRunErrorMessage(null);
      setSampleRunStatus((prev) => (prev === "running" ? prev : "queued"));
      setSampleRunQueuePosition(payload.queuePosition);
      setConsoleActiveTab("test_result");
    };

    const onSampleStarted = (payload: SampleRunStartedEventPayload) => {
      if (payload.roomId !== roomId) return;
      activeSampleRunIdRef.current = payload.sampleRunId;
      setSampleRunErrorMessage(null);
      setSampleRunStatus("running");
      setSampleRunQueuePosition(null);
      setConsoleActiveTab("test_result");
    };

    const onSampleFinished = (payload: SampleRunRecordDto) => {
      if (payload.roomId !== roomId) return;
      lastFinishedSampleRunIdRef.current = payload.sampleRunId;
      if (activeSampleRunIdRef.current === payload.sampleRunId) {
        activeSampleRunIdRef.current = null;
      }
      setSampleRunResult(payload);
      setSampleRunStatus("finished");
      setSampleRunQueuePosition(null);
      setSampleRunErrorMessage(null);
      setConsoleActiveTab("test_result");
    };

    socket.on("submit:queued", onSubmitQueued);
    socket.on("submit:started", onSubmitStarted);
    socket.on("submit:result", onSubmitResult);
    socket.on(SampleRunServerEventName.QUEUED, onSampleQueued);
    socket.on(SampleRunServerEventName.STARTED, onSampleStarted);
    socket.on(SampleRunServerEventName.FINISHED, onSampleFinished);
    socket.on("room:problem_changed", onProblemChanged);

    // Reconnect recovery for dropped sample_run:* events
    if (slug && activeSampleRunIdRef.current) {
      const pendingId = activeSampleRunIdRef.current;
      void getSampleRunApi(slug, pendingId)
        .then((rec) => {
          if (rec.roomId !== roomId) return;
          if (rec.status === "finished") {
            lastFinishedSampleRunIdRef.current = rec.sampleRunId;
            activeSampleRunIdRef.current = null;
            setSampleRunResult(rec);
            setSampleRunStatus("finished");
            setSampleRunQueuePosition(null);
          } else if (rec.status === "running") {
            setSampleRunStatus("running");
          }
        })
        .catch(() => {
          // Expired or not found
        });
    }

    return () => {
      socket.off("submit:queued", onSubmitQueued);
      socket.off("submit:started", onSubmitStarted);
      socket.off("submit:result", onSubmitResult);
      socket.off(SampleRunServerEventName.QUEUED, onSampleQueued);
      socket.off(SampleRunServerEventName.STARTED, onSampleStarted);
      socket.off(SampleRunServerEventName.FINISHED, onSampleFinished);
      socket.off("room:problem_changed", onProblemChanged);
    };
  }, [roomSocket.socketRef, roomSocket.connectionStatus, roomId, slug]);

  // Subscribe to real-time authorship:author_joined pushes (PRD ATTR-1, ATTR-8)
  useEffect(() => {
    setLatestAuthorJoined(null);
    const socket = roomSocket.socketRef.current;
    if (!socket || roomSocket.connectionStatus !== "connected" || !roomId) return;

    const onAuthorJoined = (payload: AuthorJoinedPayload) => {
      if (!payload || payload.roomId !== roomId) return;
      setLatestAuthorJoined(payload);
    };

    socket.on("authorship:author_joined", onAuthorJoined);
    return () => {
      socket.off("authorship:author_joined", onAuthorJoined);
    };
  }, [roomSocket.socketRef, roomSocket.connectionStatus, roomId]);

  // Subscribe to real-time interview & timer Socket.IO events (server-authoritative)
  useEffect(() => {
    const socket = roomSocket.socketRef.current;
    if (!socket || roomSocket.connectionStatus !== "connected") return;
    if (room?.type !== "interview") return;

    const onInterviewState = (payload: InterviewStateEventPayload) => {
      if (payload.roomId !== roomId) return;
      if (applyMonotonicServerNow(payload.serverNow)) {
        setInterviewState(payload.interview);
      }
    };

    const onSettingsChanged = (payload: InterviewSettingsChangedPayload) => {
      if (payload.roomId !== roomId) return;
      setInterviewState((prev) =>
        prev
          ? {
              ...prev,
              candidateCanEdit: payload.candidateCanEdit,
              autocompleteEnabled: payload.autocompleteEnabled,
            }
          : prev
      );
    };

    const onSessionStart = (payload: SessionStartEventPayload) => {
      if (payload.roomId !== roomId) return;
      setInterviewError(null);
      if (applyMonotonicServerNow(payload.serverNow)) {
        setInterviewState(payload.interview);
      }
      setRoom((prev) =>
        prev ? { ...prev, status: "live", startedAt: payload.startedAt } : prev
      );
    };

    const onSessionEnd = (payload: SessionEndEventPayload) => {
      if (payload.roomId !== roomId) return;
      setInterviewError(null);
      applyMonotonicServerNow(payload.serverNow);
      setRoom((prev) =>
        prev ? { ...prev, status: "ended", endedAt: payload.endedAt } : prev
      );
      setInterviewState((prev) =>
        prev
          ? {
              ...prev,
              timerState: payload.reason === "timer_expired" ? "expired" : "stopped",
              timerEndsAt: null,
              timerRemainingMs: 0,
            }
          : prev
      );
      setLifecycleNotice({
        type: "ended",
        message:
          payload.reason === "timer_expired"
            ? "The interview timer expired and this session is now read-only."
            : "This interview session has ended and is now in read-only mode.",
      });
      if (
        features.scorecard &&
        room?.type === "interview" &&
        slug &&
        !didNavigateSummaryRef.current
      ) {
        didNavigateSummaryRef.current = true;
        navigate(`/r/${encodeURIComponent(slug)}/summary`);
      }
    };

    const onTimerSync = (payload: TimerSyncPayload) => {
      if (payload.roomId !== roomId) return;
      if (!applyMonotonicServerNow(payload.serverNow)) return;
      setInterviewState((prev) =>
        prev
          ? {
              ...prev,
              timerState: payload.timerState,
              timeLimitSec: payload.timeLimitSec,
              timerEndsAt: payload.timerEndsAt,
              timerRemainingMs: payload.timerRemainingMs,
            }
          : prev
      );
    };

    socket.on("interview:state", onInterviewState);
    socket.on("interview:settings_changed", onSettingsChanged);
    socket.on("session:start", onSessionStart);
    socket.on("session:end", onSessionEnd);
    socket.on("timer:sync", onTimerSync);

    return () => {
      socket.off("interview:state", onInterviewState);
      socket.off("interview:settings_changed", onSettingsChanged);
      socket.off("session:start", onSessionStart);
      socket.off("session:end", onSessionEnd);
      socket.off("timer:sync", onTimerSync);
    };
  }, [
    roomSocket.socketRef,
    roomSocket.connectionStatus,
    room?.type,
    roomId,
    slug,
    navigate,
    applyMonotonicServerNow,
  ]);

  const applyRoomRenamed = useCallback((nextTitle: string) => {
    setRoom((prev) => (prev ? { ...prev, title: nextTitle } : prev));
    document.title = `${nextTitle} · PairPrep`;
  }, []);

  const applyLinkRotation = useCallback(
    (newSlug: string) => {
      rotatedSlugRef.current = newSlug;
      setRoom((prev) => (prev ? { ...prev, slug: newSlug } : prev));
      navigate(`/r/${encodeURIComponent(newSlug)}`, { replace: true });
    },
    [navigate]
  );

  const applyOwnershipTransfer = useCallback(
    (newOwnerId: string, newOwnerMemberDocId: string) => {
      setRoom((prev) => (prev ? { ...prev, ownerId: newOwnerId } : prev));
      setMembers((prev) =>
        prev.map((m) =>
          m.id === newOwnerMemberDocId || m.memberId === newOwnerId
            ? { ...m, role: "owner" as UserRole }
            : m.role === "owner"
              ? { ...m, role: "editor" as UserRole }
              : m
        )
      );
      setCurrentMember((prev) => {
        if (!prev) return prev;
        if (prev.id === newOwnerMemberDocId || prev.memberId === newOwnerId) {
          return { ...prev, role: "owner" };
        }
        if (prev.role === "owner") {
          setIsRoomSettingsOpen(false);
          return { ...prev, role: "editor" };
        }
        return prev;
      });
    },
    []
  );

  // Subscribe to T26 room management events (rename, zero-flicker link rotation, ownership transfer)
  useEffect(() => {
    const socket = roomSocket.socketRef.current;
    if (!socket || !roomId || roomSocket.connectionStatus !== "connected") return;

    const onRoomUpdated = (payload: { roomId: string; title: string }) => {
      if (payload.roomId !== roomId) return;
      applyRoomRenamed(payload.title);
    };
    const onRoomLinkRotated = (payload: {
      roomId: string;
      oldSlug: string;
      newSlug: string;
    }) => {
      if (payload.roomId !== roomId) return;
      applyLinkRotation(payload.newSlug);
    };
    const onOwnershipTransferred = (payload: {
      roomId: string;
      previousOwnerId: string;
      newOwnerId: string;
      newOwnerMemberDocId: string;
    }) => {
      if (payload.roomId !== roomId) return;
      applyOwnershipTransfer(payload.newOwnerId, payload.newOwnerMemberDocId);
    };

    socket.on("room:updated", onRoomUpdated);
    socket.on("room:link_rotated", onRoomLinkRotated);
    socket.on("room:ownership_transferred", onOwnershipTransferred);

    return () => {
      socket.off("room:updated", onRoomUpdated);
      socket.off("room:link_rotated", onRoomLinkRotated);
      socket.off("room:ownership_transferred", onOwnershipTransferred);
    };
  }, [
    roomSocket.socketRef,
    roomSocket.connectionStatus,
    roomId,
    applyRoomRenamed,
    applyLinkRotation,
    applyOwnershipTransfer,
  ]);

  const isDeleteConfirmed = Boolean(
    deleteConfirmationInput &&
    (deleteConfirmationInput.trim() === room?.title ||
      deleteConfirmationInput.trim() === room?.slug ||
      deleteConfirmationInput.trim() === slug)
  );

  const handleDeleteRoom = async () => {
    if (!slug || isDeleting) return;
    try {
      setIsDeleting(true);
      setDeleteError(null);
      await roomApi.deleteRoom(slug);
      setIsDeleteModalOpen(false);
      navigate("/problems", { replace: true });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to delete room";
      setDeleteError(message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRemoveMember = async (memberDocId: string) => {
    if (!slug) return;
    await roomApi.removeMember(slug, memberDocId);
    setMembers((prev) => prev.filter((m) => m.id !== memberDocId));
  };

  const handleKickMember = async (memberDocId: string) => {
    if (!slug) return;
    await roomApi.kickMember(slug, memberDocId);
    setMembers((prev) => prev.filter((m) => m.id !== memberDocId));
  };

  const handleBanMember = async (memberDocId: string) => {
    if (!slug) return;
    await roomApi.banMember(slug, memberDocId);
    setMembers((prev) => prev.filter((m) => m.id !== memberDocId));
  };

  const handleUpdateRole = async (memberDocId: string, newRole: "editor" | "viewer") => {
    if (!slug) return;
    await roomApi.updateMemberRole(slug, memberDocId, newRole);
    setMembers((prev) =>
      prev.map((m) => (m.id === memberDocId ? { ...m, role: newRole } : m))
    );
  };

  // Register room-specific Command Palette actions while active in a room; clean up on leave
  useEffect(() => {
    if (!currentMember || !room) return;
    const roomEndedNow = Boolean(
      roomSocket.isRoomEnded ||
      ("status" in room && (room.status === "ended" || room.status === "archived")) ||
      lifecycleNotice?.type === "ended"
    );
    const isViewer = currentMember.role === "viewer";
    const isConsoleOpen = isDesktop
      ? !settings.layout.consoleCollapsed
      : mobileTab === "console";

    return registerCommands("room", [
      {
        id: "code.run",
        label: "Run Code in Sandbox",
        category: "Code",
        keywords: ["run", "execute", "compile", "test", "sandbox"],
        shortcut: "Ctrl+Enter",
        disabled: isViewer || roomEndedNow || isSubmittingRun,
        run: () => void handleRunCode(),
      },
      {
        id: "panel.problem.toggle",
        label: isProblemOpen ? "Hide Problem Panel" : "Show Problem Panel",
        category: "Panels",
        keywords: ["panel", "problem", "statement", "toggle"],
        isActive: isProblemOpen,
        run: toggleProblem,
      },
      {
        id: "panel.members.toggle",
        label: isMembersOpen ? "Hide Participants Panel" : "Show Participants Panel",
        category: "Panels",
        keywords: ["panel", "participants", "members", "toggle"],
        shortcut: "Ctrl+B",
        isActive: isMembersOpen,
        run: toggleMembers,
      },
      {
        id: "panel.chat.toggle",
        label: isChatOpen ? "Hide Chat Panel" : "Show Chat Panel",
        category: "Panels",
        keywords: ["panel", "chat", "messages", "toggle"],
        shortcut: "Ctrl+J",
        isActive: isChatOpen,
        transfersFocus: !isChatOpen,
        run: toggleChat,
      },
      {
        id: "panel.console.toggle",
        label: isConsoleOpen ? "Hide Console Panel" : "Show Console Panel",
        category: "Panels",
        keywords: ["panel", "console", "terminal", "output", "toggle"],
        isActive: isConsoleOpen,
        run: toggleConsole,
      },
      {
        id: "layout.reset",
        label: "Reset Panel Layout",
        category: "Workspace",
        keywords: ["layout", "reset", "panes", "default"],
        run: handleResetLayout,
      },
      {
        id: "editor.showAuthors.toggle",
        label: settings.editor.showAuthors ? "Hide Code Authors" : "Show Code Authors",
        category: "Workspace",
        keywords: ["authors", "authorship", "blame", "attribution", "who wrote"],
        isActive: settings.editor.showAuthors,
        run: () => updateEditor({ showAuthors: !settings.editor.showAuthors }, true),
      },
      {
        id: "workspace.shortcuts",
        label: "Show Keyboard Shortcuts",
        category: "Workspace",
        keywords: ["shortcuts", "keys", "help", "cheatsheet"],
        transfersFocus: true,
        run: () => setIsShortcutsOpen(true),
      },
    ]);
  }, [
    currentMember,
    room,
    roomSocket.isRoomEnded,
    lifecycleNotice?.type,
    isDesktop,
    settings.layout.consoleCollapsed,
    settings.editor.showAuthors,
    mobileTab,
    isSubmittingRun,
    isProblemOpen,
    isMembersOpen,
    isChatOpen,
    registerCommands,
    handleRunCode,
    toggleProblem,
    toggleMembers,
    updateEditor,
    toggleChat,
    toggleConsole,
    handleResetLayout,
  ]);

  // 1. Loading State
  if (isLoading) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary p-6 flex flex-col justify-center items-center">
        <div className="max-w-md w-full space-y-4">
          <Skeleton className="h-8 w-48 mx-auto" />
          <Skeleton className="h-4 w-72 mx-auto" />
          <div className="bg-surface border border-border-subtle rounded-xl p-6 space-y-4">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      </main>
    );
  }

  // 2. Error States (404, Rate Limit, etc.)
  if (error) {
    if (error.code === "ROOM_NOT_FOUND") {
      return (
        <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
          <EmptyState
            title="Room Not Found"
            description="The practice room link you followed does not exist or may have been deleted."
            icon={<Lock className="h-10 w-10 text-destructive-text" />}
            action={
              <Button asChild variant="primary">
                <Link to="/problems">Back to Problems</Link>
              </Button>
            }
          />
        </main>
      );
    }

    if (error.code === "ROOM_FULL") {
      return (
        <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
          <EmptyState
            title="Room is Full"
            description="This practice room has reached its maximum capacity of 6 participants."
            icon={<Users className="h-10 w-10 text-text-subtle" />}
            action={
              <Button asChild variant="primary">
                <Link to="/problems">Back to Problems</Link>
              </Button>
            }
          />
        </main>
      );
    }

    if (error.code === "RATE_LIMIT_EXCEEDED" && countdown) {
      return (
        <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
          <ErrorState
            title="Rate Limit Exceeded"
            message={`Too many requests. Please wait ${countdown} seconds before retrying.`}
            onRetry={countdown === 0 ? fetchRoom : undefined}
          />
        </main>
      );
    }

    return (
      <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
        <ErrorState
          title="Unable to load room"
          message={error.message}
          onRetry={fetchRoom}
        />
      </main>
    );
  }

  if (lifecycleNotice?.type === "removed") {
    return (
      <main
        data-testid="removed-screen"
        className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4"
      >
        <EmptyState
          title="Removed from Room"
          description={lifecycleNotice.message}
          icon={<Lock className="h-10 w-10 text-destructive-text" />}
          action={
            <Button asChild variant="primary">
              <Link to="/problems">Back to Problems</Link>
            </Button>
          }
        />
      </main>
    );
  }

  if (lifecycleNotice?.type === "deleted") {
    return (
      <main
        data-testid="deleted-screen"
        className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4"
      >
        <EmptyState
          title="Room Deleted"
          description={lifecycleNotice.message}
          icon={<Lock className="h-10 w-10 text-destructive-text" />}
          action={
            <Button asChild variant="primary">
              <Link to="/problems">Back to Problems</Link>
            </Button>
          }
        />
      </main>
    );
  }

  if (!room) return null;

  const isMember = Boolean(currentMember);
  const isEnded = Boolean(
    roomSocket.isRoomEnded ||
    (room &&
      "status" in room &&
      (room.status === "ended" || room.status === "archived")) ||
    lifecycleNotice?.type === "ended"
  );

  // 3. Non-member visiting an Ended Room -> Closed screen
  if (!isMember && isEnded) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
        <EmptyState
          title="Room Closed"
          description="This practice session has ended and is no longer accepting new participants."
          icon={<Lock className="h-10 w-10 text-text-subtle" />}
          action={
            <Button asChild variant="primary">
              <Link to="/problems">Go to Problems</Link>
            </Button>
          }
        />
      </main>
    );
  }

  // 3b. Non-member visiting a Full Room -> "Room is Full" screen (PRD ROOM-4)
  if (!isMember && room.memberCount >= 6) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
        <EmptyState
          title="Room is Full"
          description="This practice room has reached its maximum capacity of 6 participants."
          icon={<Users className="h-10 w-10 text-text-subtle" />}
          action={
            <Button asChild variant="primary">
              <Link to="/problems">Back to Problems</Link>
            </Button>
          }
        />
      </main>
    );
  }

  // 4. Join Flow (Non-member, Open Room)
  if (!isMember) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4 py-12">
        <div className="max-w-md w-full bg-surface border border-border-subtle rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="flex items-center justify-between border-b border-border-subtle pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-primary uppercase tracking-wider mb-1">
                <Sparkles className="h-3.5 w-3.5" />
                Practice Room
              </div>
              <h1 className="text-xl font-bold tracking-tight text-text-primary">
                {room.title}
              </h1>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-medium uppercase bg-surface-subtle border border-border-subtle text-text-secondary">
              {room.language}
            </span>
          </div>

          <div className="flex items-center gap-4 text-xs text-text-secondary">
            <span className="flex items-center gap-1.5">
              <Users className="h-4 w-4 text-text-subtle" />
              {room.memberCount}/6 participants
            </span>
            <span className="flex items-center gap-1.5">
              <Code2 className="h-4 w-4 text-text-subtle" />
              Shared Coding
            </span>
          </div>

          {/* Guest Eviction Warning (PRD AUTH-3) */}
          {!user && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-bg p-3.5 text-xs text-warning-text"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-warning-text" />
              <div className="leading-relaxed">
                <strong className="font-semibold block mb-0.5">
                  Guest Eviction Notice:
                </strong>
                Active guest participation is limited to one room at a time; joining this
                room will disconnect and replace your guest session in any previous room.
              </div>
            </div>
          )}

          {joinError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              {joinError}
            </div>
          )}

          {/* Join Form */}
          {user ? (
            <div className="space-y-4 pt-2">
              <div className="text-sm text-text-secondary">
                Signed in as{" "}
                <strong className="text-text-primary">{user.displayName}</strong>
              </div>
              <Button
                variant="primary"
                onClick={() => handleJoin()}
                isLoading={isJoining}
                disabled={Boolean(countdown)}
                className="w-full"
              >
                Join as {user.displayName}
              </Button>
            </div>
          ) : (
            <form onSubmit={handleJoin} className="space-y-4 pt-2">
              <Input
                id="guest-name"
                label="Your Display Name"
                placeholder="e.g. CodeExplorer"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                maxLength={40}
                required
                disabled={isJoining || Boolean(countdown)}
                helperText="1–40 characters visible to other participants in this room."
              />

              <Button
                type="submit"
                variant="primary"
                isLoading={isJoining}
                disabled={Boolean(countdown) || !guestName.trim()}
                className="w-full"
              >
                {countdown ? `Please wait (${countdown}s)` : "Join as Guest"}
              </Button>

              <div className="text-center pt-2">
                <Link
                  to={`/login?returnTo=/r/${slug}`}
                  className="text-xs text-text-subtle hover:text-text-primary underline underline-offset-2"
                >
                  Prefer to sign in with GitHub or Google?
                </Link>
              </div>
            </form>
          )}

          <div className="border-t border-border-subtle pt-4 text-center">
            <Link
              to="/problems"
              className="inline-flex items-center gap-1.5 text-xs text-text-subtle hover:text-text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Problems
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // 5. Active Room Shell (Member View)
  const fullRoom = room as RoomDto;
  const totalMembersCount = members.length > 0 ? members.length : fullRoom.memberCount;

  // Local connection state: current user is online when either sync WebSocket or room Socket.IO is connected
  const isLocalConnected =
    sync.status === "connected" || roomSocket.connectionStatus === "connected";

  const isMemberOnline = (m: RoomMemberDetailDto) => {
    const isCurrent = currentMember?.id
      ? m.id === currentMember.id ||
        Boolean(
          m.memberId &&
          (currentMember as { memberId?: string }).memberId &&
          m.memberId === (currentMember as { memberId?: string }).memberId
        )
      : false;
    if (isCurrent) {
      return isLocalConnected;
    }
    if (
      roomSocket.onlineMemberIds.has(m.id) ||
      (m.memberId ? roomSocket.onlineMemberIds.has(m.memberId) : false)
    ) {
      return true;
    }
    return Boolean(m.isOnline);
  };

  const computedOnlineCount = isLocalConnected
    ? members.filter((m) => isMemberOnline(m)).length
    : 0;

  const onlineCount = isLocalConnected
    ? typeof onlineMemberCount === "number" && onlineMemberCount > 0
      ? Math.max(onlineMemberCount, computedOnlineCount)
      : Math.max(1, computedOnlineCount)
    : 0;

  return (
    <div className="h-screen max-h-screen bg-canvas text-text-primary flex flex-col overflow-hidden">
      {/* Ended Room Read-Only Notice */}
      {isEnded && (
        <div
          role="note"
          data-testid="room-ended-banner"
          className="border-b border-border-subtle bg-surface px-4 py-2 text-xs font-medium text-text-primary flex flex-wrap items-center justify-center gap-2 shrink-0"
        >
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            Read-only
          </span>
          <span className="text-text-secondary">
            {fullRoom.type === "interview"
              ? interviewState?.timerState === "expired"
                ? "The interview timer expired — this session has ended and is now read-only."
                : "This interview session has ended and is now in read-only mode."
              : "This room has ended and is in read-only mode."}
          </span>
          {features.scorecard && (
            <Link
              to={`/r/${encodeURIComponent(fullRoom.slug)}/summary`}
              data-testid="room-ended-summary-link"
              className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-text-primary hover:bg-surface-hover transition-colors"
            >
              View Summary
            </Link>
          )}
        </div>
      )}

      {/* Room Application Header */}
      <header
        data-testid="room-header"
        className="border-b border-border-subtle bg-surface/90 backdrop-blur-md sticky top-0 z-20 h-14 px-2 sm:px-4 gap-1.5 sm:gap-3 flex items-center justify-between shrink-0 select-none"
      >
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1 overflow-hidden">
          <Link
            to="/problems"
            className="flex items-center gap-1.5 text-xs text-text-subtle hover:text-text-primary transition-colors duration-150 shrink-0"
            title="Back to Problems"
            aria-label="Back to Problems"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden md:inline font-medium">Problems</span>
          </Link>

          <span className="h-4 w-px bg-border-subtle shrink-0" />

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <h1 className="font-semibold text-sm sm:text-base text-text-primary truncate min-w-0 max-w-full sm:max-w-xs md:max-w-md">
              {fullRoom.title}
            </h1>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded text-[10px] font-mono bg-surface-subtle border border-border-subtle text-text-secondary uppercase shrink-0">
              {selectedLanguage ?? fullRoom.language}
            </span>
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono border border-border-subtle bg-surface-subtle shrink-0"
              title={`Connection: ${roomSocket.connectionStatus}`}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  isLocalConnected ? "bg-success" : "bg-warning animate-pulse"
                )}
              />
              <span className={isLocalConnected ? "text-success" : "text-warning"}>
                {isLocalConnected ? "Connected" : "Reconnecting"}
              </span>
            </span>

            {/* Live Session Timer (Practice) OR Server-Authoritative Interview Timer */}
            {fullRoom.type === "interview" && interviewState ? (
              <Suspense fallback={null}>
                <InterviewTimerPill
                  interview={interviewState}
                  serverOffsetMs={interviewServerOffsetMs}
                  isInterviewer={currentMember?.role === "interviewer"}
                  isLive={fullRoom.status === "live" && !isEnded}
                  isBusy={isInterviewBusy}
                  onTimerAction={(action, extendSec) =>
                    void handleInterviewTimerAction(action, extendSec)
                  }
                />
              </Suspense>
            ) : (
              <span
                className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono border border-primary/20 bg-primary/5 text-primary shrink-0"
                title="Session Duration (from room creation)"
              >
                <Clock className="h-3 w-3" />
                <span>LIVE {formatTimer(sessionSeconds)}</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
          {/* Upper Layout Toggle Buttons Group (Problem, Members, Chat, Console, Reset) */}
          <div
            role="group"
            aria-label="Panel layout controls"
            className="flex items-center bg-surface-subtle p-0.5 sm:p-1 rounded-xl border border-border-subtle shadow-xs gap-0.5 sm:gap-1"
          >
            {/* Toggle Problem Panel */}
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleProblem}
              aria-label="Toggle problem panel"
              aria-expanded={isProblemOpen}
              title="Toggle Problem Panel (Left)"
              data-testid="problem-toggle-button"
              className={cn(
                "hidden sm:inline-flex gap-1.5 h-8 px-2 text-xs font-medium transition-colors duration-150",
                isProblemOpen
                  ? "bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 shadow-xs"
                  : "text-text-subtle hover:text-text-primary hover:bg-surface"
              )}
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Problem</span>
            </Button>

            {/* Toggle Members Panel */}
            <Button
              ref={membersTriggerRef}
              variant="ghost"
              size="sm"
              onClick={toggleMembers}
              aria-expanded={isMembersOpen}
              aria-controls={isMembersOpen ? "members-panel" : undefined}
              title="Toggle Participants Panel (Left) [Ctrl+B]"
              data-testid="members-toggle-button"
              className={cn(
                "gap-1 sm:gap-1.5 h-7 px-1.5 sm:h-8 sm:px-2.5 text-xs font-medium transition-colors duration-150",
                isMembersOpen
                  ? "bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 shadow-xs"
                  : "text-text-subtle hover:text-text-primary hover:bg-surface"
              )}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Members</span>{" "}
              <span className="px-1 sm:px-1.5 py-0.2 rounded-full bg-surface text-[10px] font-mono text-text-secondary border border-border-subtle">
                {onlineCount}
              </span>
              <span className="sr-only"> online — Toggle participants panel</span>
            </Button>

            {/* Toggle Chat Panel */}
            <Button
              ref={chatTriggerRef}
              variant="ghost"
              size="sm"
              onClick={toggleChat}
              aria-expanded={isChatOpen}
              aria-controls={isChatOpen ? "chat-panel" : undefined}
              title="Toggle Room Chat Panel (Right) [Ctrl+J]"
              data-testid="chat-trigger-button"
              className={cn(
                "relative gap-1.5 h-7 px-1.5 sm:h-8 sm:px-2.5 text-xs font-medium transition-colors duration-150",
                isChatOpen
                  ? "bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 shadow-xs"
                  : "text-text-subtle hover:text-text-primary hover:bg-surface"
              )}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Chat</span>
              <span className="sr-only">
                {unreadCount > 0 && !isChatOpen
                  ? `, ${unreadCount} unread message${unreadCount === 1 ? "" : "s"}`
                  : ""}{" "}
                — Toggle room chat panel
              </span>
              <ChatUnreadBadge
                count={unreadCount}
                className="absolute -top-1.5 -right-1.5"
              />
            </Button>

            {/* Toggle Console Panel (Desktop) */}
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleConsole}
              aria-label="Toggle console panel"
              aria-expanded={
                isDesktop ? !settings.layout.consoleCollapsed : mobileTab === "console"
              }
              title="Toggle Console Panel"
              data-testid="console-toggle-button"
              className={cn(
                "hidden lg:inline-flex gap-1.5 h-8 px-2 text-xs font-medium transition-colors duration-150",
                !settings.layout.consoleCollapsed
                  ? "bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 shadow-xs"
                  : "text-text-subtle hover:text-text-primary hover:bg-surface"
              )}
            >
              <Terminal className="h-3.5 w-3.5" />
            </Button>

            {/* Reset Layout Button */}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleResetLayout}
              aria-label="Reset layout"
              title="Reset layout to defaults"
              data-testid="reset-layout-button"
              className="hidden sm:inline-flex gap-1 h-8 px-2 text-xs font-medium text-text-subtle hover:text-text-primary hover:bg-surface transition-colors duration-150"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Reset layout</span>
            </Button>

            {/* Command Palette Trigger */}
            <Button
              variant="ghost"
              size="sm"
              onClick={openPalette}
              aria-label="Command Palette"
              title="Command Palette (Ctrl+Shift+P)"
              data-testid="command-palette-trigger"
              className="hidden sm:inline-flex gap-1 h-8 px-2 text-xs font-medium text-text-subtle hover:text-text-primary hover:bg-surface transition-colors duration-150"
            >
              <Command className="h-3.5 w-3.5" />
            </Button>

            {/* Workspace Settings Drawer Button */}
            <Button
              variant="ghost"
              size="sm"
              onClick={openSettings}
              aria-label="Workspace settings"
              title="Workspace settings (Ctrl+,)"
              data-testid="settings-drawer-button"
              className="inline-flex gap-1 h-7 px-1.5 sm:h-8 sm:px-2 text-xs font-medium text-text-subtle hover:text-text-primary hover:bg-surface transition-colors duration-150"
            >
              <Settings className="h-3.5 w-3.5" />
            </Button>

            {/* Full-App Quick Dark / Light Toggle */}
            <ThemeQuickToggle />
          </div>

          <span className="h-4 w-px bg-border-subtle hidden sm:block" />

          {/* Session Replay Link (T24 RP-2, gated by features.sessionReplay) */}
          {features.sessionReplay && (
            <Link
              to={`/r/${fullRoom.slug}/replay`}
              data-testid="room-replay-link"
              className="hidden sm:inline-flex items-center justify-center gap-1.5 rounded-md border border-border-subtle bg-surface px-1.5 sm:px-2.5 h-7 sm:h-8 text-xs font-medium text-text-primary hover:bg-surface-hover transition-colors"
              title="Open session replay"
              aria-label="Open session replay"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden 2xl:inline">Replay</span>
            </Link>
          )}

          {/* Interview Scorecard Trigger (T25 SC-1, interviewer only, lazy mounted) */}
          {features.scorecard &&
            fullRoom.type === "interview" &&
            currentMember?.role === "interviewer" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setScorecardMounted(true);
                  setScorecardOpen((v) => !v);
                }}
                data-testid="room-scorecard-button"
                aria-expanded={scorecardOpen}
                aria-label="Open scorecard"
                title="Open interview scorecard"
                className="gap-1.5 text-xs h-7 px-1.5 sm:h-8 sm:px-2.5"
              >
                <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden 2xl:inline">Scorecard</span>
              </Button>
            )}

          {/* Share Link Button */}
          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyLink}
            aria-label={copied ? "Invite link copied" : "Share Link"}
            className="gap-1.5 text-xs h-7 px-1.5 sm:h-8 sm:px-2.5"
            title="Copy room invite link"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-success" />
                <span className="hidden 2xl:inline text-success font-medium">
                  Copied!
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden 2xl:inline">Share Link</span>
              </>
            )}
          </Button>

          {/* Voluntary Leave Room (Non-owner / non-creator member) */}
          {currentMember &&
            currentMember.role !== "owner" &&
            currentMember.role !== "interviewer" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLeaveError(null);
                  setIsLeaveModalOpen(true);
                }}
                className="gap-1.5 text-xs h-7 px-1.5 sm:h-8 sm:px-2.5 text-destructive-text border-destructive/30 hover:bg-destructive/10"
                title="Leave Room"
                data-testid="leave-room-button"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Leave</span>
              </Button>
            )}

          {/* Interviewer Live Settings Toggles (INT-7 & UIX-9) */}
          {fullRoom.type === "interview" &&
            currentMember?.role === "interviewer" &&
            interviewState &&
            !isEnded && (
              <div
                role="group"
                aria-label="Interview controls"
                className="hidden md:flex items-center gap-0.5 rounded-xl border border-border-subtle bg-surface-subtle p-0.5 shrink-0"
              >
                <Button
                  variant={interviewState.candidateCanEdit ? "ghost" : "destructive"}
                  size="sm"
                  disabled={isInterviewBusy}
                  data-testid="toggle-candidate-edit"
                  aria-pressed={interviewState.candidateCanEdit}
                  onClick={() =>
                    void handleInterviewSettingsPatch({
                      candidateCanEdit: !interviewState.candidateCanEdit,
                    })
                  }
                  className={cn(
                    "gap-1.5 text-[11px] h-7 px-2 rounded-lg enabled:active:scale-[0.96] motion-reduce:active:scale-100",
                    interviewState.candidateCanEdit
                      ? "text-text-primary hover:bg-surface"
                      : ""
                  )}
                  title={
                    interviewState.candidateCanEdit
                      ? "Candidate can edit (click to lock)"
                      : "Candidate editor locked (click to unlock)"
                  }
                >
                  {interviewState.candidateCanEdit ? (
                    <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{interviewState.candidateCanEdit ? "Can Edit" : "Locked"}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isInterviewBusy}
                  data-testid="toggle-autocomplete"
                  aria-pressed={interviewState.autocompleteEnabled}
                  onClick={() =>
                    void handleInterviewSettingsPatch({
                      autocompleteEnabled: !interviewState.autocompleteEnabled,
                    })
                  }
                  className={cn(
                    "gap-1.5 text-[11px] h-7 px-2 rounded-lg enabled:active:scale-[0.96] motion-reduce:active:scale-100",
                    interviewState.autocompleteEnabled
                      ? "text-text-secondary hover:bg-surface hover:text-text-primary"
                      : "border border-warning/45 bg-warning/12 text-warning hover:bg-warning/18"
                  )}
                  title="Toggle candidate autocomplete and parameter hints (UIX-9)"
                >
                  {interviewState.autocompleteEnabled ? (
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Slash className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {interviewState.autocompleteEnabled ? "Auto: On" : "Auto: Off"}
                  </span>
                </Button>
              </div>
            )}

          {/* Dedicated Room Controls Section (Owner / Interviewer creator only) */}
          {(currentMember?.role === "owner" || currentMember?.role === "interviewer") && (
            <div
              role="group"
              aria-label="Room controls"
              data-testid="room-controls-section"
              className="flex items-center gap-1 sm:gap-1.5"
            >
              {/* Room Settings (owner / interview creator only, lazy modal) */}
              {user && fullRoom.ownerId === user.id && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsRoomSettingsOpen(true)}
                  aria-label="Room settings"
                  title="Room settings"
                  data-testid="room-settings-button"
                  className="h-7 w-7 p-0 sm:h-8 sm:w-8"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}

              {/* End Practice Session (when not ended) */}
              {!isEnded && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => {
                    setEndError(null);
                    setIsEndModalOpen(true);
                  }}
                  className="gap-1.5 text-xs h-7 px-1.5 sm:h-8 sm:px-2.5"
                  title="End Practice Session"
                  data-testid="end-session-button"
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">End Session</span>
                </Button>
              )}

              {/* Delete Room (hidden on <640px to prevent header crowding & accidental taps) */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteConfirmationInput("");
                  setIsDeleteModalOpen(true);
                }}
                aria-label="Delete Room"
                className="hidden sm:inline-flex gap-1.5 text-xs h-7 px-1.5 sm:h-8 sm:px-2.5 text-destructive-text border-destructive/30 hover:bg-destructive/10"
                title="Delete Room"
                data-testid="delete-room-button"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden 2xl:inline">Delete Room</span>
              </Button>
            </div>
          )}

          {/* Keyboard Shortcuts Trigger */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsShortcutsOpen((prev) => !prev)}
            aria-label="Keyboard Shortcuts"
            title="Keyboard Shortcuts"
            className="h-8 w-8 text-text-subtle hover:text-text-primary hidden md:flex"
          >
            <Keyboard className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* Main Collaborative Workspace (Desktop >=1024px resizable panes, <1024px tabbed) */}
      <main className="flex-1 flex flex-col overflow-hidden relative min-h-0">
        {/* Pre-Start Interview Lobby (INT-2, lazy-loaded) */}
        {fullRoom.type === "interview" &&
          fullRoom.status === "open" &&
          !isEnded &&
          interviewState &&
          currentMember && (
            <Suspense fallback={null}>
              <InterviewLobby
                role={currentMember.role}
                interview={interviewState}
                hasCandidate={members.some((m) => m.role === "candidate")}
                isBusy={isInterviewBusy}
                error={interviewError}
                onToggleReady={(ready) => void handleToggleCandidateReady(ready)}
                onStartInterview={() => void handleStartInterview()}
              />
            </Suspense>
          )}
        {/* Compact <md Interviewer Controls Strip (INT-7 & UIX-9, avoids 360px header overflow) */}
        {fullRoom.type === "interview" &&
          currentMember?.role === "interviewer" &&
          interviewState &&
          !isEnded && (
            <div
              role="group"
              aria-label="Interview controls"
              className="md:hidden flex items-center justify-center gap-1.5 border-b border-border-subtle bg-surface px-3 py-1.5 shrink-0"
            >
              <Button
                variant={interviewState.candidateCanEdit ? "outline" : "destructive"}
                size="sm"
                disabled={isInterviewBusy}
                data-testid="toggle-candidate-edit-mobile"
                aria-pressed={interviewState.candidateCanEdit}
                onClick={() =>
                  void handleInterviewSettingsPatch({
                    candidateCanEdit: !interviewState.candidateCanEdit,
                  })
                }
                className="flex-1 gap-1.5 text-[11px] h-7 px-2 rounded-lg enabled:active:scale-[0.96] motion-reduce:active:scale-100"
              >
                {interviewState.candidateCanEdit ? (
                  <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>{interviewState.candidateCanEdit ? "Can Edit" : "Locked"}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={isInterviewBusy}
                data-testid="toggle-autocomplete-mobile"
                aria-pressed={interviewState.autocompleteEnabled}
                onClick={() =>
                  void handleInterviewSettingsPatch({
                    autocompleteEnabled: !interviewState.autocompleteEnabled,
                  })
                }
                className={cn(
                  "flex-1 gap-1.5 text-[11px] h-7 px-2 rounded-lg enabled:active:scale-[0.96] motion-reduce:active:scale-100",
                  !interviewState.autocompleteEnabled &&
                    "border-warning/45 bg-warning/12 text-warning hover:bg-warning/18"
                )}
              >
                {interviewState.autocompleteEnabled ? (
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Slash className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {interviewState.autocompleteEnabled ? "Auto: On" : "Auto: Off"}
                </span>
              </Button>
            </div>
          )}
        {/* Dismissible Interview Error Banner when not in open lobby */}
        {fullRoom.type === "interview" &&
          fullRoom.status !== "open" &&
          interviewError && (
            <div
              role="alert"
              data-testid="interview-error-banner"
              className="flex items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-1.5 text-xs text-destructive-text shrink-0"
            >
              <span>{interviewError}</span>
              <button
                type="button"
                onClick={() => setInterviewError(null)}
                aria-label="Dismiss interview error"
                className="rounded p-0.5 hover:bg-destructive/15 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        {isDesktop ? (
          <Group
            orientation="horizontal"
            groupRef={horizontalGroupRef}
            onLayoutChanged={handleHorizontalLayoutChanged}
            className="flex-1 min-h-0 p-2 lg:p-3 gap-0"
          >
            {/* Left Pane: Problem Statement Placeholder */}
            <Panel
              id="problem"
              panelRef={problemPanelRef}
              collapsible
              collapsedSize="0%"
              defaultSize={
                settings.layout.problemCollapsed
                  ? "0%"
                  : `${settings.layout.problemWidthPct}%`
              }
              minSize="15%"
              maxSize="45%"
              className="min-w-0 min-h-0 flex flex-col"
            >
              {!settings.layout.problemCollapsed && (
                <Suspense
                  fallback={
                    <aside
                      data-testid="problem-panel"
                      className="h-full min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl p-4 space-y-3"
                    >
                      <Skeleton className="h-5 w-1/2" />
                      <Skeleton className="h-4 w-full" />
                      <Skeleton className="h-4 w-5/6" />
                    </aside>
                  }
                >
                  <ProblemPanel
                    problem={problemDetail}
                    hasProblemId={Boolean(attachedProblemId)}
                    isLoading={problemLoading}
                    error={problemError}
                    canChangeProblem={
                      !isEnded &&
                      fullRoom.status === "open" &&
                      (currentMember?.role === "owner" ||
                        currentMember?.role === "interviewer")
                    }
                    submissions={roomSubmissions}
                    isLoadingSubmissions={isLoadingSubmissions}
                    onUseSampleStdin={handleUseSampleStdin}
                    onLoadSampleTestcase={handleLoadSampleTestcase}
                    onChangeProblem={() => setIsPickerOpen(true)}
                    onSelectSubmission={(sub) => {
                      setLatestSubmission(sub);
                      setJudgeStatus("finished");
                      setConsoleActiveTab("results");
                      if (settings.layout.consoleCollapsed) {
                        consolePanelRef.current?.expand();
                        updateLayout({ consoleCollapsed: false });
                      }
                    }}
                    onRefreshSubmissions={() => void fetchSubmissions()}
                    onCollapse={() => {
                      problemPanelRef.current?.collapse();
                      updateLayout({ problemCollapsed: true });
                    }}
                  />
                </Suspense>
              )}
            </Panel>

            <Separator
              data-testid="problem-resize-handle"
              aria-label="Resize problem panel"
              className="w-2 bg-transparent hover:bg-primary/30 focus-visible:bg-primary/50 transition-colors cursor-col-resize flex items-center justify-center shrink-0 focus-visible:outline-none rounded"
            />

            {/* Center Pane: Vertical split of Collaborative Code Editor + Terminal Console */}
            <Panel id="center" minSize="30%" className="min-w-0 min-h-0 flex flex-col">
              <Group
                orientation="vertical"
                groupRef={verticalGroupRef}
                onLayoutChanged={handleVerticalLayoutChanged}
                className="flex-1 min-h-0"
              >
                <Panel id="editor" minSize="35%" className="min-h-0 flex flex-col">
                  <Suspense fallback={<EditorLoadingSkeleton />}>
                    <CollaborativeEditor
                      doc={sync.doc}
                      provider={sync.provider}
                      status={sync.status}
                      isSynced={sync.isSynced}
                      error={sync.error}
                      language={selectedLanguage ?? fullRoom.language}
                      onLanguageChange={setSelectedLanguage}
                      problemId={attachedProblemId}
                      starterCode={
                        attachedProblemId && problemDetail?.id === attachedProblemId
                          ? problemDetail.starterCode
                          : null
                      }
                      onRun={() => void handleRunCode()}
                      onTypingUsersChange={setTypingUsers}
                      readOnly={
                        isEnded ||
                        currentMember?.role === "viewer" ||
                        (fullRoom.type === "interview" &&
                          currentMember?.role === "candidate" &&
                          (fullRoom.status !== "live" ||
                            interviewState?.candidateCanEdit === false))
                      }
                      autocompleteEnabled={
                        fullRoom.type === "interview" &&
                        currentMember?.role === "candidate"
                          ? (interviewState?.autocompleteEnabled ?? true)
                          : true
                      }
                      interviewAutocompleteEnabled={
                        fullRoom.type === "interview" && interviewState
                          ? interviewState.autocompleteEnabled
                          : undefined
                      }
                      roomTitle={fullRoom.title}
                      roomSlug={fullRoom.slug}
                      latestAuthorJoined={latestAuthorJoined}
                      presentCount={onlineCount}
                      editorSettings={settings.editor}
                      onUpdateEditorSettings={updateEditor}
                      isVisible={true}
                      followingTarget={roomFollow.followingTarget}
                      followingTargetLabel={roomFollow.followingTargetLabel}
                      followerNames={roomFollow.followerNames}
                      followNotice={roomFollow.followNotice}
                      onStopFollow={roomFollow.stopFollow}
                      onDismissFollowNotice={roomFollow.dismissFollowNotice}
                      user={{
                        name:
                          user?.displayName ||
                          currentMember?.displayName ||
                          guestName ||
                          "Participant",
                        color: getParticipantColor(
                          currentMember?.memberId ||
                            currentMember?.id ||
                            user?.id ||
                            guestName ||
                            "Participant"
                        ),
                        memberId: currentMember?.memberId,
                      }}
                    />
                  </Suspense>
                </Panel>

                <Separator
                  data-testid="console-resize-handle"
                  aria-label="Resize console panel"
                  className="h-2 bg-transparent hover:bg-primary/30 focus-visible:bg-primary/50 transition-colors cursor-row-resize flex items-center justify-center shrink-0 focus-visible:outline-none rounded"
                />

                <Panel
                  id="console"
                  panelRef={consolePanelRef}
                  collapsible
                  collapsedSize="0%"
                  defaultSize={
                    settings.layout.consoleCollapsed
                      ? "0%"
                      : `${settings.layout.consoleHeightPct}%`
                  }
                  minSize="12%"
                  maxSize="65%"
                  className="min-h-0 flex flex-col"
                >
                  {!settings.layout.consoleCollapsed && (
                    <TerminalConsole
                      language={selectedLanguage ?? fullRoom.language}
                      readOnly={
                        isEnded ||
                        currentMember?.role === "viewer" ||
                        (fullRoom.type === "interview" &&
                          currentMember?.role === "candidate" &&
                          fullRoom.status !== "live")
                      }
                      isViewer={currentMember?.role === "viewer"}
                      isRoomEnded={isEnded}
                      isPendingForUser={
                        isSubmittingRun ||
                        Boolean(
                          myPendingRunIdRef.current &&
                          runState.runId === myPendingRunIdRef.current &&
                          (runState.status === "queued" || runState.status === "running")
                        ) ||
                        Boolean(
                          (runState.status === "queued" ||
                            runState.status === "running") &&
                          runState.runBy &&
                          (runState.runBy.id === user?.id ||
                            runState.runBy.id === currentMember?.id)
                        )
                      }
                      runState={runState}
                      stdin={stdinText}
                      onStdinChange={setStdinText}
                      onRun={(stdinVal) => void handleRunCode(stdinVal)}
                      onClear={handleClearConsole}
                      hasProblem={Boolean(attachedProblemId)}
                      isFunctionMode={isFunctionMode}
                      paramMeta={problemDetail?.paramMeta ?? []}
                      canonicalSamples={canonicalSamples}
                      sampleCases={sampleCases}
                      selectedSampleCaseIndex={selectedSampleCaseIndex}
                      onSelectSampleCaseIndex={setSelectedSampleCaseIndex}
                      onChangeSampleCases={setSampleCases}
                      sampleRunStatus={sampleRunStatus}
                      sampleRunQueuePosition={sampleRunQueuePosition}
                      sampleRunErrorMessage={sampleRunErrorMessage}
                      sampleRunResult={sampleRunResult}
                      onRunSamples={() => void handleRunSamples()}
                      isSubmittingJudge={isSubmittingJudge}
                      judgeStatus={judgeStatus}
                      judgeQueuePosition={judgeQueuePosition}
                      judgeErrorMessage={judgeErrorMessage}
                      submission={latestSubmission}
                      isInterviewer={
                        fullRoom.type === "interview" &&
                        currentMember?.role === "interviewer"
                      }
                      onSubmit={() => void handleSubmitCode()}
                      activeTab={consoleActiveTab}
                      onActiveTabChange={setConsoleActiveTab}
                      fillContainer={true}
                      isExpanded={isConsoleExpanded}
                      onToggleExpand={handleToggleConsoleExpand}
                    />
                  )}
                </Panel>
              </Group>
            </Panel>

            <Separator
              data-testid="right-resize-handle"
              aria-label="Resize right panel"
              className="w-2 bg-transparent hover:bg-primary/30 focus-visible:bg-primary/50 transition-colors cursor-col-resize flex items-center justify-center shrink-0 focus-visible:outline-none rounded"
            />

            {/* Right Pane: Tabbed Participants & Chat Dock */}
            <Panel
              id="right"
              panelRef={rightPanelRef}
              collapsible
              collapsedSize="0%"
              defaultSize={
                settings.layout.rightCollapsed
                  ? "0%"
                  : `${settings.layout.rightWidthPct}%`
              }
              minSize="15%"
              maxSize="50%"
              className="min-w-0 min-h-0 flex flex-col"
            >
              {!settings.layout.rightCollapsed && (
                <div
                  data-testid="right-dock-panel"
                  className="h-full min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl overflow-hidden"
                >
                  <div className="border-b border-border-subtle bg-surface-subtle px-2 py-1.5 flex items-center justify-between gap-2 shrink-0">
                    <div
                      role="tablist"
                      aria-label="Right panel tabs"
                      className="flex items-center gap-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={settings.layout.rightActiveTab === "members"}
                        data-testid="right-tab-members"
                        onClick={() => updateLayout({ rightActiveTab: "members" })}
                        className={cn(
                          "px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          settings.layout.rightActiveTab === "members"
                            ? "bg-surface text-primary border border-border-subtle shadow-xs"
                            : "text-text-secondary hover:text-text-primary"
                        )}
                      >
                        Participants ({onlineCount})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={settings.layout.rightActiveTab === "chat"}
                        data-testid="right-tab-chat"
                        onClick={() => updateLayout({ rightActiveTab: "chat" })}
                        className={cn(
                          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          settings.layout.rightActiveTab === "chat"
                            ? "bg-surface text-primary border border-border-subtle shadow-xs"
                            : "text-text-secondary hover:text-text-primary"
                        )}
                      >
                        <span>Chat</span>
                        {unreadCount > 0 && (
                          <span
                            data-testid="right-tab-chat-unread"
                            className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-fg"
                          >
                            {unreadCount > 99 ? "99+" : unreadCount}
                          </span>
                        )}
                      </button>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        rightPanelRef.current?.collapse();
                        updateLayout({ rightCollapsed: true });
                      }}
                      aria-label="Collapse right panel"
                      title="Collapse right panel"
                      data-testid="right-collapse-button"
                      className="h-6 w-6 text-text-subtle hover:text-text-primary"
                    >
                      <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {settings.layout.rightActiveTab === "members" && (
                      <Suspense fallback={null}>
                        <MembersPanel
                          members={members}
                          currentMember={currentMember}
                          isLocalConnected={isLocalConnected}
                          onlineCount={onlineCount}
                          totalMembersCount={totalMembersCount}
                          isMemberOnline={isMemberOnline}
                          isOpen={isMembersOpen}
                          onToggle={() => {
                            rightPanelRef.current?.collapse();
                            updateLayout({ rightCollapsed: true });
                          }}
                          onRemoveMember={handleRemoveMember}
                          onKickMember={handleKickMember}
                          onBanMember={handleBanMember}
                          onUpdateRole={handleUpdateRole}
                          triggerRef={membersTriggerRef}
                          socketStatus={roomSocket.connectionStatus}
                          typingMemberIds={typingMemberIds}
                          typingMemberNames={typingMemberNames}
                          followingMemberId={roomFollow.followingTarget?.memberId ?? null}
                          followerMemberIds={roomFollow.followerMemberIds}
                          onToggleFollow={roomFollow.toggleFollow}
                          className="w-full h-full border-0 shadow-none"
                        />
                      </Suspense>
                    )}
                    <div
                      className={
                        settings.layout.rightActiveTab === "chat"
                          ? "flex-1 min-h-0 flex flex-col"
                          : "hidden"
                      }
                    >
                      <ChatPanel
                        messages={roomSocket.messages}
                        currentUserId={user?.id || currentMember?.id || ""}
                        currentMemberId={currentMember?.id}
                        currentUserName={
                          currentMember?.displayName ||
                          user?.displayName ||
                          guestName ||
                          ""
                        }
                        hasOnlinePeers={Boolean(onlineCount > 1)}
                        roomMembers={members}
                        isOpen={isChatOpen}
                        onToggle={() => {
                          rightPanelRef.current?.collapse();
                          updateLayout({ rightCollapsed: true });
                        }}
                        onSendMessage={roomSocket.sendMessage}
                        onRetryMessage={roomSocket.retryMessage}
                        onMarkMessageRead={roomSocket.markMessageRead}
                        onRefetchHistory={roomSocket.refetchHistory}
                        connectionStatus={roomSocket.connectionStatus}
                        isRateLimited={roomSocket.isRateLimited}
                        rateLimitCountdown={roomSocket.rateLimitCountdown}
                        isRoomEnded={isEnded}
                        isLoadingHistory={roomSocket.isLoadingHistory}
                        loadHistoryError={roomSocket.loadHistoryError}
                        hasEarlierMessages={roomSocket.hasEarlierMessages}
                        triggerRef={chatTriggerRef}
                        onUnreadCountChange={setUnreadCount}
                        typingMemberNames={typingMemberNames}
                        className="w-full h-full border-0 shadow-none"
                      />
                    </div>
                  </div>
                </div>
              )}
            </Panel>
          </Group>
        ) : (
          /* Responsive Tabbed Workspace (< 1024px) */
          <div
            data-testid="responsive-workspace"
            className="flex-1 min-h-0 flex flex-col bg-canvas"
          >
            <div className="border-b border-border-subtle bg-surface px-2 py-1.5 flex items-center gap-1 shrink-0">
              <div
                role="tablist"
                aria-label="Workspace panels"
                data-testid="responsive-workspace-tabs"
                className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1"
              >
                {(
                  [
                    { id: "editor", label: "Editor" },
                    { id: "console", label: "Console" },
                    { id: "problem", label: "Problem" },
                    { id: "participants", label: `Participants (${onlineCount})` },
                    { id: "chat", label: "Chat" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={mobileTab === tab.id}
                    data-testid={`mobile-tab-${tab.id}`}
                    onClick={() => setMobileTab(tab.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mobileTab === tab.id
                        ? "bg-primary/15 text-primary border border-primary/30"
                        : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.id === "chat" && unreadCount > 0 && (
                      <span
                        data-testid="mobile-tab-chat-unread"
                        className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-fg"
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {features.sessionReplay && (
                <Link
                  to={`/r/${fullRoom.slug}/replay`}
                  data-testid="mobile-replay-link"
                  className="sm:hidden shrink-0 inline-flex items-center justify-center rounded-lg border border-border-subtle bg-surface h-7 w-7 text-text-primary hover:bg-surface-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title="Open session replay"
                  aria-label="Open session replay"
                >
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>

            <div className="flex-1 min-h-0 flex flex-col p-2 overflow-hidden">
              {/* Cross-tab Follow notice when user is on Problem/Chat/Participants (<1024px) */}
              {mobileTab !== "editor" && roomFollow.followNotice && (
                <div
                  aria-live="polite"
                  data-testid="mobile-follow-notice"
                  className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary shrink-0"
                >
                  <span>{roomFollow.followNotice}</span>
                  <button
                    type="button"
                    onClick={roomFollow.dismissFollowNotice}
                    aria-label="Dismiss follow notice"
                    className="rounded p-0.5 hover:bg-primary/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              {/* Keep CollaborativeEditor mounted across tab switches (never unmount Monaco/Yjs) */}
              <div
                className={
                  mobileTab === "editor" ? "flex-1 min-h-0 flex flex-col" : "hidden"
                }
              >
                <Suspense fallback={<EditorLoadingSkeleton />}>
                  <CollaborativeEditor
                    doc={sync.doc}
                    provider={sync.provider}
                    status={sync.status}
                    isSynced={sync.isSynced}
                    error={sync.error}
                    language={selectedLanguage ?? fullRoom.language}
                    onLanguageChange={setSelectedLanguage}
                    problemId={attachedProblemId}
                    starterCode={
                      attachedProblemId && problemDetail?.id === attachedProblemId
                        ? problemDetail.starterCode
                        : null
                    }
                    onRun={() => void handleRunCode()}
                    onTypingUsersChange={setTypingUsers}
                    readOnly={
                      isEnded ||
                      currentMember?.role === "viewer" ||
                      (fullRoom.type === "interview" &&
                        currentMember?.role === "candidate" &&
                        (fullRoom.status !== "live" ||
                          interviewState?.candidateCanEdit === false))
                    }
                    autocompleteEnabled={
                      fullRoom.type === "interview" && currentMember?.role === "candidate"
                        ? (interviewState?.autocompleteEnabled ?? true)
                        : true
                    }
                    interviewAutocompleteEnabled={
                      fullRoom.type === "interview" && interviewState
                        ? interviewState.autocompleteEnabled
                        : undefined
                    }
                    roomTitle={fullRoom.title}
                    roomSlug={fullRoom.slug}
                    latestAuthorJoined={latestAuthorJoined}
                    presentCount={onlineCount}
                    editorSettings={settings.editor}
                    onUpdateEditorSettings={updateEditor}
                    isVisible={mobileTab === "editor"}
                    followingTarget={roomFollow.followingTarget}
                    followingTargetLabel={roomFollow.followingTargetLabel}
                    followerNames={roomFollow.followerNames}
                    followNotice={roomFollow.followNotice}
                    onStopFollow={roomFollow.stopFollow}
                    onDismissFollowNotice={roomFollow.dismissFollowNotice}
                    user={{
                      name:
                        user?.displayName ||
                        currentMember?.displayName ||
                        guestName ||
                        "Participant",
                      color: getParticipantColor(
                        currentMember?.memberId ||
                          currentMember?.id ||
                          user?.id ||
                          guestName ||
                          "Participant"
                      ),
                      memberId: currentMember?.memberId,
                    }}
                  />
                </Suspense>
              </div>

              {mobileTab === "console" && (
                <div className="flex-1 min-h-0 flex flex-col">
                  <TerminalConsole
                    language={selectedLanguage ?? fullRoom.language}
                    readOnly={
                      isEnded ||
                      currentMember?.role === "viewer" ||
                      (fullRoom.type === "interview" &&
                        currentMember?.role === "candidate" &&
                        fullRoom.status !== "live")
                    }
                    isViewer={currentMember?.role === "viewer"}
                    isRoomEnded={isEnded}
                    isPendingForUser={
                      isSubmittingRun ||
                      Boolean(
                        myPendingRunIdRef.current &&
                        runState.runId === myPendingRunIdRef.current &&
                        (runState.status === "queued" || runState.status === "running")
                      ) ||
                      Boolean(
                        (runState.status === "queued" || runState.status === "running") &&
                        runState.runBy &&
                        (runState.runBy.id === user?.id ||
                          runState.runBy.id === currentMember?.id)
                      )
                    }
                    runState={runState}
                    stdin={stdinText}
                    onStdinChange={setStdinText}
                    onRun={(stdinVal) => void handleRunCode(stdinVal)}
                    onClear={handleClearConsole}
                    hasProblem={Boolean(attachedProblemId)}
                    isFunctionMode={isFunctionMode}
                    paramMeta={problemDetail?.paramMeta ?? []}
                    canonicalSamples={canonicalSamples}
                    sampleCases={sampleCases}
                    selectedSampleCaseIndex={selectedSampleCaseIndex}
                    onSelectSampleCaseIndex={setSelectedSampleCaseIndex}
                    onChangeSampleCases={setSampleCases}
                    sampleRunStatus={sampleRunStatus}
                    sampleRunQueuePosition={sampleRunQueuePosition}
                    sampleRunErrorMessage={sampleRunErrorMessage}
                    sampleRunResult={sampleRunResult}
                    onRunSamples={() => void handleRunSamples()}
                    isSubmittingJudge={isSubmittingJudge}
                    judgeStatus={judgeStatus}
                    judgeQueuePosition={judgeQueuePosition}
                    judgeErrorMessage={judgeErrorMessage}
                    submission={latestSubmission}
                    isInterviewer={
                      fullRoom.type === "interview" &&
                      currentMember?.role === "interviewer"
                    }
                    onSubmit={() => void handleSubmitCode()}
                    activeTab={consoleActiveTab}
                    onActiveTabChange={setConsoleActiveTab}
                    fillContainer={true}
                  />
                </div>
              )}

              {mobileTab === "problem" && (
                <div className="flex-1 min-h-0 flex flex-col">
                  <Suspense
                    fallback={
                      <aside
                        data-testid="problem-panel"
                        className="h-full min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl p-4 space-y-3"
                      >
                        <Skeleton className="h-5 w-1/2" />
                        <Skeleton className="h-4 w-full" />
                      </aside>
                    }
                  >
                    <ProblemPanel
                      problem={problemDetail}
                      hasProblemId={Boolean(attachedProblemId)}
                      isLoading={problemLoading}
                      error={problemError}
                      canChangeProblem={
                        !isEnded &&
                        fullRoom.status === "open" &&
                        (currentMember?.role === "owner" ||
                          currentMember?.role === "interviewer")
                      }
                      submissions={roomSubmissions}
                      isLoadingSubmissions={isLoadingSubmissions}
                      onUseSampleStdin={handleUseSampleStdin}
                      onLoadSampleTestcase={handleLoadSampleTestcase}
                      onChangeProblem={() => setIsPickerOpen(true)}
                      onSelectSubmission={(sub) => {
                        setLatestSubmission(sub);
                        setJudgeStatus("finished");
                        setConsoleActiveTab("results");
                        setMobileTab("console");
                      }}
                      onRefreshSubmissions={() => void fetchSubmissions()}
                    />
                  </Suspense>
                </div>
              )}

              {mobileTab === "participants" && (
                <div className="flex-1 min-h-0 flex flex-col">
                  <Suspense fallback={null}>
                    <MembersPanel
                      members={members}
                      currentMember={currentMember}
                      isLocalConnected={isLocalConnected}
                      onlineCount={onlineCount}
                      totalMembersCount={totalMembersCount}
                      isMemberOnline={isMemberOnline}
                      isOpen={true}
                      onToggle={() => setMobileTab("editor")}
                      onRemoveMember={handleRemoveMember}
                      onKickMember={handleKickMember}
                      onBanMember={handleBanMember}
                      onUpdateRole={handleUpdateRole}
                      triggerRef={membersTriggerRef}
                      socketStatus={roomSocket.connectionStatus}
                      typingMemberIds={typingMemberIds}
                      typingMemberNames={typingMemberNames}
                      followingMemberId={roomFollow.followingTarget?.memberId ?? null}
                      followerMemberIds={roomFollow.followerMemberIds}
                      onToggleFollow={roomFollow.toggleFollow}
                      className="w-full h-full border border-border-subtle rounded-xl shadow-none"
                    />
                  </Suspense>
                </div>
              )}

              <div
                className={
                  mobileTab === "chat" ? "flex-1 min-h-0 flex flex-col" : "hidden"
                }
              >
                <ChatPanel
                  messages={roomSocket.messages}
                  currentUserId={user?.id || currentMember?.id || ""}
                  currentMemberId={currentMember?.id}
                  currentUserName={
                    currentMember?.displayName || user?.displayName || guestName || ""
                  }
                  hasOnlinePeers={Boolean(onlineCount > 1)}
                  roomMembers={members}
                  isOpen={mobileTab === "chat"}
                  onToggle={() => setMobileTab("editor")}
                  onSendMessage={roomSocket.sendMessage}
                  onRetryMessage={roomSocket.retryMessage}
                  onMarkMessageRead={roomSocket.markMessageRead}
                  onRefetchHistory={roomSocket.refetchHistory}
                  connectionStatus={roomSocket.connectionStatus}
                  isRateLimited={roomSocket.isRateLimited}
                  rateLimitCountdown={roomSocket.rateLimitCountdown}
                  isRoomEnded={isEnded}
                  isLoadingHistory={roomSocket.isLoadingHistory}
                  loadHistoryError={roomSocket.loadHistoryError}
                  hasEarlierMessages={roomSocket.hasEarlierMessages}
                  triggerRef={chatTriggerRef}
                  onUnreadCountChange={setUnreadCount}
                  typingMemberNames={typingMemberNames}
                  className="w-full h-full border border-border-subtle rounded-xl shadow-none"
                />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Lazy In-Room Problem Picker & Custom Problem Modals */}
      <Suspense fallback={null}>
        {isPickerOpen && (
          <ProblemPickerModal
            open={isPickerOpen}
            onOpenChange={setIsPickerOpen}
            currentProblemId={attachedProblemId}
            onSelect={(pid) => void handleAttachProblem(pid)}
            onCreateCustom={() => setIsCustomProblemOpen(true)}
          />
        )}
        {isCustomProblemOpen && (
          <CustomProblemForm
            open={isCustomProblemOpen}
            onOpenChange={setIsCustomProblemOpen}
            onCreated={(created) => {
              void handleAttachProblem(created.id);
            }}
          />
        )}
      </Suspense>

      {/* Keyboard Shortcuts Cheatsheet Modal (Radix Modal: Esc close, focus trap, accessible heading) */}
      <Modal open={isShortcutsOpen} onOpenChange={setIsShortcutsOpen}>
        <ModalContent
          data-testid="keyboard-shortcuts-modal"
          className="sm:max-w-sm rounded-2xl p-5"
        >
          <ModalHeader className="mb-3 pb-3 border-b border-border-subtle">
            <div className="flex items-center gap-2">
              <Keyboard className="h-4 w-4 text-primary" aria-hidden="true" />
              <ModalTitle className="text-sm font-semibold">
                Workspace Shortcuts
              </ModalTitle>
            </div>
            <ModalDescription className="sr-only">
              Keyboard shortcuts for navigating PairPrep panels, editor settings, and code
              execution.
            </ModalDescription>
          </ModalHeader>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Command Palette</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + Shift + P
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Workspace Settings</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + ,
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Toggle Participants Panel</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + B
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Toggle Room Chat Panel</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + J
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Run Code in Sandbox</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + Enter
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Editor Text Size</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + / - / 0
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-border-subtle/50">
              <span className="text-text-secondary">Toggle Editor Tab Focus</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-primary">
                Ctrl + M
              </kbd>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-text-secondary">Close Open Drawers</span>
              <kbd className="px-2 py-0.5 rounded bg-canvas border border-border-subtle font-mono text-[11px] text-text-subtle">
                Escape
              </kbd>
            </div>
          </div>
        </ModalContent>
      </Modal>

      {/* Leave Room Modal */}
      {isLeaveModalOpen && (
        <Modal
          open={isLeaveModalOpen}
          onOpenChange={(open) => {
            if (!open && !isLeaving) {
              setIsLeaveModalOpen(false);
              setLeaveError(null);
            }
          }}
        >
          <ModalContent data-testid="leave-room-modal" className="sm:max-w-md">
            <ModalHeader>
              <div className="flex items-center gap-2 text-destructive-text">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <ModalTitle>Leave Room</ModalTitle>
              </div>
              <ModalDescription className="text-text-subtle text-xs mt-2">
                Are you sure you want to leave this practice room? You can rejoin later
                using the invite link.
              </ModalDescription>
            </ModalHeader>
            {leaveError && (
              <p
                data-testid="leave-error-message"
                className="text-xs text-destructive-text bg-destructive/10 p-2 rounded border border-destructive/20 mt-2"
              >
                {leaveError}
              </p>
            )}
            <ModalFooter className="mt-4 gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={isLeaving}
                onClick={() => {
                  setIsLeaveModalOpen(false);
                  setLeaveError(null);
                }}
                data-testid="cancel-leave-button"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={isLeaving}
                onClick={handleLeaveRoom}
                data-testid="confirm-leave-button"
              >
                {isLeaving ? "Leaving..." : "Leave Room"}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}

      {/* End Session Modal */}
      {isEndModalOpen && (
        <Modal
          open={isEndModalOpen}
          onOpenChange={(open) => {
            if (!open && !isEnding) {
              setIsEndModalOpen(false);
              setEndError(null);
            }
          }}
        >
          <ModalContent data-testid="end-session-modal" className="sm:max-w-md">
            <ModalHeader>
              <div className="flex items-center gap-2 text-destructive-text">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <ModalTitle>End Practice Session</ModalTitle>
              </div>
              <ModalDescription className="text-text-subtle text-xs mt-2">
                Are you sure you want to end this session? The room will become
                permanently read-only for all participants.
              </ModalDescription>
            </ModalHeader>
            {endError && (
              <p
                data-testid="end-error-message"
                className="text-xs text-destructive-text bg-destructive/10 p-2 rounded border border-destructive/20 mt-2"
              >
                {endError}
              </p>
            )}
            <ModalFooter className="mt-4 gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={isEnding}
                onClick={() => {
                  setIsEndModalOpen(false);
                  setEndError(null);
                }}
                data-testid="cancel-end-button"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={isEnding}
                onClick={handleEndRoom}
                data-testid="confirm-end-button"
              >
                {isEnding ? "Ending..." : "End Session"}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}

      {/* Delete Room Modal (Owner only) */}
      {isDeleteModalOpen && (
        <Modal
          open={isDeleteModalOpen}
          onOpenChange={(open) => {
            if (!open && !isDeleting) {
              setIsDeleteModalOpen(false);
              setDeleteError(null);
              setDeleteConfirmationInput("");
            }
          }}
        >
          <ModalContent data-testid="delete-room-modal" className="sm:max-w-md">
            <ModalHeader>
              <div className="flex items-center gap-2 text-destructive-text">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <ModalTitle>Delete Room Permanently</ModalTitle>
              </div>
              <ModalDescription className="text-text-subtle text-xs mt-2">
                This action is permanent and cannot be undone. All active participants
                will be immediately disconnected, and all code, chat messages, and room
                data will be deleted.
              </ModalDescription>
            </ModalHeader>

            <div className="space-y-3 py-2 text-xs">
              <p className="text-text-secondary leading-relaxed">
                To confirm deletion, please type{" "}
                <span className="font-semibold text-text-primary select-all font-mono">
                  {room?.title || slug}
                </span>{" "}
                or{" "}
                <span className="font-semibold text-text-primary select-all font-mono">
                  {room?.slug || slug}
                </span>{" "}
                below:
              </p>
              <Input
                data-testid="delete-room-input"
                value={deleteConfirmationInput}
                onChange={(e) => setDeleteConfirmationInput(e.target.value)}
                placeholder="Enter room name or slug to confirm"
                disabled={isDeleting}
                className="w-full text-xs"
                autoFocus
              />
            </div>

            {deleteError && (
              <p
                data-testid="delete-error-message"
                className="text-xs text-destructive-text bg-destructive/10 p-2 rounded border border-destructive/20 mt-2"
              >
                {deleteError}
              </p>
            )}

            <ModalFooter className="mt-4 gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={isDeleting}
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setDeleteError(null);
                  setDeleteConfirmationInput("");
                }}
                data-testid="cancel-delete-button"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={!isDeleteConfirmed || isDeleting}
                onClick={handleDeleteRoom}
                data-testid="confirm-delete-button"
              >
                {isDeleting ? "Deleting..." : "Delete Room"}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}
      {features.scorecard &&
        scorecardMounted &&
        fullRoom.type === "interview" &&
        currentMember?.role === "interviewer" &&
        slug && (
          <Suspense fallback={null}>
            <LazyScorecardPanel
              slug={slug}
              isOpen={scorecardOpen}
              onClose={() => setScorecardOpen(false)}
              onRegisterFlush={handleRegisterScorecardFlush}
            />
          </Suspense>
        )}
      {isRoomSettingsOpen && user && fullRoom.ownerId === user.id && slug && (
        <Suspense fallback={null}>
          <LazyRoomSettingsModal
            open={isRoomSettingsOpen}
            slug={fullRoom.slug}
            roomTitle={fullRoom.title}
            roomType={fullRoom.type}
            roomStatus={fullRoom.status}
            ownerId={fullRoom.ownerId}
            members={members}
            onClose={() => setIsRoomSettingsOpen(false)}
            onRenamed={applyRoomRenamed}
            onRotated={applyLinkRotation}
            onTransferred={applyOwnershipTransfer}
          />
        </Suspense>
      )}
    </div>
  );
}
