import { useMemo } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Lock,
  UserCheck,
} from "lucide-react";
import type { ProblemCatalogItem } from "@pairprep/shared/problems";
import { Button } from "../ui/Button.js";
import { cn } from "../../lib/utils.js";

export type HubSortKey = "order" | "title" | "difficulty" | "status";
export type HubSortDir = "asc" | "desc";

const DIFFICULTY_RANK: Record<ProblemCatalogItem["difficulty"], number> = {
  easy: 0,
  medium: 1,
  hard: 2,
};

const DIFFICULTY_CLASS: Record<ProblemCatalogItem["difficulty"], string> = {
  easy: "text-success border-success/30 bg-success/10",
  medium: "text-warning border-warning/30 bg-warning/10",
  hard: "text-destructive-text border-destructive/30 bg-destructive/10",
};

const CATEGORY_ORDER = [
  "Arrays & Hashing",
  "Two Pointers",
  "Sliding Window",
  "Stack",
  "Binary Search",
  "Linked List",
  "Trees",
  "Heap / Priority Queue",
  "Backtracking",
  "Graphs",
  "1-D DP",
  "2-D DP",
  "Greedy",
  "Intervals",
  "Math & Geometry",
  "Bit Manipulation",
  "Core Practice",
] as const;

export interface CategoryAccordionListProps {
  items: readonly ProblemCatalogItem[];
  solvedSet: ReadonlySet<string>;
  savedSet: ReadonlySet<string>;
  expandedCategories: ReadonlySet<string>;
  viewMode: "accordion" | "table";
  sortKey: HubSortKey;
  sortDir: HubSortDir;
  launchingProblemId: string | null;
  savingIds: ReadonlySet<string>;
  onToggleCategory: (category: string) => void;
  onSortChange: (key: HubSortKey) => void;
  onToggleSave: (problemId: string) => void;
  onPreview: (problemId: string) => void;
  onPractice: (problem: { id: string; title: string }) => void;
  onInterview: (problem: { id: string }) => void;
}

function sortItems(
  rows: readonly ProblemCatalogItem[],
  solvedSet: ReadonlySet<string>,
  sortKey: HubSortKey,
  sortDir: HubSortDir
): ProblemCatalogItem[] {
  const factor = sortDir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortKey === "title") {
      return a.title.localeCompare(b.title) * factor;
    }
    if (sortKey === "difficulty") {
      const diff =
        (DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty]) * factor;
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    }
    if (sortKey === "status") {
      const sa = solvedSet.has(a.id) ? 1 : 0;
      const sb = solvedSet.has(b.id) ? 1 : 0;
      const diff = (sa - sb) * factor;
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    }
    const oa = a.roadmapOrder ?? 999_999;
    const ob = b.roadmapOrder ?? 999_999;
    if (oa !== ob) return (oa - ob) * factor;
    return a.title.localeCompare(b.title) * factor;
  });
}

function SortIcon({ active, dir }: { active: boolean; dir: HubSortDir }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 opacity-50" aria-hidden="true" />;
  return dir === "asc" ? (
    <ArrowUp className="h-3 w-3 text-primary" aria-hidden="true" />
  ) : (
    <ArrowDown className="h-3 w-3 text-primary" aria-hidden="true" />
  );
}

/**
 * NeetCode-style collapsible category accordions and flat sortable table view.
 * Zero horizontal overflow at 360px by collapsing row metadata cleanly on narrow screens.
 */
export function CategoryAccordionList({
  items,
  solvedSet,
  savedSet,
  expandedCategories,
  viewMode,
  sortKey,
  sortDir,
  launchingProblemId,
  savingIds,
  onToggleCategory,
  onSortChange,
  onToggleSave,
  onPreview,
  onPractice,
  onInterview,
}: CategoryAccordionListProps) {
  const grouped = useMemo(() => {
    const map = new Map<string, ProblemCatalogItem[]>();
    for (const item of items) {
      const cat = item.category || "Core Practice";
      const list = map.get(cat);
      if (list) list.push(item);
      else map.set(cat, [item]);
    }
    const orderRank = (cat: string) => {
      const idx = (CATEGORY_ORDER as readonly string[]).indexOf(cat);
      return idx === -1 ? 999 : idx;
    };
    return Array.from(map.entries())
      .sort((a, b) => orderRank(a[0]) - orderRank(b[0]) || a[0].localeCompare(b[0]))
      .map(([category, rows]) => {
        const solvedCount = rows.filter((r) => solvedSet.has(r.id)).length;
        return {
          category,
          solvedCount,
          totalCount: rows.length,
          rows: sortItems(rows, solvedSet, sortKey, sortDir),
        };
      });
  }, [items, solvedSet, sortKey, sortDir]);

  const flatRows = useMemo(
    () => sortItems(items, solvedSet, sortKey, sortDir),
    [items, solvedSet, sortKey, sortDir]
  );

  const renderHeaderRow = () => (
    <div className="hidden sm:grid sm:grid-cols-[44px_40px_minmax(0,1fr)_96px_164px] items-center gap-2 px-3.5 py-1.5 border-b border-border-subtle bg-surface-subtle/70 text-[10px] font-semibold uppercase tracking-wider text-text-subtle">
      <button
        type="button"
        onClick={() => onSortChange("status")}
        className="inline-flex min-h-[24px] items-center gap-1 justify-center uppercase tracking-wider hover:text-text-primary cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Status
      </button>
      <span className="text-center">Save</span>
      <button
        type="button"
        onClick={() => onSortChange("title")}
        className="inline-flex min-h-[24px] items-center gap-1 text-left uppercase tracking-wider hover:text-text-primary cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>Problem</span>
        <SortIcon active={sortKey === "title"} dir={sortDir} />
      </button>
      <button
        type="button"
        onClick={() => onSortChange("difficulty")}
        className="inline-flex min-h-[24px] items-center gap-1 justify-center uppercase tracking-wider hover:text-text-primary cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>Difficulty</span>
        <SortIcon active={sortKey === "difficulty"} dir={sortDir} />
      </button>
      <span className="text-right pr-1">Solve</span>
    </div>
  );

  const renderProblemRow = (problem: ProblemCatalogItem, idx: number) => {
    const isSolved = solvedSet.has(problem.id);
    const isSaved = savedSet.has(problem.id);
    const isSaving = savingIds.has(problem.id);
    const isLaunching = launchingProblemId === problem.id;

    return (
      <li
        key={problem.id}
        data-testid={`problem-row-${problem.slug}`}
        className={cn(
          "px-3 sm:px-3.5 py-2.5 flex flex-col sm:grid sm:grid-cols-[44px_40px_minmax(0,1fr)_96px_164px] sm:items-center gap-2 transition-colors hover:bg-surface-hover",
          idx % 2 === 1 && "bg-surface-subtle/40"
        )}
      >
        {/* Mobile top line combines status, save, title; desktop spreads into grid columns */}
        <div className="flex items-center gap-2 min-w-0 sm:contents">
          <span
            className="inline-flex h-5 w-5 sm:mx-auto shrink-0 items-center justify-center"
            role="img"
            aria-label={isSolved ? "Solved" : "Not solved"}
          >
            {isSolved ? (
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
            ) : (
              <span
                className="h-3.5 w-3.5 rounded-full border border-border-input"
                aria-hidden="true"
              />
            )}
          </span>

          <button
            type="button"
            disabled={isSaving}
            aria-pressed={isSaved}
            aria-label={
              isSaved ? `Remove ${problem.title} from saved` : `Save ${problem.title}`
            }
            data-testid={`save-problem-${problem.slug}`}
            onClick={() => onToggleSave(problem.id)}
            className={cn(
              "inline-flex h-7 w-7 sm:mx-auto shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              isSaved
                ? "text-warning hover:bg-warning/10"
                : "text-text-subtle hover:text-text-primary hover:bg-surface-hover"
            )}
          >
            <Bookmark
              className={cn("h-3.5 w-3.5", isSaved && "fill-current")}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() => onPreview(problem.id)}
            className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {problem.visibility === "private" && (
                <Lock
                  className="h-3 w-3 text-text-subtle shrink-0"
                  aria-label="Private custom problem"
                />
              )}
              <span className="text-sm font-medium text-text-primary truncate">
                {problem.title}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-subtle">
              <span>{problem.topics.slice(0, 3).join(" · ")}</span>
              <span className="hidden md:inline tabular-nums">
                · {problem.testCount} tests
              </span>
            </div>
          </button>
        </div>

        {/* Difficulty + Solve actions */}
        <div className="flex items-center justify-between gap-2 pl-7 sm:pl-0 sm:contents">
          <div className="sm:flex sm:justify-center">
            <span
              className={cn(
                "inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                DIFFICULTY_CLASS[problem.difficulty]
              )}
            >
              {problem.difficulty}
            </span>
          </div>

          <div className="flex items-center justify-end gap-1.5 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={isLaunching}
              disabled={Boolean(launchingProblemId)}
              onClick={() => onPractice({ id: problem.id, title: problem.title })}
              data-testid={`launch-practice-${problem.slug}`}
              className="h-7 px-2 text-[11px] gap-1 enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              <Code2 className="h-3 w-3" aria-hidden="true" />
              Practice
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onInterview({ id: problem.id })}
              data-testid={`launch-interview-${problem.slug}`}
              className="h-7 px-2 text-[11px] gap-1 border border-border-subtle hover:border-primary/40 hover:text-primary enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              <UserCheck className="h-3 w-3" aria-hidden="true" />
              Interview
            </Button>
          </div>
        </div>
      </li>
    );
  };

  if (viewMode === "table") {
    return (
      <div
        data-testid="problems-table"
        className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
      >
        {renderHeaderRow()}
        <ul className="divide-y divide-border-subtle">
          {flatRows.map((problem, idx) => renderProblemRow(problem, idx))}
        </ul>
      </div>
    );
  }

  return (
    <div data-testid="problems-table" className="space-y-2.5">
      {grouped.map((group) => {
        const isOpen = expandedCategories.has(group.category);
        const pct =
          group.totalCount > 0
            ? Math.round((group.solvedCount / group.totalCount) * 100)
            : 0;
        const slugId = group.category.toLowerCase().replace(/[^a-z0-9]+/g, "-");

        return (
          <section
            key={group.category}
            data-testid={`category-accordion-${slugId}`}
            className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              data-testid={`category-toggle-${slugId}`}
              onClick={() => onToggleCategory(group.category)}
              className="w-full px-3.5 sm:px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isOpen ? (
                  <ChevronDown
                    className="h-4 w-4 text-text-subtle shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronRight
                    className="h-4 w-4 text-text-subtle shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="text-sm font-semibold text-text-primary truncate">
                  {group.category}
                </span>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="text-xs font-mono text-text-secondary tabular-nums">
                  {group.solvedCount}/{group.totalCount}
                </span>
                <div
                  className="hidden min-[420px]:block w-24 sm:w-36 h-2 rounded-full bg-surface-subtle overflow-hidden border border-border-subtle/70"
                  aria-hidden="true"
                >
                  <div
                    className="h-full rounded-full bg-success transition-[width] duration-300 ease-out motion-reduce:transition-none"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </button>

            {isOpen && (
              <div className="border-t border-border-subtle">
                {renderHeaderRow()}
                <ul className="divide-y divide-border-subtle">
                  {group.rows.map((problem, idx) => renderProblemRow(problem, idx))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
