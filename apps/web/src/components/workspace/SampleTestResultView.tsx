import { useState, useEffect, useCallback, useRef } from "react";
import {
  Check,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  Clock,
  Cpu,
  FileWarning,
  ServerCrash,
  Loader2,
  Copy,
  Play,
  AlertTriangle,
} from "lucide-react";
import {
  formatSampleInputForDisplay,
  type ProblemParamMeta,
  type SampleRunRecordDto,
  type SampleRunVerdict,
} from "@pairprep/shared/judge";
import { cn } from "../../lib/utils.js";

export interface SampleTestResultViewProps {
  result: SampleRunRecordDto | null;
  status: "idle" | "queued" | "running" | "finished" | "failed";
  queuePosition?: number | null;
  errorMessage?: string | null;
  paramMeta: readonly ProblemParamMeta[];
  onRetryRun?: () => void;
}

const VERDICT_CLASS: Record<SampleRunVerdict, string> = {
  Accepted: "text-success",
  Executed: "text-primary",
  "Wrong Answer": "text-destructive-text",
  "Compile Error": "text-destructive-text",
  "Runtime Error": "text-destructive-text",
  "Time Limit": "text-warning",
  "Memory Limit": "text-destructive-text",
  "Output Limit": "text-warning",
  "Internal Error": "text-text-secondary",
};

function VerdictIcon({ verdict }: { verdict: SampleRunVerdict }) {
  const cls = "h-4 w-4 shrink-0";
  switch (verdict) {
    case "Accepted":
    case "Executed":
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case "Wrong Answer":
    case "Compile Error":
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

/**
 * Lazy-loaded LeetCode-style Test Result viewer for sample runs (T22a Rev 2).
 * Zero Zod imports — uses pure formatting helpers from `@pairprep/shared/judge`.
 */
export function SampleTestResultView({
  result,
  status,
  queuePosition,
  errorMessage,
  paramMeta,
  onRetryRun,
}: SampleTestResultViewProps) {
  const [selectedCaseIndex, setSelectedCaseIndex] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!result || result.cases.length === 0) {
      setSelectedCaseIndex(0);
      return;
    }
    const firstFail = result.cases.find(
      (c) => c.verdict !== "Accepted" && c.verdict !== "Executed"
    );
    setSelectedCaseIndex(firstFail ? firstFail.caseIndex : result.cases[0]!.caseIndex);
  }, [result?.sampleRunId]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copyValue = useCallback(async (key: string, val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedKey(key);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Clipboard blocked
    }
  }, []);

  if (status === "queued" || status === "running") {
    return (
      <div
        data-testid="sample-result-pending"
        className="flex flex-col items-center justify-center py-6 px-4 text-center space-y-2 font-sans"
      >
        <Loader2
          className="h-5 w-5 text-primary animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="text-xs font-medium text-text-primary">
          {status === "queued"
            ? `Queued for sample run${queuePosition ? ` (#${queuePosition})` : ""}...`
            : "Running visible sample cases..."}
        </p>
      </div>
    );
  }

  if (status === "failed" && errorMessage) {
    return (
      <div
        role="alert"
        data-testid="sample-result-error"
        className="rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive-text font-sans space-y-2"
      >
        <p>{errorMessage}</p>
        {onRetryRun && (
          <button
            type="button"
            onClick={onRetryRun}
            className="underline underline-offset-2 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            Try running again
          </button>
        )}
      </div>
    );
  }

  if (!result) {
    return (
      <div
        data-testid="sample-result-empty"
        className="flex flex-col items-center justify-center py-6 px-4 text-center space-y-1.5 font-sans"
      >
        <Play className="h-4 w-4 text-text-subtle" aria-hidden="true" />
        <p className="text-xs font-medium text-text-secondary">No test results yet</p>
        <p className="text-[11px] text-text-subtle">
          Click Run to evaluate your solution against the visible sample cases.
        </p>
      </div>
    );
  }

  const summary = result.verdictSummary ?? "Internal Error";
  const activeCase =
    result.cases.find((c) => c.caseIndex === selectedCaseIndex) ??
    result.cases[0] ??
    null;
  const formattedParams = activeCase
    ? formatSampleInputForDisplay(activeCase.input, paramMeta)
    : [];

  return (
    <div data-testid="sample-result-view" className="space-y-3 font-sans">
      {/* Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            data-testid="sample-result-verdict"
            className={cn(
              "inline-flex items-center gap-1.5 text-sm font-semibold",
              VERDICT_CLASS[summary]
            )}
          >
            <VerdictIcon verdict={summary} />
            <span>{summary}</span>
          </span>
          {result.comparableCases > 0 && (
            <span className="text-xs text-text-secondary tabular-nums">
              {result.passedCases}/{result.comparableCases} passed
            </span>
          )}
        </div>

        <span
          data-testid="sample-result-runtime"
          className="text-xs font-mono text-text-subtle tabular-nums"
        >
          Runtime: {Math.round(result.totalDurationMs ?? 0)} ms
        </span>
      </div>

      {/* Compile Error block */}
      {result.compileStderr && (
        <div
          data-testid="sample-result-compile-stderr"
          className="rounded-lg border border-destructive/35 bg-surface p-2.5 space-y-1"
        >
          <div className="text-[11px] font-semibold text-destructive-text">
            Compiler Output
          </div>
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-destructive-text">
            {result.compileStderr}
          </pre>
        </div>
      )}

      {/* Case Pills */}
      {result.cases.length > 0 && (
        <div
          role="tablist"
          aria-label="Test result cases"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
        >
          {result.cases.map((c, pos) => {
            const isSelected = activeCase?.caseIndex === c.caseIndex;
            const isPass = c.verdict === "Accepted";
            const isExec = c.verdict === "Executed";
            return (
              <button
                key={c.caseIndex}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`result-case-pill-${c.caseIndex}`}
                onClick={() => setSelectedCaseIndex(c.caseIndex)}
                className={cn(
                  "inline-flex min-h-[28px] whitespace-nowrap items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium shrink-0 transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "border-primary/45 bg-surface text-text-primary shadow-xs"
                    : "border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    isPass ? "bg-success" : isExec ? "bg-primary" : "bg-destructive"
                  )}
                />
                <span className="tabular-nums">Case {pos + 1}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Case Detail Blocks */}
      {activeCase && (
        <div className="space-y-2.5">
          {/* Input */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-text-subtle">
              <span>Input</span>
              <button
                type="button"
                onClick={() =>
                  void copyValue(`in-${activeCase.caseIndex}`, activeCase.input)
                }
                aria-label="Copy case input"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {copiedKey === `in-${activeCase.caseIndex}` ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-1.5 font-mono text-xs text-text-primary">
              {formattedParams.length > 0 ? (
                formattedParams.map((p) => (
                  <div key={p.name} className="break-words">
                    <span className="text-text-subtle">{p.name} = </span>
                    <span>{p.value}</span>
                  </div>
                ))
              ) : (
                <pre className="whitespace-pre-wrap break-words">{activeCase.input}</pre>
              )}
            </div>
          </div>

          {/* Isolated User Stdout (only shown when non-empty) */}
          {activeCase.userStdout.length > 0 && (
            <div data-testid="sample-result-stdout" className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-text-subtle">
                <span className="inline-flex items-center gap-1.5">
                  <span>Stdout</span>
                  {activeCase.stdoutTruncated && (
                    <span className="inline-flex items-center gap-0.5 rounded border border-warning/35 bg-warning/12 px-1 py-0 text-[10px] text-warning">
                      <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                      Truncated
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void copyValue(`out-${activeCase.caseIndex}`, activeCase.userStdout)
                  }
                  aria-label="Copy stdout"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copiedKey === `out-${activeCase.caseIndex}` ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface p-2.5 font-mono text-xs text-text-secondary max-h-32 overflow-y-auto overscroll-contain">
                {activeCase.userStdout}
              </pre>
            </div>
          )}

          {/* Runtime Stderr */}
          {activeCase.stderr.length > 0 && (
            <div data-testid="sample-result-stderr" className="space-y-1">
              <div className="text-[11px] font-medium text-destructive-text">Stderr</div>
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-destructive/35 bg-surface p-2.5 font-mono text-xs text-destructive-text max-h-36 overflow-y-auto overscroll-contain">
                {activeCase.stderr}
              </pre>
            </div>
          )}

          {/* Output (actual return value) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-text-subtle">
              <span>Output</span>
              {activeCase.actual.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void copyValue(`act-${activeCase.caseIndex}`, activeCase.actual)
                  }
                  aria-label="Copy output"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copiedKey === `act-${activeCase.caseIndex}` ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              )}
            </div>
            <pre
              data-testid="sample-result-output"
              className={cn(
                "whitespace-pre-wrap break-words rounded-lg border p-2.5 font-mono text-xs",
                activeCase.verdict === "Wrong Answer"
                  ? "border-destructive/35 bg-destructive/8 text-destructive-text"
                  : "border-border-subtle bg-surface text-text-primary"
              )}
            >
              {activeCase.actual || "(empty)"}
            </pre>
          </div>

          {/* Expected (hidden for custom cases where expected === null) */}
          {activeCase.expected !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-text-subtle">
                <span>Expected</span>
                <button
                  type="button"
                  onClick={() =>
                    void copyValue(`exp-${activeCase.caseIndex}`, activeCase.expected!)
                  }
                  aria-label="Copy expected output"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copiedKey === `exp-${activeCase.caseIndex}` ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
              <pre
                data-testid="sample-result-expected"
                className="whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface p-2.5 font-mono text-xs text-success"
              >
                {activeCase.expected}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
