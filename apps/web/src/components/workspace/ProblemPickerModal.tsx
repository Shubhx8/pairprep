import { useEffect, useState, useCallback, useRef } from "react";
import { Lock, Search, Plus } from "lucide-react";
import type { ProblemSummaryDto } from "@pairprep/shared/problems";
import { problemApi, ApiClientError } from "../../lib/apiClient.js";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
} from "../ui/Modal.js";
import { Button } from "../ui/Button.js";
import { Skeleton } from "../ui/Skeleton.js";

const DIFFICULTY_CLASS: Record<ProblemSummaryDto["difficulty"], string> = {
  easy: "border-success/35 bg-success/12 text-success",
  medium: "border-warning/35 bg-warning/12 text-warning",
  hard: "border-destructive/35 bg-destructive/12 text-destructive-text",
};

const PAGE_LIMIT = 20;

export interface ProblemPickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentProblemId?: string | null;
  onSelect: (problemId: string | null) => void;
  onCreateCustom?: () => void;
}

/**
 * Lazy-loaded in-room problem picker modal with debounced server search,
 * difficulty filtering, and cursor pagination ("Load more") for 150+ problems.
 */
export function ProblemPickerModal({
  open,
  onOpenChange,
  currentProblemId,
  onSelect,
  onCreateCustom,
}: ProblemPickerModalProps) {
  const [items, setItems] = useState<ProblemSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<"" | "easy" | "medium" | "hard">("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const reqIdRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const reqId = ++reqIdRef.current;
      if (cursor) setIsLoadingMore(true);
      else setIsLoading(true);
      setError(null);
      try {
        const res = await problemApi.list({
          visibility: "all",
          limit: PAGE_LIMIT,
          ...(difficulty ? { difficulty } : {}),
          ...(debouncedSearch ? { q: debouncedSearch } : {}),
          ...(cursor ? { cursor } : {}),
        });
        if (reqId !== reqIdRef.current) return;
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setError(
          err instanceof ApiClientError ? err.message : "Failed to load problems."
        );
      } finally {
        if (reqId === reqIdRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [difficulty, debouncedSearch]
  );

  useEffect(() => {
    if (!open) return;
    void fetchPage();
  }, [open, fetchPage]);

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent
        data-testid="problem-picker-modal"
        className="sm:max-w-xl overscroll-contain"
      >
        <ModalHeader>
          <ModalTitle>Attach a Problem</ModalTitle>
          <ModalDescription>
            Choose a curated bank problem or one of your private custom problems. Starter
            code updates automatically if the editor is untouched.
          </ModalDescription>
        </ModalHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-subtle pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title or topic..."
                aria-label="Search problems"
                data-testid="picker-search-input"
                className="h-9 w-full rounded-lg border border-border-input bg-canvas pl-8 pr-3 text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <div className="flex items-center gap-1">
              {(["", "easy", "medium", "hard"] as const).map((d) => (
                <button
                  key={d || "all"}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`h-8 rounded-lg border px-2.5 text-[11px] font-medium capitalize cursor-pointer transition-colors ${
                    difficulty === d
                      ? "border-primary/40 bg-primary/12 text-primary"
                      : "border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {d || "All"}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-destructive-text">
              {error}
            </p>
          )}

          <div className="max-h-72 overflow-y-auto overscroll-contain rounded-lg border border-border-subtle divide-y divide-border-subtle bg-canvas">
            {isLoading ? (
              <div className="p-3 space-y-2">
                <Skeleton className="h-10 w-full rounded" />
                <Skeleton className="h-10 w-full rounded" />
              </div>
            ) : items.length === 0 ? (
              <p className="p-6 text-center text-xs text-text-subtle">
                No problems match your filter.
              </p>
            ) : (
              <>
                {items.map((p) => {
                  const isSelected = currentProblemId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`picker-select-${p.slug}`}
                      onClick={() => {
                        onSelect(p.id);
                        onOpenChange(false);
                      }}
                      className={`w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                        isSelected ? "bg-primary/8" : ""
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {p.visibility === "private" && (
                            <Lock
                              className="h-3 w-3 text-text-subtle shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-xs font-medium text-text-primary truncate">
                            {p.title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-text-subtle">
                          <span>{p.topics.slice(0, 3).join(" · ")}</span>
                          <span className="tabular-nums">· {p.testCount} tests</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${DIFFICULTY_CLASS[p.difficulty]}`}
                      >
                        {p.difficulty}
                      </span>
                    </button>
                  );
                })}
                {nextCursor && (
                  <div className="p-2 flex justify-center bg-surface">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      isLoading={isLoadingMore}
                      data-testid="picker-load-more"
                      onClick={() => void fetchPage(nextCursor)}
                      className="text-xs"
                    >
                      Load more
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex items-center justify-between pt-2">
            {currentProblemId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onSelect(null);
                  onOpenChange(false);
                }}
              >
                Clear problem
              </Button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              {onCreateCustom && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onCreateCustom();
                  }}
                  className="gap-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Custom Problem
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      </ModalContent>
    </Modal>
  );
}
