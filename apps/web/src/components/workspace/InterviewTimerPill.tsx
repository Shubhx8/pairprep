import { useState, useEffect, useRef, type FC } from "react";
import {
  computeRemainingMs,
  formatTimerLabel,
  type InterviewStateDto,
} from "@pairprep/shared/interview";
import { Clock, AlertTriangle, Pause, Play, Plus, ChevronDown } from "lucide-react";

export interface InterviewTimerPillProps {
  interview: InterviewStateDto;
  serverOffsetMs: number;
  isInterviewer: boolean;
  isLive: boolean;
  isBusy: boolean;
  onTimerAction: (action: "pause" | "resume" | "extend", extendSec?: number) => void;
}

export const InterviewTimerPill: FC<InterviewTimerPillProps> = ({
  interview,
  serverOffsetMs,
  isInterviewer,
  isLive,
  isBusy,
  onTimerAction,
}) => {
  const [remainingMs, setRemainingMs] = useState(() =>
    computeRemainingMs(interview, Date.now(), serverOffsetMs)
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [milestoneText, setMilestoneText] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const announcedRef = useRef<Set<number>>(new Set());

  const isEndedState =
    interview.timerState === "expired" || interview.timerState === "stopped";

  useEffect(() => {
    const update = () => {
      const next = isEndedState
        ? 0
        : computeRemainingMs(interview, Date.now(), serverOffsetMs);
      setRemainingMs(next);

      if (isLive && interview.timerState === "running") {
        const sec = Math.ceil(next / 1000);
        if (sec > 300) {
          announcedRef.current.delete(300);
          announcedRef.current.delete(60);
          announcedRef.current.delete(0);
        } else if (sec > 60) {
          announcedRef.current.delete(60);
          announcedRef.current.delete(0);
        }

        if (sec <= 300 && sec > 60 && !announcedRef.current.has(300)) {
          announcedRef.current.add(300);
          setMilestoneText("5 minutes remaining in interview");
        } else if (sec <= 60 && sec > 0 && !announcedRef.current.has(60)) {
          announcedRef.current.add(60);
          setMilestoneText("1 minute remaining in interview");
        } else if (sec === 0 && !announcedRef.current.has(0)) {
          announcedRef.current.add(0);
          setMilestoneText("Interview time has expired");
        }
      } else if (interview.timerState === "idle") {
        announcedRef.current.clear();
        setMilestoneText("");
      }
    };

    update();
    if (!isLive || interview.timerState !== "running") return;
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [interview, serverOffsetMs, isLive, isEndedState]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const label = formatTimerLabel(isEndedState ? 0 : remainingMs);
  const isRunning = interview.timerState === "running";
  const isPaused = interview.timerState === "paused";
  const isWarning = isRunning && remainingMs > 60_000 && remainingMs <= 300_000;
  const isCritical = isRunning && remainingMs <= 60_000;

  const toneClass = isCritical
    ? "border-destructive/50 bg-destructive/12 text-destructive-text"
    : isWarning
      ? "border-warning/50 bg-warning/12 text-warning"
      : isPaused
        ? "border-primary/40 bg-primary/10 text-primary"
        : isEndedState
          ? "border-border-subtle bg-surface-subtle text-text-subtle"
          : "border-border-subtle bg-surface-subtle text-text-primary";

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Rapid ticks use aria-live="off" to avoid flooding screen readers (Amendment 6) */}
      <button
        type="button"
        disabled={!isInterviewer || !isLive}
        onClick={() => setMenuOpen((prev) => !prev)}
        data-testid="interview-timer-pill"
        aria-expanded={isInterviewer && isLive ? menuOpen : undefined}
        aria-haspopup={isInterviewer && isLive ? "menu" : undefined}
        title={
          isInterviewer && isLive
            ? "Manage countdown (Pause, Resume, Extend)"
            : `Interview timer: ${label}`
        }
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-mono font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${toneClass} ${
          isInterviewer && isLive
            ? "cursor-pointer hover:border-primary/50 enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            : "cursor-default"
        }`}
      >
        <span className="sr-only">Interview timer </span>
        {isCritical ? (
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 motion-safe:animate-pulse"
            aria-hidden="true"
          />
        ) : isPaused ? (
          <Pause className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : isRunning ? (
          <span
            className={`h-1.5 w-1.5 rounded-full shrink-0 motion-safe:animate-pulse ${
              isWarning ? "bg-warning" : "bg-success"
            }`}
            aria-hidden="true"
          />
        ) : (
          <Clock
            className="h-3.5 w-3.5 shrink-0 text-text-secondary"
            aria-hidden="true"
          />
        )}
        <span aria-live="off" data-testid="interview-timer-text">
          {label}
        </span>
        {isPaused && (
          <span className="hidden sm:inline text-[10px] font-sans font-semibold uppercase tracking-wide">
            Paused
          </span>
        )}
        {isEndedState && <span className="sr-only"> ended</span>}
        {isInterviewer && isLive && (
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-text-subtle transition-transform duration-150 ${
              menuOpen ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        )}
      </button>

      {/* Milestone-only polite screen reader announcements */}
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {milestoneText}
      </span>

      {isInterviewer && isLive && menuOpen && (
        <div
          role="menu"
          data-testid="interview-timer-menu"
          className="absolute right-0 mt-1.5 z-40 w-48 rounded-xl border border-border-subtle bg-surface p-1.5 overscroll-contain shadow-[0_0_0_1px_var(--border-subtle),0_12px_28px_-6px_rgba(0,0,0,0.32)] origin-top-right space-y-0.5"
        >
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-subtle">
            Timer controls
          </div>
          {isPaused ? (
            <button
              type="button"
              role="menuitem"
              disabled={isBusy}
              data-testid="timer-resume-button"
              onClick={() => {
                setMenuOpen(false);
                onTimerAction("resume");
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Play className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>Resume timer</span>
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              disabled={isBusy || !isRunning}
              data-testid="timer-pause-button"
              onClick={() => {
                setMenuOpen(false);
                onTimerAction("pause");
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Pause className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>Pause timer</span>
            </button>
          )}

          <div className="my-1 h-px bg-border-subtle" role="separator" />

          <button
            type="button"
            role="menuitem"
            disabled={isBusy}
            data-testid="timer-extend-5m-button"
            onClick={() => {
              setMenuOpen(false);
              onTimerAction("extend", 300);
            }}
            className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="inline-flex items-center gap-2">
              <Plus
                className="h-3.5 w-3.5 text-text-secondary shrink-0"
                aria-hidden="true"
              />
              <span>Extend time</span>
            </span>
            <span className="font-mono text-[11px] text-text-secondary tabular-nums">
              +5m
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={isBusy}
            data-testid="timer-extend-15m-button"
            onClick={() => {
              setMenuOpen(false);
              onTimerAction("extend", 900);
            }}
            className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="inline-flex items-center gap-2">
              <Plus
                className="h-3.5 w-3.5 text-text-secondary shrink-0"
                aria-hidden="true"
              />
              <span>Extend time</span>
            </span>
            <span className="font-mono text-[11px] text-text-secondary tabular-nums">
              +15m
            </span>
          </button>
        </div>
      )}
    </div>
  );
};

export default InterviewTimerPill;
