import { useState, useCallback, useRef, useEffect } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  Lock,
  Loader2,
  Send,
  AlertOctagon,
  CheckCircle2,
  XCircle,
  Cpu,
  FileWarning,
  ServerCrash,
} from "lucide-react";
import type {
  InterviewerTestResultDto,
  JudgeTestVerdict,
} from "@pairprep/shared/submissions";
import type { SubmissionAnyDto } from "../../lib/apiClient.js";
import { cn } from "../../lib/utils.js";

export interface JudgeResultsViewProps {
  submission: SubmissionAnyDto | null;
  status: "idle" | "queued" | "running" | "finished" | "failed";
  queuePosition?: number | null;
  errorMessage?: string | null;
  isInterviewer: boolean;
  onRetrySubmit?: () => void;
}

const VERDICT_BADGE: Record<JudgeTestVerdict, string> = {
  Accepted: "border-success/40 bg-success/15 text-success",
  "Wrong Answer": "border-destructive/40 bg-destructive/15 text-destructive-text",
  "Compile Error": "border-destructive/40 bg-destructive/15 text-destructive-text",
  "Runtime Error": "border-destructive/40 bg-destructive/15 text-destructive-text",
  "Time Limit": "border-warning/40 bg-warning/15 text-warning",
  "Memory Limit": "border-destructive/40 bg-destructive/15 text-destructive-text",
  "Output Limit": "border-warning/40 bg-warning/15 text-warning",
  "Internal Error": "border-border-input bg-surface-hover text-text-secondary",
};

function VerdictIcon({ verdict }: { verdict: JudgeTestVerdict }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (verdict) {
    case "Accepted":
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case "Compile Error":
    case "Wrong Answer":
      return <XCircle className={cls} aria-hidden="true" />;
    case "Runtime Error":
      return <AlertOctagon className={cls} aria-hidden="true" />;
    case "Time Limit":
      return <Clock className={cls} aria-hidden="true" />;
    case "Memory Limit":
      return <Cpu className={cls} aria-hidden="true" />;
    case "Output Limit":
      return <FileWarning className={cls} aria-hidden="true" />;
    case "Internal Error":
      return <ServerCrash className={cls} aria-hidden="true" />;
  }
}

function hasDetailFields(
  entry: SubmissionAnyDto["perTest"][number]
): entry is InterviewerTestResultDto {
  return (
    "input" in entry || "expected" in entry || "actual" in entry || "stderr" in entry
  );
}

/**
 * Lazy-loaded judge results view with strict INT-5 UI separation:
 * - Candidate & Practice views show locked hidden-test rows (Lock icon, verdict, timeMs — ZERO I/O).
 * - Interviewer views may expand hidden-test rows labeled "Hidden from candidate" to inspect I/O.
 */
export function JudgeResultsView({
  submission,
  status,
  queuePosition,
  errorMessage,
  isInterviewer,
  onRetrySubmit,
}: JudgeResultsViewProps) {
  const [expandedIndexes, setExpandedIndexes] = useState<Set<number>>(() => new Set());
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setExpandedIndexes(new Set());
  }, [submission?.submissionId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const toggleIndex = useCallback((idx: number) => {
    setExpandedIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  }, []);

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedField(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // Clipboard blocked
    }
  }, []);

  if (status === "queued" || status === "running") {
    return (
      <div
        data-testid="judge-results-pending"
        className="flex flex-col items-center justify-center py-6 px-4 text-center space-y-2"
      >
        <Loader2
          className="h-5 w-5 text-primary animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="text-xs font-medium text-text-primary font-sans">
          {status === "queued"
            ? `Queued for judging${queuePosition ? ` (#${queuePosition})` : ""}...`
            : "Judging against all test cases..."}
        </p>
        <p className="text-[11px] text-text-subtle font-sans">
          Each test runs inside a fresh disposable sandbox container.
        </p>
      </div>
    );
  }

  if (status === "failed" && errorMessage) {
    return (
      <div
        role="alert"
        data-testid="judge-results-error"
        className="rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive-text font-sans space-y-2"
      >
        <p>{errorMessage}</p>
        {onRetrySubmit && (
          <button
            type="button"
            onClick={onRetrySubmit}
            className="underline underline-offset-2 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            Try submitting again
          </button>
        )}
      </div>
    );
  }

  if (!submission) {
    return (
      <div
        data-testid="judge-results-empty"
        className="flex flex-col items-center justify-center py-6 px-4 text-center space-y-1.5 font-sans"
      >
        <Send className="h-4 w-4 text-text-subtle" aria-hidden="true" />
        <p className="text-xs font-medium text-text-secondary">No submissions yet</p>
        <p className="text-[11px] text-text-subtle">
          Click Submit to evaluate your solution against visible and hidden tests.
        </p>
      </div>
    );
  }

  const summary = submission.verdictSummary ?? "Internal Error";
  const allPassed =
    summary === "Accepted" && submission.passedTests === submission.totalTests;

  return (
    <div data-testid="judge-results-view" className="space-y-3 font-sans">
      {/* Verdict summary bar */}
      <div
        className={cn(
          "rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2",
          allPassed
            ? "border-success/35 bg-success/10"
            : summary === "Internal Error"
              ? "border-border-input bg-surface"
              : "border-destructive/30 bg-surface"
        )}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            data-testid="judge-verdict-summary"
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-mono font-semibold",
              VERDICT_BADGE[summary]
            )}
          >
            <VerdictIcon verdict={summary} />
            {summary}
          </span>
          <span
            data-testid="judge-passed-count"
            className="text-xs font-semibold text-text-primary tabular-nums"
          >
            {submission.passedTests} / {submission.totalTests} passed
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-text-subtle font-mono tabular-nums">
          <span>{submission.language}</span>
          {typeof submission.totalDurationMs === "number" && (
            <span>· {submission.totalDurationMs} ms</span>
          )}
          <span className="hidden sm:inline">
            · by {submission.submittedBy.displayName}
          </span>
        </div>
      </div>

      {/* Compile error stderr */}
      {submission.compileStderr && (
        <div className="rounded-lg border border-destructive/35 bg-surface p-2.5 space-y-1">
          <div className="text-[11px] font-semibold text-destructive-text">
            Compiler Output
          </div>
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-destructive-text">
            {submission.compileStderr}
          </pre>
        </div>
      )}

      {/* Per-test ledger */}
      {submission.perTest.length > 0 && (
        <div
          data-testid="judge-per-test-list"
          className="rounded-lg border border-border-subtle bg-surface overflow-hidden divide-y divide-border-subtle"
        >
          {submission.perTest.map((test) => {
            const canExpand = (!test.isHidden || isInterviewer) && hasDetailFields(test);
            const isExpanded = expandedIndexes.has(test.index);
            const label = test.isHidden
              ? `Hidden test #${test.index + 1}`
              : `Sample #${test.index + 1}`;
            const detail = hasDetailFields(test) ? test : null;

            return (
              <div
                key={test.index}
                data-testid={`judge-test-row-${test.index}`}
                className="text-xs"
              >
                {canExpand ? (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleIndex(test.index)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-surface-hover transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isExpanded ? (
                        <ChevronDown
                          className="h-3.5 w-3.5 text-text-subtle shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          className="h-3.5 w-3.5 text-text-subtle shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {test.isHidden && (
                        <Lock
                          className="h-3 w-3 text-warning shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-medium text-text-primary truncate tabular-nums">
                        {label}
                      </span>
                      {test.isHidden && isInterviewer && (
                        <span
                          data-testid={`hidden-from-candidate-badge-${test.index}`}
                          className="inline-flex items-center gap-1 rounded border border-warning/35 bg-warning/12 px-1.5 py-0.5 text-[10px] font-medium text-warning shrink-0"
                        >
                          <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                          Hidden from candidate
                        </span>
                      )}
                    </span>

                    <span className="flex items-center gap-2 shrink-0">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono font-semibold",
                          VERDICT_BADGE[test.verdict]
                        )}
                      >
                        {test.verdict}
                      </span>
                      <span className="text-[11px] font-mono text-text-subtle tabular-nums min-w-[46px] text-right">
                        {Math.round(test.timeMs)} ms
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0 text-text-secondary">
                      <Lock
                        className="h-3.5 w-3.5 text-text-subtle shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate tabular-nums">{label}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono font-semibold",
                          VERDICT_BADGE[test.verdict]
                        )}
                      >
                        {test.verdict}
                      </span>
                      <span className="text-[11px] font-mono text-text-subtle tabular-nums min-w-[46px] text-right">
                        {Math.round(test.timeMs)} ms
                      </span>
                    </span>
                  </div>
                )}

                {canExpand && isExpanded && detail && (
                  <div className="border-t border-border-subtle bg-canvas px-3 py-2.5 grid grid-cols-1 md:grid-cols-3 gap-2 font-mono text-[11px]">
                    {(
                      [
                        { key: "input", label: "Input", val: detail.input ?? "" },
                        {
                          key: "expected",
                          label: "Expected",
                          val: detail.expected ?? "",
                        },
                        { key: "actual", label: "Actual", val: detail.actual ?? "" },
                      ] as const
                    ).map((field) => {
                      const copyKey = `${test.index}-${field.key}`;
                      return (
                        <div key={field.key} className="space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 font-sans text-[10px] uppercase tracking-wide text-text-subtle">
                            <span>{field.label}</span>
                            {field.val.length > 0 && (
                              <button
                                type="button"
                                onClick={() => void copyText(copyKey, field.val)}
                                aria-label={`Copy ${field.label}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {copiedField === copyKey ? (
                                  <Check className="h-3 w-3 text-success" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>
                          <pre className="whitespace-pre-wrap break-words rounded border border-border-subtle bg-surface p-2 text-text-primary max-h-36 overflow-y-auto overscroll-contain">
                            {field.val || "(empty)"}
                          </pre>
                        </div>
                      );
                    })}
                    {detail.stderr && detail.stderr.length > 0 && (
                      <div className="md:col-span-3 space-y-1">
                        <div className="font-sans text-[10px] uppercase tracking-wide text-destructive-text">
                          Stderr
                        </div>
                        <pre className="whitespace-pre-wrap break-words rounded border border-destructive/30 bg-surface p-2 text-destructive-text max-h-28 overflow-y-auto overscroll-contain">
                          {detail.stderr}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
