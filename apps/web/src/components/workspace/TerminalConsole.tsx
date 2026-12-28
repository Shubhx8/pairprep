import { useState, useCallback, useEffect, useRef, lazy, Suspense } from "react";
import {
  Terminal,
  Play,
  Send,
  RotateCcw,
  Maximize2,
  Minimize2,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  Clock,
  Cpu,
  FileWarning,
  ServerCrash,
  Loader2,
  Copy,
  Check,
  AlertTriangle,
} from "lucide-react";
import {
  RUN_STDIN_MAX_BYTES,
  stripAnsiAndControl,
  type RunByDto,
  type RunVerdict,
} from "@pairprep/shared";
import type {
  ProblemParamMeta,
  SampleRunCaseInput,
  SampleRunRecordDto,
} from "@pairprep/shared/judge";
import type { SubmissionAnyDto } from "../../lib/apiClient.js";
import { Button } from "../ui/Button.js";
import { cn } from "../../lib/utils.js";
import type { SupportedEditorLanguage } from "../CodeEditor.js";

const JudgeResultsView = lazy(() =>
  import("./JudgeResultsView.js").then((m) => ({ default: m.JudgeResultsView }))
);
const SampleTestcasePanel = lazy(() =>
  import("./SampleTestcasePanel.js").then((m) => ({ default: m.SampleTestcasePanel }))
);
const SampleTestResultView = lazy(() =>
  import("./SampleTestResultView.js").then((m) => ({ default: m.SampleTestResultView }))
);

export const INITIAL_RENDER_CAP_CHARS = 100 * 1024;

export interface ConsoleRunState {
  status: "idle" | "queued" | "running" | "finished" | "failed";
  runId: string | null;
  language: SupportedEditorLanguage;
  queuePosition: number | null;
  verdict: RunVerdict | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  exitCode: number | null;
  signal: string | null;
  durationMs: number | null;
  compileDurationMs?: number;
  runBy: RunByDto | null;
  finishedAt: string | null;
  errorKind: "rate_limit" | "unavailable" | "error" | null;
  errorMessage: string | null;
  retryAfterSec: number | null;
}

export const INITIAL_CONSOLE_RUN_STATE: ConsoleRunState = {
  status: "idle",
  runId: null,
  language: "python",
  queuePosition: null,
  verdict: null,
  stdout: "",
  stderr: "",
  truncated: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  exitCode: null,
  signal: null,
  durationMs: null,
  runBy: null,
  finishedAt: null,
  errorKind: null,
  errorMessage: null,
  retryAfterSec: null,
};

interface VerdictDisplayMeta {
  label: RunVerdict;
  badgeClass: string;
  explanation: string;
  hint: string;
}

export const VERDICT_META: Record<RunVerdict, VerdictDisplayMeta> = {
  Completed: {
    label: "Completed",
    badgeClass: "bg-success/15 text-success border-success/40",
    explanation: "Your program exited cleanly with status 0.",
    hint: "Review Output and Errors tabs to inspect your result.",
  },
  "Compile Error": {
    label: "Compile Error",
    badgeClass: "bg-destructive/15 text-destructive-text border-destructive/40",
    explanation: "Compilation failed before execution started.",
    hint: "Check the Errors tab for compiler line numbers and syntax details.",
  },
  "Runtime Error": {
    label: "Runtime Error",
    badgeClass: "bg-destructive/15 text-destructive-text border-destructive/40",
    explanation: "Your program stopped unexpectedly with a non-zero exit code or signal.",
    hint: "Inspect the Errors tab for tracebacks, uncaught exceptions, or invalid operations.",
  },
  "Time Limit": {
    label: "Time Limit",
    badgeClass: "bg-warning/15 text-warning border-warning/40",
    explanation: "Execution exceeded the wall-clock time limit and was stopped.",
    hint: "Look for infinite loops, blocking I/O, or slow nested iterations.",
  },
  "Memory Limit": {
    label: "Memory Limit",
    badgeClass: "bg-destructive/15 text-destructive-text border-destructive/40",
    explanation: "Execution exceeded the sandbox memory limit.",
    hint: "Reduce large array/buffer allocations or deep recursion.",
  },
  "Output Limit": {
    label: "Output Limit",
    badgeClass: "bg-warning/15 text-warning border-warning/40",
    explanation: "Program output exceeded the 1 MB sandbox cap and was cut off.",
    hint: "Remove debug prints inside loops or print only the final answer.",
  },
  "Internal Error": {
    label: "Internal Error",
    badgeClass: "bg-surface-hover text-text-secondary border-border-input",
    explanation: "Execution could not finish due to a temporary runner or queue issue.",
    hint: "Your code is not at fault. Wait a moment and try running again.",
  },
};

function renderVerdictIcon(verdict: RunVerdict) {
  const iconClass = "h-3.5 w-3.5 shrink-0";
  switch (verdict) {
    case "Completed":
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
    case "Compile Error":
      return <XCircle className={iconClass} aria-hidden="true" />;
    case "Runtime Error":
      return <AlertOctagon className={iconClass} aria-hidden="true" />;
    case "Time Limit":
      return <Clock className={iconClass} aria-hidden="true" />;
    case "Memory Limit":
      return <Cpu className={iconClass} aria-hidden="true" />;
    case "Output Limit":
      return <FileWarning className={iconClass} aria-hidden="true" />;
    case "Internal Error":
      return <ServerCrash className={iconClass} aria-hidden="true" />;
  }
}

export type ConsoleTabType =
  "output" | "errors" | "input" | "results" | "testcase" | "test_result";

export interface TerminalConsoleProps {
  language?: SupportedEditorLanguage;
  readOnly?: boolean;
  isViewer?: boolean;
  isRoomEnded?: boolean;
  isPendingForUser?: boolean;
  runState?: ConsoleRunState;
  stdin?: string;
  onStdinChange?: (value: string) => void;
  onRun?: (stdin: string) => void;
  onClear?: () => void;
  hasProblem?: boolean;
  isFunctionMode?: boolean;
  paramMeta?: readonly ProblemParamMeta[];
  canonicalSamples?: readonly string[];
  sampleCases?: readonly SampleRunCaseInput[];
  selectedSampleCaseIndex?: number;
  onSelectSampleCaseIndex?: (idx: number) => void;
  onChangeSampleCases?: (next: SampleRunCaseInput[]) => void;
  sampleRunStatus?: "idle" | "queued" | "running" | "finished" | "failed";
  sampleRunQueuePosition?: number | null;
  sampleRunErrorMessage?: string | null;
  sampleRunResult?: SampleRunRecordDto | null;
  onRunSamples?: () => void;
  isSubmittingJudge?: boolean;
  judgeStatus?: "idle" | "queued" | "running" | "finished" | "failed";
  judgeQueuePosition?: number | null;
  judgeErrorMessage?: string | null;
  submission?: SubmissionAnyDto | null;
  isInterviewer?: boolean;
  onSubmit?: () => void;
  activeTab?: ConsoleTabType;
  onActiveTabChange?: (tab: ConsoleTabType) => void;
  fillContainer?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  className?: string;
}

type TabType = ConsoleTabType;

export function TerminalConsole({
  language = "python",
  readOnly = false,
  isViewer = false,
  isRoomEnded = false,
  isPendingForUser = false,
  runState = INITIAL_CONSOLE_RUN_STATE,
  stdin: controlledStdin,
  onStdinChange,
  onRun,
  onClear,
  hasProblem = false,
  isFunctionMode = false,
  paramMeta = [],
  canonicalSamples = [],
  sampleCases = [],
  selectedSampleCaseIndex = 0,
  onSelectSampleCaseIndex,
  onChangeSampleCases,
  sampleRunStatus = "idle",
  sampleRunQueuePosition = null,
  sampleRunErrorMessage = null,
  sampleRunResult = null,
  onRunSamples,
  isSubmittingJudge = false,
  judgeStatus = "idle",
  judgeQueuePosition = null,
  judgeErrorMessage = null,
  submission = null,
  isInterviewer = false,
  onSubmit,
  activeTab: controlledActiveTab,
  onActiveTabChange,
  fillContainer = false,
  isExpanded: controlledIsExpanded,
  onToggleExpand,
  className,
}: TerminalConsoleProps) {
  const [internalActiveTab, setInternalActiveTab] = useState<TabType>("output");
  const activeTab =
    controlledActiveTab !== undefined ? controlledActiveTab : internalActiveTab;
  const setActiveTab = useCallback(
    (next: TabType) => {
      if (controlledActiveTab === undefined) {
        setInternalActiveTab(next);
      }
      onActiveTabChange?.(next);
    },
    [controlledActiveTab, onActiveTabChange]
  );
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded =
    controlledIsExpanded !== undefined ? controlledIsExpanded : internalExpanded;
  const [internalStdin, setInternalStdin] = useState("");
  const [showFullOutput, setShowFullOutput] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retryRemainingSec, setRetryRemainingSec] = useState<number>(0);
  const [sampleHasInvalidInput, setSampleHasInvalidInput] = useState(false);

  const outputScrollRef = useRef<HTMLDivElement | null>(null);
  const isScrolledUpRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFinishedKeyRef = useRef<string | null>(null);

  const stdinValue = controlledStdin !== undefined ? controlledStdin : internalStdin;
  const handleStdinUpdate = useCallback(
    (nextVal: string) => {
      if (controlledStdin === undefined) {
        setInternalStdin(nextVal);
      }
      onStdinChange?.(nextVal);
    },
    [controlledStdin, onStdinChange]
  );

  // Sync 429 Retry-After live countdown timer
  useEffect(() => {
    if (
      runState.errorKind === "rate_limit" &&
      typeof runState.retryAfterSec === "number" &&
      runState.retryAfterSec > 0
    ) {
      setRetryRemainingSec(Math.ceil(runState.retryAfterSec));
    } else {
      setRetryRemainingSec(0);
    }
  }, [runState.errorKind, runState.retryAfterSec, runState.runId, runState.errorMessage]);

  useEffect(() => {
    if (retryRemainingSec <= 0) return;
    const timer = setInterval(() => {
      setRetryRemainingSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryRemainingSec]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Reset Show More toggle when active run changes or tab switches
  useEffect(() => {
    setShowFullOutput(false);
  }, [runState.runId, activeTab]);

  // Switch automatically to Errors tab when a run finishes with non-empty stderr and empty stdout
  useEffect(() => {
    if (runState.status !== "finished" || !runState.runId) return;
    const key = `${runState.runId}:${runState.finishedAt ?? ""}`;
    if (lastFinishedKeyRef.current === key) return;
    lastFinishedKeyRef.current = key;

    if (
      activeTab === "results" ||
      activeTab === "testcase" ||
      activeTab === "test_result"
    )
      return;
    if (
      runState.stderr.length > 0 &&
      runState.stdout.length === 0 &&
      activeTab !== "input"
    ) {
      setActiveTab("errors");
    } else if (runState.stdout.length > 0 && activeTab === "input") {
      setActiveTab("output");
    }
  }, [
    runState.status,
    runState.runId,
    runState.finishedAt,
    runState.stdout,
    runState.stderr,
    activeTab,
    setActiveTab,
  ]);

  const cleanStdout = stripAnsiAndControl(runState.stdout);
  const cleanStderr = stripAnsiAndControl(runState.stderr);
  const activeStreamText = activeTab === "errors" ? cleanStderr : cleanStdout;
  const exceedsRenderCap = activeStreamText.length > INITIAL_RENDER_CAP_CHARS;
  const renderedStreamText =
    exceedsRenderCap && !showFullOutput
      ? activeStreamText.slice(0, INITIAL_RENDER_CAP_CHARS)
      : activeStreamText;

  // Preserve scroll position when user has scrolled up; auto-scroll only when near bottom
  const handleOutputScroll = useCallback(() => {
    const el = outputScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isScrolledUpRef.current = distanceFromBottom > 16;
  }, []);

  useEffect(() => {
    if (activeTab === "input") return;
    const el = outputScrollRef.current;
    if (!el || isScrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [renderedStreamText, runState.status, activeTab]);

  const handleCopy = useCallback(async () => {
    const textToCopy = activeTab === "input" ? stdinValue : activeStreamText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard?.writeText(textToCopy);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
  }, [activeTab, activeStreamText, stdinValue]);

  const handleRunClick = useCallback(() => {
    if (isFunctionMode && onRunSamples) {
      onRunSamples();
      return;
    }
    onRun?.(stdinValue);
  }, [isFunctionMode, onRunSamples, onRun, stdinValue]);

  const isSamplePending = sampleRunStatus === "queued" || sampleRunStatus === "running";
  const isJudgePending =
    isSubmittingJudge || judgeStatus === "queued" || judgeStatus === "running";
  const showResultsTab = hasProblem || Boolean(submission) || judgeStatus !== "idle";
  const isQueuePending =
    isPendingForUser ||
    runState.status === "queued" ||
    runState.status === "running" ||
    isSamplePending ||
    isJudgePending;
  const isRateLimited = retryRemainingSec > 0;
  const isDisabled =
    isViewer || isRoomEnded || readOnly || isQueuePending || isRateLimited;
  const isRunButtonDisabled = isDisabled || (isFunctionMode && sampleHasInvalidInput);

  let disabledReason: string | null = null;
  if (isViewer) {
    disabledReason = "View-only role: viewers cannot run code.";
  } else if (isRoomEnded) {
    disabledReason = "Session ended: code execution is disabled.";
  } else if (readOnly) {
    disabledReason = "Editor is read-only.";
  } else if (isRateLimited) {
    disabledReason = `Rate limited: retry in ${retryRemainingSec}s.`;
  } else if (isQueuePending) {
    disabledReason =
      runState.status === "queued" && runState.queuePosition
        ? `Queued (#${runState.queuePosition})...`
        : "Execution in progress...";
  }

  const verdictMeta = runState.verdict ? VERDICT_META[runState.verdict] : null;
  const stdinBytes = new TextEncoder().encode(stdinValue).length;

  let liveAnnouncement = "";
  if (runState.status === "finished" && runState.verdict) {
    liveAnnouncement = `Run finished: ${runState.verdict}${
      runState.runBy ? ` by ${runState.runBy.displayName}` : ""
    }`;
  } else if (sampleRunStatus === "finished" && sampleRunResult?.verdictSummary) {
    liveAnnouncement = `Sample run finished: ${sampleRunResult.verdictSummary}`;
  } else if (runState.status === "failed" && runState.errorMessage) {
    liveAnnouncement =
      runState.errorKind === "unavailable"
        ? "Run is unavailable right now. You can keep editing."
        : `Run failed: ${runState.errorMessage}`;
  }

  return (
    <div
      data-testid="terminal-console"
      className={cn(
        "bg-surface border border-border-subtle rounded-xl flex flex-col overflow-hidden shadow-xs transition-[height] duration-200 motion-reduce:transition-none",
        fillContainer
          ? "h-full min-h-0"
          : isExpanded
            ? "h-64 sm:h-72 shrink-0"
            : isFunctionMode
              ? "h-56 lg:h-60 shrink-0"
              : "h-36 lg:h-40 shrink-0",
        className
      )}
    >
      {/* Screen-reader live region announcing completion/failure */}
      <div aria-live="polite" data-testid="terminal-live-region" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Header bar */}
      <div className="border-b border-border-subtle bg-surface-hover/40 px-2.5 sm:px-3 py-1.5 flex items-center justify-between gap-2 text-xs shrink-0 select-none flex-wrap">
        <div className="flex items-center gap-2 min-w-0 max-w-full">
          <div className="flex items-center gap-1.5 text-text-primary font-semibold text-xs shrink-0">
            <Terminal className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Console</span>
          </div>

          <span className="h-3 w-px bg-border-subtle hidden md:block shrink-0" />

          {/* Console Tabs: Testcase/Test Result/Results (function mode) vs Output/Errors/Input (stdio/freeform) */}
          <div
            role="tablist"
            aria-label="Execution console tabs"
            className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar"
          >
            {isFunctionMode ? (
              <>
                <button
                  type="button"
                  role="tab"
                  data-testid="sample-testcase-tab"
                  aria-selected={activeTab === "testcase"}
                  onClick={() => setActiveTab("testcase")}
                  className={cn(
                    "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activeTab === "testcase"
                      ? "bg-surface text-primary border border-border-subtle font-medium"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                  )}
                >
                  Testcase
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="sample-result-tab"
                  aria-selected={activeTab === "test_result"}
                  onClick={() => setActiveTab("test_result")}
                  className={cn(
                    "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activeTab === "test_result"
                      ? "bg-surface text-primary border border-border-subtle font-medium"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                  )}
                >
                  <span>Test Result</span>
                  {sampleRunResult?.verdictSummary && (
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full shrink-0",
                        sampleRunResult.verdictSummary === "Accepted"
                          ? "bg-success"
                          : sampleRunResult.verdictSummary === "Executed"
                            ? "bg-primary"
                            : "bg-destructive"
                      )}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "output"}
                  onClick={() => setActiveTab("output")}
                  className={cn(
                    "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activeTab === "output"
                      ? "bg-surface text-primary border border-border-subtle font-medium"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                  )}
                >
                  Output
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "errors"}
                  onClick={() => setActiveTab("errors")}
                  className={cn(
                    "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activeTab === "errors"
                      ? "bg-surface text-primary border border-border-subtle font-medium"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                  )}
                >
                  <span>Errors</span>
                  {cleanStderr.length > 0 && (
                    <span
                      data-testid="errors-indicator"
                      className="px-1 rounded-full bg-destructive/20 text-destructive-text text-[11px]"
                    >
                      !
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "input"}
                  onClick={() => setActiveTab("input")}
                  className={cn(
                    "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    activeTab === "input"
                      ? "bg-surface text-primary border border-border-subtle font-medium"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                  )}
                >
                  Input
                </button>
              </>
            )}
            {showResultsTab && (
              <button
                type="button"
                role="tab"
                data-testid="judge-results-tab"
                aria-selected={activeTab === "results"}
                onClick={() => setActiveTab("results")}
                className={cn(
                  "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center px-2 py-1 rounded text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeTab === "results"
                    ? "bg-surface text-primary border border-border-subtle font-medium"
                    : "text-text-secondary hover:text-text-primary hover:bg-surface/60"
                )}
              >
                <span>Results</span>
                {submission?.verdictSummary && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[10px] leading-none font-mono tabular-nums",
                      submission.verdictSummary === "Accepted"
                        ? "bg-success/20 text-success"
                        : "bg-destructive/20 text-destructive-text"
                    )}
                  >
                    {submission.passedTests}/{submission.totalTests}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Live Run Status / Verdict Pill */}
          {runState.status === "queued" && (
            <span
              data-testid="terminal-status-pill"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border border-warning/40 bg-warning/15 text-warning"
            >
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                Queued{runState.queuePosition ? ` (#${runState.queuePosition})` : ""}
              </span>
            </span>
          )}

          {runState.status === "running" && (
            <span
              data-testid="terminal-status-pill"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border border-primary/40 bg-primary/15 text-primary"
            >
              <Loader2
                className="h-3 w-3 animate-spin motion-reduce:animate-none shrink-0"
                aria-hidden="true"
              />
              <span>Running ({language})</span>
            </span>
          )}

          {verdictMeta && runState.status === "finished" && (
            <span
              data-testid="terminal-verdict-badge"
              className={cn(
                "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border font-semibold",
                verdictMeta.badgeClass
              )}
            >
              {renderVerdictIcon(verdictMeta.label)}
              <span>{verdictMeta.label}</span>
            </span>
          )}

          {(runState.truncated ||
            runState.stdoutTruncated ||
            runState.stderrTruncated) && (
            <span
              data-testid="terminal-truncated-badge"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border border-warning/40 bg-warning/15 text-warning"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Truncated</span>
            </span>
          )}
        </div>

        {/* Right: Attribution + Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {runState.runBy && (
            <span
              data-testid="terminal-run-attribution"
              className="hidden md:inline text-[11px] font-mono text-text-secondary mr-1"
            >
              Ran by {runState.runBy.displayName}
              {typeof runState.durationMs === "number"
                ? ` · ${runState.durationMs} ms`
                : ""}
            </span>
          )}

          {/* Run Code Button */}
          <Button
            type="button"
            variant={hasProblem && onSubmit ? "secondary" : "primary"}
            size="sm"
            onClick={handleRunClick}
            disabled={isRunButtonDisabled}
            aria-label="Run Code in Sandbox"
            title={disabledReason ?? "Execute Code (Ctrl/Cmd + Enter)"}
            className="h-7 px-2.5 text-xs gap-1 shadow-xs focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="terminal-run-button"
          >
            {isQueuePending && !isJudgePending ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            )}
            <span className="font-semibold">Run</span>
            <kbd className="hidden md:inline text-[11px] font-mono px-1 rounded border border-current/30 ml-0.5">
              ^↵
            </kbd>
          </Button>

          {/* Submit Code Button (visible when a problem is attached) */}
          {hasProblem && onSubmit && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onSubmit}
              disabled={isDisabled}
              aria-label="Submit solution for judging"
              title={disabledReason ?? "Submit solution against all tests"}
              className="h-7 px-2.5 text-xs gap-1 shadow-xs enabled:active:scale-[0.96] motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="submit-code-button"
            >
              {isJudgePending ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <Send className="h-3 w-3" aria-hidden="true" />
              )}
              <span className="font-semibold">Submit</span>
            </Button>
          )}

          {/* Copy Output Button */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => void handleCopy()}
            aria-label="Copy output"
            title="Copy active output"
            className="h-7 w-7 text-text-secondary hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="terminal-copy-button"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>

          {/* Clear Button */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onClear?.()}
            aria-label="Clear Console Output"
            title="Clear Console Output"
            className="h-7 w-7 text-text-secondary hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="terminal-clear-button"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          {/* Expand / Minimize Toggle */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => {
              if (onToggleExpand) {
                onToggleExpand();
              } else {
                setInternalExpanded((prev) => !prev);
              }
            }}
            aria-label={isExpanded ? "Minimize Console Height" : "Expand Console Height"}
            aria-pressed={isExpanded}
            title={isExpanded ? "Minimize Console" : "Expand Console"}
            className="h-7 w-7 text-text-secondary hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="terminal-expand-button"
          >
            {isExpanded ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      {/* Disabled reason or Rate-Limit / Unavailable Alert Strip */}
      {runState.status === "failed" && runState.errorMessage && (
        <div
          role="status"
          data-testid="terminal-error-banner"
          className={cn(
            "px-3 py-1.5 text-xs border-b border-border-subtle flex items-center justify-between gap-2 shrink-0",
            runState.errorKind === "rate_limit"
              ? "bg-warning/15 text-warning"
              : "bg-destructive/15 text-destructive-text"
          )}
        >
          <span>
            {runState.errorKind === "rate_limit"
              ? retryRemainingSec > 0
                ? `Rate limit reached. Retry in ${retryRemainingSec}s.`
                : "Rate limit window cleared. You may run again."
              : runState.errorKind === "unavailable"
                ? "Run is unavailable right now. You can keep editing."
                : runState.errorMessage}
          </span>
        </div>
      )}

      {disabledReason && runState.status !== "failed" && (
        <div
          data-testid="terminal-disabled-reason"
          className="px-3 py-1 text-[11px] font-mono text-text-secondary bg-surface border-b border-border-subtle shrink-0"
        >
          {disabledReason}
        </div>
      )}

      {/* Body Content Area */}
      <div
        ref={outputScrollRef}
        onScroll={handleOutputScroll}
        data-testid="terminal-output-scroll"
        className="flex-1 p-3 font-mono text-xs text-text-secondary bg-canvas overflow-y-auto overscroll-contain select-text"
      >
        {activeTab === "testcase" && isFunctionMode ? (
          <Suspense
            fallback={
              <p className="text-xs text-text-subtle py-4 text-center font-sans">
                Loading test cases...
              </p>
            }
          >
            <SampleTestcasePanel
              paramMeta={paramMeta}
              canonicalSamples={canonicalSamples}
              cases={sampleCases}
              selectedCaseIndex={selectedSampleCaseIndex}
              readOnly={isViewer || isRoomEnded || readOnly}
              onSelectCaseIndex={(idx) => onSelectSampleCaseIndex?.(idx)}
              onChangeCases={(next) => onChangeSampleCases?.(next)}
              onValidationChange={setSampleHasInvalidInput}
            />
          </Suspense>
        ) : activeTab === "test_result" && isFunctionMode ? (
          <Suspense
            fallback={
              <p className="text-xs text-text-subtle py-4 text-center font-sans">
                Loading test results...
              </p>
            }
          >
            <SampleTestResultView
              result={sampleRunResult}
              status={sampleRunStatus}
              queuePosition={sampleRunQueuePosition}
              errorMessage={sampleRunErrorMessage}
              paramMeta={paramMeta}
              onRetryRun={onRunSamples}
            />
          </Suspense>
        ) : activeTab === "results" ? (
          <Suspense
            fallback={
              <p className="text-xs text-text-subtle py-4 text-center font-sans">
                Loading judge results...
              </p>
            }
          >
            <JudgeResultsView
              submission={submission}
              status={judgeStatus}
              queuePosition={judgeQueuePosition}
              errorMessage={judgeErrorMessage}
              isInterviewer={isInterviewer}
              onRetrySubmit={hasProblem && onSubmit ? onSubmit : undefined}
            />
          </Suspense>
        ) : activeTab === "input" ? (
          <div className="flex flex-col h-full gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-text-secondary">
              <label htmlFor="terminal-stdin-input">Custom Standard Input (stdin)</label>
              <span>
                {stdinBytes} / {RUN_STDIN_MAX_BYTES} bytes
              </span>
            </div>
            <textarea
              id="terminal-stdin-input"
              data-testid="terminal-stdin-textarea"
              value={stdinValue}
              onChange={(e) => handleStdinUpdate(e.target.value)}
              disabled={isViewer || isRoomEnded || readOnly}
              placeholder="Enter custom stdin lines passed to your program..."
              className="flex-1 min-h-[70px] w-full resize-none rounded-lg border border-border-input bg-surface p-2 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
          </div>
        ) : (
          <div className="space-y-2">
            {verdictMeta && runState.status === "finished" && (
              <div
                data-testid="terminal-verdict-explanation"
                className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs space-y-0.5"
              >
                <p className="text-text-primary font-sans font-medium">
                  {verdictMeta.explanation}
                </p>
                <p className="text-text-secondary font-sans text-[11px]">
                  Hint: {verdictMeta.hint}
                </p>
              </div>
            )}

            {activeStreamText.length === 0 ? (
              <p className="text-text-subtle">
                {runState.status === "idle"
                  ? "Press Run or Ctrl/Cmd + Enter to execute your code in the sandbox."
                  : runState.status === "queued"
                    ? `Waiting in queue (position #${runState.queuePosition ?? 1})...`
                    : runState.status === "running"
                      ? "Executing code inside isolated sandbox..."
                      : activeTab === "errors"
                        ? "No errors or stderr output."
                        : "No stdout output produced."}
              </p>
            ) : (
              <>
                <pre
                  data-testid={
                    activeTab === "errors" ? "terminal-stderr-pre" : "terminal-stdout-pre"
                  }
                  className={cn(
                    "whitespace-pre-wrap break-words font-mono text-xs leading-relaxed",
                    activeTab === "errors" ? "text-destructive-text" : "text-text-primary"
                  )}
                >
                  {renderedStreamText}
                </pre>

                {exceedsRenderCap && (
                  <div className="pt-1 flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="terminal-show-more-button"
                      onClick={() => setShowFullOutput((prev) => !prev)}
                      className="h-7 px-2.5 text-xs focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {showFullOutput
                        ? "Show less"
                        : `Show more (${Math.ceil((activeStreamText.length - INITIAL_RENDER_CAP_CHARS) / 1024)} KB hidden)`}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
