import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X, Code2, UserCheck, Lock, Trash2 } from "lucide-react";
import { formatSampleInputForDisplay } from "@pairprep/shared/judge";
import type { ProblemDetailDto } from "@pairprep/shared/problems";
import { problemApi, ApiClientError } from "../../lib/apiClient.js";
import { SafeMarkdown } from "../../lib/safeMarkdown.js";
import { Button } from "../ui/Button.js";
import { Skeleton } from "../ui/Skeleton.js";

const DIFFICULTY_CLASS: Record<ProblemDetailDto["difficulty"], string> = {
  easy: "border-success/35 bg-success/12 text-success",
  medium: "border-warning/35 bg-warning/12 text-warning",
  hard: "border-destructive/35 bg-destructive/12 text-destructive-text",
};

export interface ProblemPreviewDrawerProps {
  problemIdOrSlug: string | null;
  onClose: () => void;
  onPractice: (problem: ProblemDetailDto) => void;
  onInterview: (problem: ProblemDetailDto) => void;
  onDeleted?: (problemId: string) => void;
}

/**
 * Slide-over preview drawer for inspecting a problem statement, constraints,
 * and visible samples before launching a Practice or Interview room.
 */
export function ProblemPreviewDrawer({
  problemIdOrSlug,
  onClose,
  onPractice,
  onInterview,
  onDeleted,
}: ProblemPreviewDrawerProps) {
  const [detail, setDetail] = useState<ProblemDetailDto | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!problemIdOrSlug) {
      setDetail(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    problemApi
      .get(problemIdOrSlug)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiClientError ? err.message : "Failed to load problem details."
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [problemIdOrSlug]);

  const handleDelete = async () => {
    if (!detail || detail.visibility !== "private" || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      await problemApi.remove(detail.id);
      onDeleted?.(detail.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to delete custom problem."
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <DialogPrimitive.Root
      open={Boolean(problemIdOrSlug)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-xs" />
        <DialogPrimitive.Content
          data-testid="problem-preview-drawer"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-xl bg-surface border-l border-border-subtle shadow-2xl flex flex-col focus-visible:outline-none"
        >
          <div className="border-b border-border-subtle px-5 py-4 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0 space-y-1.5">
              <DialogPrimitive.Title className="text-base font-semibold text-text-primary tracking-tight">
                {detail?.title ?? "Problem preview"}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                Preview problem statement, constraints, and sample test cases.
              </DialogPrimitive.Description>
              {detail && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${DIFFICULTY_CLASS[detail.difficulty]}`}
                  >
                    {detail.difficulty}
                  </span>
                  {detail.visibility === "private" && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-text-secondary">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Custom
                    </span>
                  )}
                  {detail.topics.map((topic) => (
                    <span
                      key={topic}
                      className="rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] text-text-secondary"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-5">
            {isLoading && (
              <div className="space-y-3">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-24 w-full rounded-lg" />
              </div>
            )}

            {!isLoading && error && (
              <p role="alert" className="text-sm text-destructive-text">
                {error}
              </p>
            )}

            {!isLoading && detail && (
              <>
                <SafeMarkdown content={detail.statementMd} />

                {detail.constraintsMd.trim().length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-border-subtle">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                      Constraints
                    </h3>
                    <SafeMarkdown content={detail.constraintsMd} className="text-xs" />
                  </div>
                )}

                {detail.samples.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-border-subtle">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                      Sample Cases
                    </h3>
                    {detail.samples.map((sample, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2 text-xs font-mono"
                      >
                        <div className="font-sans text-[11px] font-medium text-text-secondary">
                          Example {idx + 1}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <div className="font-sans text-[10px] uppercase text-text-subtle mb-0.5">
                              Input
                            </div>
                            {detail.executionMode === "function" &&
                            detail.paramMeta &&
                            detail.paramMeta.length > 0 ? (
                              <div className="rounded border border-border-subtle bg-surface p-2 text-text-primary space-y-0.5">
                                {formatSampleInputForDisplay(
                                  sample.input,
                                  detail.paramMeta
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
                            <div className="font-sans text-[10px] uppercase text-text-subtle mb-0.5">
                              Expected
                            </div>
                            <pre className="whitespace-pre-wrap break-words rounded border border-border-subtle bg-surface p-2 text-text-primary">
                              {sample.expected || "(empty)"}
                            </pre>
                          </div>
                        </div>
                        {sample.explanation && (
                          <p className="font-sans text-[11px] text-text-secondary">
                            {sample.explanation}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {detail.hiddenTestCount > 0 && (
                  <p className="flex items-center gap-1.5 text-xs text-text-subtle">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Includes {detail.hiddenTestCount} hidden test case
                    {detail.hiddenTestCount === 1 ? "" : "s"} graded on Submit.
                  </p>
                )}
              </>
            )}
          </div>

          {detail && (
            <div className="border-t border-border-subtle bg-surface px-5 py-3 flex items-center justify-between gap-2 shrink-0">
              {detail.visibility === "private" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  isLoading={isDeleting}
                  onClick={() => void handleDelete()}
                  className="text-destructive-text hover:bg-destructive/10 gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </Button>
              ) : (
                <span className="text-[11px] text-text-subtle tabular-nums">
                  {detail.testCount} tests total
                </span>
              )}

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onInterview(detail)}
                  className="gap-1.5 text-xs"
                >
                  <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Interview
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => onPractice(detail)}
                  className="gap-1.5 text-xs"
                >
                  <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Practice
                </Button>
              </div>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
