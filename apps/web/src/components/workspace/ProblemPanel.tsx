import { useState, useRef, useEffect } from "react";
import {
  Check,
  Copy,
  FileText,
  History,
  Lock,
  PanelLeftClose,
  RefreshCw,
  ArrowRightToLine,
} from "lucide-react";
import { formatSampleInputForDisplay } from "@pairprep/shared/judge";
import type { ProblemDetailDto } from "@pairprep/shared/problems";
import type { SubmissionAnyDto } from "../../lib/apiClient.js";
import { SafeMarkdown } from "../../lib/safeMarkdown.js";
import { Button } from "../ui/Button.js";
import { Skeleton } from "../ui/Skeleton.js";
import { cn } from "../../lib/utils.js";

const DIFFICULTY_CLASS: Record<ProblemDetailDto["difficulty"], string> = {
  easy: "border-success/35 bg-success/12 text-success",
  medium: "border-warning/35 bg-warning/12 text-warning",
  hard: "border-destructive/35 bg-destructive/12 text-destructive-text",
};

export interface ProblemPanelProps {
  problem: ProblemDetailDto | null;
  hasProblemId: boolean;
  isLoading: boolean;
  error: string | null;
  canChangeProblem: boolean;
  submissions: SubmissionAnyDto[];
  isLoadingSubmissions: boolean;
  onUseSampleStdin: (input: string) => void;
  onLoadSampleTestcase?: (caseIndex: number) => void;
  onChangeProblem: () => void;
  onSelectSubmission: (submission: SubmissionAnyDto) => void;
  onRefreshSubmissions: () => void;
  onCollapse?: () => void;
  className?: string;
}

/**
 * Lazy-loaded in-room Problem Statement & Submissions side panel (INT-4).
 * Consumes GET /api/v1/rooms/:slug/problem (safe for guest candidates & private PB-4 problems).
 */
export function ProblemPanel({
  problem,
  hasProblemId,
  isLoading,
  error,
  canChangeProblem,
  submissions,
  isLoadingSubmissions,
  onUseSampleStdin,
  onLoadSampleTestcase,
  onChangeProblem,
  onSelectSubmission,
  onRefreshSubmissions,
  onCollapse,
  className = "",
}: ProblemPanelProps) {
  const [tab, setTab] = useState<"description" | "submissions">("description");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <aside
      data-testid="problem-panel"
      aria-label="Problem statement"
      className={cn(
        "h-full min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl overflow-hidden",
        className
      )}
    >
      {/* Header with Description / Submissions tabs */}
      <div className="border-b border-border-subtle bg-surface-subtle px-2 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Problem panel tabs"
          className="flex flex-1 items-center gap-1 min-w-0 overflow-x-auto no-scrollbar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "description"}
            data-testid="problem-tab-description"
            onClick={() => setTab("description")}
            className={cn(
              "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === "description"
                ? "bg-surface text-primary border border-border-subtle shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Description</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "submissions"}
            data-testid="problem-tab-submissions"
            onClick={() => {
              setTab("submissions");
              onRefreshSubmissions();
            }}
            className={cn(
              "inline-flex min-h-[28px] whitespace-nowrap shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === "submissions"
                ? "bg-surface text-primary border border-border-subtle shadow-xs"
                : "text-text-secondary hover:text-text-primary"
            )}
          >
            <History className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Submissions</span>
            {submissions.length > 0 && (
              <span className="rounded-full bg-surface-hover px-1 text-[10px] font-mono tabular-nums text-text-secondary">
                {submissions.length}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 border-l border-border-subtle/70 pl-1">
          {canChangeProblem && (
            <button
              type="button"
              onClick={onChangeProblem}
              data-testid="problem-change-button"
              className="min-h-[26px] whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-medium text-text-secondary hover:text-primary hover:bg-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {hasProblemId ? "Change" : "Attach"}
            </button>
          )}
          {onCollapse && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onCollapse}
              aria-label="Collapse problem panel"
              title="Collapse problem panel"
              data-testid="problem-collapse-button"
              className="h-7 w-7 text-text-subtle hover:text-text-primary"
            >
              <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4">
        {tab === "submissions" ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-text-secondary">
                Room submissions
              </h2>
              <button
                type="button"
                onClick={onRefreshSubmissions}
                aria-label="Refresh submissions"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {isLoadingSubmissions && submissions.length === 0 ? (
              <div className="space-y-2">
                <Skeleton className="h-11 w-full rounded-lg" />
                <Skeleton className="h-11 w-full rounded-lg" />
              </div>
            ) : submissions.length === 0 ? (
              <p className="text-xs text-text-subtle py-4 text-center">
                No submissions in this session yet.
              </p>
            ) : (
              <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-canvas overflow-hidden">
                {submissions.map((sub) => {
                  const verdict = sub.verdictSummary ?? sub.status;
                  const isAc = verdict === "Accepted";
                  return (
                    <li key={sub.submissionId}>
                      <button
                        type="button"
                        onClick={() => onSelectSubmission(sub)}
                        className="w-full px-3 py-2.5 text-left hover:bg-surface-hover transition-colors cursor-pointer flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <div className="min-w-0">
                          <div
                            className={cn(
                              "text-xs font-semibold truncate",
                              isAc ? "text-success" : "text-text-primary"
                            )}
                          >
                            {verdict}
                          </div>
                          <div className="text-[11px] text-text-subtle font-mono tabular-nums mt-0.5">
                            {sub.passedTests}/{sub.totalTests} · {sub.language} ·{" "}
                            {sub.submittedBy.displayName}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-text-subtle tabular-nums shrink-0">
                          {typeof sub.totalDurationMs === "number"
                            ? `${sub.totalDurationMs} ms`
                            : "—"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : !hasProblemId ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-3">
            <div className="h-10 w-10 rounded-xl border border-border-subtle bg-surface-subtle flex items-center justify-center text-text-subtle">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-text-primary">
                No problem attached
              </p>
              <p className="text-[11px] text-text-subtle max-w-[26ch] leading-relaxed">
                {canChangeProblem
                  ? "Attach a curated bank problem or custom PB-4 prompt to unlock sample cases and Submit judging."
                  : "You are coding in a freeform workspace. The host can attach a problem before starting."}
              </p>
            </div>
            {canChangeProblem && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onChangeProblem}
                data-testid="attach-problem-empty-cta"
              >
                Attach Problem
              </Button>
            )}
          </div>
        ) : isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-24 w-full rounded-lg" />
          </div>
        ) : error || !problem ? (
          <div role="alert" className="py-6 text-center space-y-2">
            <p className="text-xs font-medium text-destructive-text">
              {error ?? "This problem is no longer available."}
            </p>
            {canChangeProblem && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onChangeProblem}
              >
                Choose Another Problem
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Title + meta */}
            <div className="space-y-2">
              <h2
                data-testid="problem-panel-title"
                className="text-base font-semibold tracking-tight text-text-primary text-balance"
              >
                {problem.title}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                    DIFFICULTY_CLASS[problem.difficulty]
                  )}
                >
                  {problem.difficulty}
                </span>
                {problem.visibility === "private" && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-text-secondary">
                    <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                    Custom
                  </span>
                )}
                {problem.topics.map((topic) => (
                  <span
                    key={topic}
                    className="rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] text-text-secondary"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            </div>

            {/* Statement Markdown (XSS-safe JSX) */}
            <SafeMarkdown content={problem.statementMd} />

            {/* Constraints */}
            {problem.constraintsMd.trim().length > 0 && (
              <div className="space-y-2 pt-3 border-t border-border-subtle">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
                  Constraints
                </h3>
                <SafeMarkdown content={problem.constraintsMd} className="text-xs" />
              </div>
            )}

            {/* Visible Sample Cases */}
            {problem.samples.length > 0 && (
              <div className="space-y-2.5 pt-3 border-t border-border-subtle">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
                  Examples
                </h3>
                {problem.samples.map((sample, idx) => {
                  const inKey = `in-${idx}`;
                  const expKey = `exp-${idx}`;
                  return (
                    <div
                      key={idx}
                      data-testid={`problem-sample-${idx}`}
                      className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-text-primary">
                          Example {idx + 1}
                        </span>
                        {problem.executionMode === "function" && onLoadSampleTestcase ? (
                          <button
                            type="button"
                            onClick={() => onLoadSampleTestcase(idx)}
                            data-testid={`load-sample-testcase-${idx}`}
                            className="inline-flex min-h-[26px] whitespace-nowrap shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-text-secondary hover:text-primary hover:border-primary/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
                            Load in Testcase
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onUseSampleStdin(sample.input)}
                            data-testid={`use-sample-stdin-${idx}`}
                            className="inline-flex min-h-[26px] whitespace-nowrap shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-text-secondary hover:text-primary hover:border-primary/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
                            Use as stdin
                          </button>
                        )}
                      </div>

                      <div className="space-y-2 text-[11px] font-mono">
                        <div>
                          <div className="flex items-center justify-between font-sans text-[10px] uppercase text-text-subtle mb-0.5">
                            <span>Input</span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(inKey, sample.input)}
                              aria-label={`Copy sample ${idx + 1} input`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {copiedKey === inKey ? (
                                <Check className="h-3 w-3 text-success" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                          {problem.executionMode === "function" &&
                          problem.paramMeta &&
                          problem.paramMeta.length > 0 ? (
                            <div className="rounded border border-border-subtle bg-surface p-2 text-text-primary space-y-0.5">
                              {formatSampleInputForDisplay(
                                sample.input,
                                problem.paramMeta
                              ).map((param) => (
                                <div key={param.name} className="break-words">
                                  <span className="text-text-subtle">
                                    {param.name} ={" "}
                                  </span>
                                  <span>{param.value}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <pre className="whitespace-pre-wrap break-words rounded border border-border-subtle bg-surface p-2 text-text-primary">
                              {sample.input || "(empty)"}
                            </pre>
                          )}
                        </div>

                        <div>
                          <div className="flex items-center justify-between font-sans text-[10px] uppercase text-text-subtle mb-0.5">
                            <span>Output</span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(expKey, sample.expected)}
                              aria-label={`Copy sample ${idx + 1} output`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {copiedKey === expKey ? (
                                <Check className="h-3 w-3 text-success" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                          <pre className="whitespace-pre-wrap break-words rounded border border-border-subtle bg-surface p-2 text-text-primary">
                            {sample.expected || "(empty)"}
                          </pre>
                        </div>
                      </div>

                      {sample.explanation && (
                        <p className="text-[11px] text-text-secondary leading-relaxed">
                          {sample.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {problem.hiddenTestCount > 0 && (
              <p
                data-testid="problem-hidden-note"
                className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-2 text-[11px] text-text-secondary"
              >
                <Lock
                  className="h-3.5 w-3.5 shrink-0 text-text-subtle"
                  aria-hidden="true"
                />
                Includes {problem.hiddenTestCount} hidden test case
                {problem.hiddenTestCount === 1 ? "" : "s"} graded on Submit.
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
