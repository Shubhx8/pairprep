import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Lock,
  Plus,
  Search,
  Shuffle,
  UserCheck,
} from "lucide-react";
import type { RoomDto, RoomListResponse, RoomType } from "@pairprep/shared";
import type { ProblemSummaryDto } from "@pairprep/shared/problems";
import {
  activityApi,
  apiClient,
  ApiClientError,
  problemApi,
  type MeActivityResponse,
} from "../lib/apiClient.js";
import { AuthenticatedShell } from "../components/layout/AuthenticatedShell.js";
import { StreakCalendarCard } from "../components/problems/StreakCalendarCard.js";
import { ActiveSessionsCard } from "../components/problems/ActiveSessionsCard.js";
import { QuickLaunchCard } from "../components/problems/QuickLaunchCard.js";
import { CreateRoomDialog } from "../components/CreateRoomDialog.js";
import { Button } from "../components/ui/Button.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { ErrorState } from "../components/ui/ErrorState.js";
import { cn } from "../lib/utils.js";

const ProblemPreviewDrawer = lazy(() =>
  import("../components/problems/ProblemPreviewDrawer.js").then((m) => ({
    default: m.ProblemPreviewDrawer,
  }))
);
const CustomProblemForm = lazy(() =>
  import("../components/workspace/CustomProblemForm.js").then((m) => ({
    default: m.CustomProblemForm,
  }))
);

function detectTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function currentMonthInTz(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value ?? "2026";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    return `${y}-${m}`;
  } catch {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  }
}

const DIFFICULTY_STYLE: Record<ProblemSummaryDto["difficulty"], string> = {
  easy: "text-success border-success/30 bg-success/10",
  medium: "text-warning border-warning/30 bg-warning/10",
  hard: "text-destructive-text border-destructive/30 bg-destructive/10",
};

export default function ProblemsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tz = useMemo(() => detectTimeZone(), []);
  const calendarRef = useRef<HTMLElement | null>(null);

  const initialScopeParam = searchParams.get("visibility");
  const [scope, setScope] = useState<"all" | "bank" | "mine">(
    initialScopeParam === "bank" || initialScopeParam === "mine"
      ? initialScopeParam
      : "all"
  );
  const [difficulty, setDifficulty] = useState<"" | "easy" | "medium" | "hard">("");
  const [selectedTopic, setSelectedTopic] = useState<string>("");
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [problems, setProblems] = useState<ProblemSummaryDto[]>([]);
  const [problemsLoading, setProblemsLoading] = useState(true);
  const [problemsError, setProblemsError] = useState<string | null>(null);
  const [problemsVersion, setProblemsVersion] = useState(0);

  const [rooms, setRooms] = useState<RoomDto[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);

  const [selectedMonth, setSelectedMonth] = useState(() => currentMonthInTz(tz));
  const [activity, setActivity] = useState<MeActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  const [previewProblemId, setPreviewProblemId] = useState<string | null>(null);
  const [isCustomOpen, setIsCustomOpen] = useState(false);
  const [launchingProblemId, setLaunchingProblemId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // CreateRoomDialog state (for Interview pre-fill, Quick Mock Interview, or + New Room)
  const [createDialog, setCreateDialog] = useState<{
    open: boolean;
    roomType: RoomType;
    problemId: string;
    timeLimitMin: number;
  }>({ open: false, roomType: "practice", problemId: "", timeLimitMin: 45 });

  useEffect(() => {
    document.title = "Problems · PairPrep";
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

  // Sync URL query param -> scope
  useEffect(() => {
    const param = searchParams.get("visibility");
    if (param === "bank" || param === "mine") {
      setScope(param);
    } else if (param === null) {
      setScope("all");
    }
  }, [searchParams]);

  const handleScopeChange = useCallback(
    (next: "all" | "bank" | "mine") => {
      setScope(next);
      const nextParams = new URLSearchParams(searchParams);
      if (next === "all") {
        nextParams.delete("visibility");
      } else {
        nextParams.set("visibility", next);
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const fetchProblems = useCallback(async () => {
    setProblemsLoading(true);
    setProblemsError(null);
    try {
      const res = await problemApi.list({ visibility: "all", limit: 50 });
      setProblems(res.items);
    } catch (err) {
      setProblemsError(
        err instanceof ApiClientError ? err.message : "Failed to load problems."
      );
    } finally {
      setProblemsLoading(false);
    }
  }, []);

  const fetchRooms = useCallback(async () => {
    setRoomsLoading(true);
    try {
      const res = await apiClient.get<RoomListResponse>("/rooms?limit=12");
      setRooms(res.rooms);
    } catch {
      // Non-fatal for utility rail
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  const fetchActivity = useCallback(
    async (month: string) => {
      setActivityLoading(true);
      setActivityError(null);
      try {
        const res = await activityApi.get({ month, tz });
        setActivity(res);
      } catch (err) {
        setActivityError(
          err instanceof ApiClientError ? err.message : "Failed to load activity."
        );
      } finally {
        setActivityLoading(false);
      }
    },
    [tz]
  );

  useEffect(() => {
    void fetchProblems();
    void fetchRooms();
  }, [fetchProblems, fetchRooms]);

  useEffect(() => {
    void fetchActivity(selectedMonth);
  }, [selectedMonth, fetchActivity]);

  const solvedSet = useMemo(
    () => new Set(activity?.solvedProblemIds ?? []),
    [activity?.solvedProblemIds]
  );

  const topicCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of problems) {
      if (scope === "bank" && p.visibility !== "bank") continue;
      if (scope === "mine" && p.visibility !== "private") continue;
      for (const t of p.topics) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
  }, [problems, scope]);

  const visibleTopics = topicsExpanded ? topicCounts : topicCounts.slice(0, 5);

  const filteredProblems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return problems.filter((p) => {
      if (scope === "bank" && p.visibility !== "bank") return false;
      if (scope === "mine" && p.visibility !== "private") return false;
      if (difficulty && p.difficulty !== difficulty) return false;
      if (selectedTopic && !p.topics.includes(selectedTopic)) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.slug.toLowerCase().includes(q) &&
        !p.topics.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [problems, scope, difficulty, selectedTopic, searchQuery]);

  const solvedInBankCount = useMemo(
    () => problems.filter((p) => solvedSet.has(p.id)).length,
    [problems, solvedSet]
  );

  // 1-click Practice room launch with starterCode seeded server-side
  const handleQuickPractice = useCallback(
    async (problem: { id: string; title: string }) => {
      if (launchingProblemId) return;
      setLaunchingProblemId(problem.id);
      setActionError(null);
      try {
        const res = await apiClient.post<{ room: RoomDto }>(
          "/rooms",
          {
            title: problem.title,
            type: "practice",
            language: "python",
            problemId: problem.id,
          },
          { idempotencyKey: crypto.randomUUID() }
        );
        navigate(`/r/${res.room.slug}`);
      } catch (err) {
        setActionError(
          err instanceof ApiClientError
            ? err.message
            : "Failed to start practice session."
        );
        setLaunchingProblemId(null);
      }
    },
    [launchingProblemId, navigate]
  );

  const handleOpenInterviewForProblem = useCallback((problem: { id: string }) => {
    setPreviewProblemId(null);
    setCreateDialog({
      open: true,
      roomType: "interview",
      problemId: problem.id,
      timeLimitMin: 45,
    });
  }, []);

  const handlePickRandom = useCallback(() => {
    const pool = filteredProblems.length > 0 ? filteredProblems : problems;
    if (pool.length === 0) return;
    const unsolved = pool.filter((p) => !solvedSet.has(p.id));
    const source = unsolved.length > 0 ? unsolved : pool;
    const pick = source[Math.floor(Math.random() * source.length)]!;
    setPreviewProblemId(pick.id);
  }, [filteredProblems, problems, solvedSet]);

  const handleFocusCalendar = useCallback(() => {
    const el = calendarRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    el.focus({ preventScroll: true });
  }, []);

  const rightRail = (
    <>
      <StreakCalendarCard
        cardRef={calendarRef}
        activity={activity}
        isLoading={activityLoading}
        error={activityError}
        selectedMonth={selectedMonth}
        onMonthChange={setSelectedMonth}
        onExtendStreak={handlePickRandom}
      />
      <ActiveSessionsCard rooms={rooms} isLoading={roomsLoading} />
      <QuickLaunchCard
        onStartInterview={(durationMin) =>
          setCreateDialog({
            open: true,
            roomType: "interview",
            problemId: "",
            timeLimitMin: durationMin,
          })
        }
      />
    </>
  );

  return (
    <AuthenticatedShell
      rightRail={rightRail}
      streakCount={activity ? activity.currentStreak : null}
      activeToday={activity?.activeToday ?? false}
      onStreakClick={handleFocusCalendar}
      onNewRoom={() =>
        setCreateDialog({
          open: true,
          roomType: "practice",
          problemId: "",
          timeLimitMin: 45,
        })
      }
      onOpenCustomProblem={() => setIsCustomOpen(true)}
      activeQuickView={scope}
      onQuickViewChange={handleScopeChange}
    >
      <div className="space-y-4">
        {/* Heading Row */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-text-primary">
              Problems
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary mt-0.5">
              Pick a curated challenge or author your own private interview prompt.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setIsCustomOpen(true)}
            data-testid="custom-problem-button"
            className="gap-1.5 text-xs shrink-0"
          >
            <Plus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Custom Problem
          </Button>
        </div>

        {/* Expandable Topic Counter Strip */}
        {topicCounts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleTopics.map(([topic, count]) => {
              const active = selectedTopic === topic;
              return (
                <button
                  key={topic}
                  type="button"
                  data-testid={`topic-chip-${topic}`}
                  onClick={() => setSelectedTopic(active ? "" : topic)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary/45 bg-primary/12 text-primary font-medium"
                      : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:border-border-input"
                  )}
                >
                  <span>{topic}</span>
                  <span className="rounded-full bg-surface-subtle px-1.5 text-[10px] font-mono tabular-nums text-text-subtle">
                    {count}
                  </span>
                </button>
              );
            })}
            {topicCounts.length > 5 && (
              <button
                type="button"
                onClick={() => setTopicsExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-text-subtle hover:text-text-primary transition-colors cursor-pointer"
              >
                {topicsExpanded ? (
                  <>
                    Collapse <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Expand ({topicCounts.length - 5}){" "}
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {/* Scope & Difficulty Filter Pills + Search + Solved + Pick Random */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "bank", label: "Curated" },
                  { id: "mine", label: "My Problems" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`scope-filter-${item.id}`}
                  onClick={() => handleScopeChange(item.id)}
                  className={cn(
                    "h-8 rounded-full border px-3 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    scope === item.id
                      ? "border-primary/40 bg-primary/12 text-primary"
                      : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(["", "easy", "medium", "hard"] as const).map((d) => (
                <button
                  key={d || "all-diff"}
                  type="button"
                  data-testid={`difficulty-filter-${d || "all"}`}
                  onClick={() => setDifficulty(d)}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-[11px] font-medium capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    difficulty === d
                      ? "border-border-input bg-surface-hover text-text-primary"
                      : "border-transparent text-text-secondary hover:text-text-primary hover:bg-surface"
                  )}
                >
                  {d || "Any level"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-subtle pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search problems..."
                aria-label="Search problems"
                data-testid="problems-search-input"
                className="h-9 w-full rounded-lg border border-border-input bg-surface pl-8 pr-3 text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <span
              data-testid="problems-solved-counter"
              className="text-xs font-medium text-text-secondary tabular-nums px-2 whitespace-nowrap"
            >
              {solvedInBankCount} / {problems.length} Solved
            </span>

            <button
              type="button"
              onClick={handlePickRandom}
              disabled={problems.length === 0}
              data-testid="pick-random-button"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-primary hover:border-primary/40 hover:text-primary disabled:opacity-40 transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pick Random</span>
            </button>
          </div>
        </div>

        {actionError && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive-text"
          >
            {actionError}
          </p>
        )}

        {/* Problem Ledger Table (alternating zebra rows, zero SaaS card soup) */}
        {problemsLoading ? (
          <div className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full rounded-lg" />
            ))}
          </div>
        ) : problemsError ? (
          <ErrorState
            title="Unable to load problems"
            message={problemsError}
            onRetry={() => void fetchProblems()}
          />
        ) : filteredProblems.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-text-primary">
              {problems.length === 0 ? "No problems yet" : "No matching problems"}
            </p>
            <p className="text-xs text-text-secondary">
              {scope === "mine" || problems.length === 0
                ? "Create your first private custom problem with hidden tests."
                : "Try clearing your difficulty, topic, or search filters."}
            </p>
            {scope === "mine" || problems.length === 0 ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setIsCustomOpen(true)}
                className="mt-2 gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create Custom Problem
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDifficulty("");
                  setSelectedTopic("");
                  setSearchQuery("");
                  handleScopeChange("all");
                }}
                className="mt-2"
              >
                Reset filters
              </Button>
            )}
          </div>
        ) : (
          <div
            data-testid="problems-table"
            className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
          >
            <ul className="divide-y divide-border-subtle">
              {filteredProblems.map((problem, idx) => {
                const isSolved = solvedSet.has(problem.id);
                const isLaunching = launchingProblemId === problem.id;
                return (
                  <li
                    key={problem.id}
                    data-testid={`problem-row-${problem.slug}`}
                    className={cn(
                      "px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 transition-colors hover:bg-surface-hover",
                      idx % 2 === 1 && "bg-surface-subtle/50"
                    )}
                  >
                    {/* Status + Title + Topics */}
                    <button
                      type="button"
                      onClick={() => setPreviewProblemId(problem.id)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
                    >
                      <span
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center"
                        aria-label={isSolved ? "Solved" : "Not solved"}
                      >
                        {isSolved ? (
                          <CheckCircle2
                            className="h-4 w-4 text-success"
                            aria-hidden="true"
                          />
                        ) : (
                          <span
                            className="h-2 w-2 rounded-full border border-border-input"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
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
                      </div>
                    </button>

                    {/* Difficulty + Launch Actions */}
                    <div className="flex items-center justify-between sm:justify-end gap-2 pl-7 sm:pl-0 shrink-0">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide tabular-nums",
                          DIFFICULTY_STYLE[problem.difficulty]
                        )}
                      >
                        {problem.difficulty}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          isLoading={isLaunching}
                          disabled={Boolean(launchingProblemId)}
                          onClick={() => void handleQuickPractice(problem)}
                          data-testid={`launch-practice-${problem.slug}`}
                          className="h-7 px-2.5 text-[11px] gap-1 enabled:active:scale-[0.96] motion-reduce:active:scale-100"
                        >
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          Practice
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenInterviewForProblem(problem)}
                          data-testid={`launch-interview-${problem.slug}`}
                          className="h-7 px-2.5 text-[11px] gap-1 border border-border-subtle hover:border-primary/40 hover:text-primary enabled:active:scale-[0.96] motion-reduce:active:scale-100"
                        >
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          Interview
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* Lazy Drawers & Modals */}
      <Suspense fallback={null}>
        {previewProblemId && (
          <ProblemPreviewDrawer
            problemIdOrSlug={previewProblemId}
            onClose={() => setPreviewProblemId(null)}
            onPractice={(p) => {
              setPreviewProblemId(null);
              void handleQuickPractice(p);
            }}
            onInterview={handleOpenInterviewForProblem}
            onDeleted={(deletedId) => {
              setProblems((prev) => prev.filter((p) => p.id !== deletedId));
              setProblemsVersion((v) => v + 1);
            }}
          />
        )}
        {isCustomOpen && (
          <CustomProblemForm
            open={isCustomOpen}
            onOpenChange={setIsCustomOpen}
            onCreated={(created) => {
              setProblems((prev) => [
                {
                  id: created.id,
                  slug: created.slug,
                  title: created.title,
                  difficulty: created.difficulty,
                  topics: created.topics,
                  testCount: created.testCount,
                  hiddenTestCount: created.hiddenTestCount,
                  visibility: created.visibility,
                  source: created.source,
                  license: created.license,
                },
                ...prev,
              ]);
              setProblemsVersion((v) => v + 1);
            }}
          />
        )}
      </Suspense>

      <CreateRoomDialog
        open={createDialog.open}
        onOpenChange={(open) => setCreateDialog((prev) => ({ ...prev, open }))}
        initialRoomType={createDialog.roomType}
        initialProblemId={createDialog.problemId}
        initialTimeLimitMin={createDialog.timeLimitMin}
        problemsVersion={problemsVersion}
        onCreated={(room) => setRooms((prev) => [room, ...prev])}
      />
    </AuthenticatedShell>
  );
}
