import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LayoutList,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
import type { RoomDto, RoomListResponse, RoomType } from "@pairprep/shared";
import type { ProblemCatalogItem } from "@pairprep/shared/problems";
import {
  activityApi,
  apiClient,
  ApiClientError,
  type MeActivityResponse,
} from "../lib/apiClient.js";
import { problemsHubApi, savedProblemsApi } from "../lib/problemsHubApi.js";
import {
  AuthenticatedShell,
  type SidebarTrackView,
} from "../components/layout/AuthenticatedShell.js";
import {
  TrackProgressCard,
  type TrackProgressCounts,
} from "../components/problems/TrackProgressCard.js";
import {
  CategoryAccordionList,
  type HubSortDir,
  type HubSortKey,
} from "../components/problems/CategoryAccordionList.js";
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

const VALID_TRACKS = new Set<SidebarTrackView>([
  "pairprep-150",
  "blind-75",
  "all",
  "custom",
  "saved",
]);

const TRACK_META: Record<
  SidebarTrackView,
  { heading: string; progressTitle: string; subtitle: string }
> = {
  "pairprep-150": {
    heading: "PairPrep 150.",
    progressTitle: "PairPrep 150",
    subtitle:
      "The core interview roadmap across 16 DSA categories, curated for real-time pair coding.",
  },
  "blind-75": {
    heading: "Blind 75.",
    progressTitle: "Blind 75",
    subtitle:
      "High-signal interview fundamentals covering every essential pattern in one focused track.",
  },
  all: {
    heading: "All Problems.",
    progressTitle: "All Problems",
    subtitle:
      "Pick a curated challenge or author your own private interview prompt with hidden tests.",
  },
  custom: {
    heading: "Custom Problems.",
    progressTitle: "Custom Problems",
    subtitle: "Private PB-4 problems authored by you with server-only hidden test cases.",
  },
  saved: {
    heading: "Saved Problems.",
    progressTitle: "Saved Problems",
    subtitle: "Your bookmarked questions across curated tracks and custom prompts.",
  },
};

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

function parseTrackParam(raw: string | null): SidebarTrackView | null {
  if (raw && VALID_TRACKS.has(raw as SidebarTrackView)) {
    return raw as SidebarTrackView;
  }
  return null;
}

export default function ProblemsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tz = useMemo(() => detectTimeZone(), []);
  const calendarRef = useRef<HTMLElement | null>(null);

  const urlTrack = parseTrackParam(searchParams.get("track"));
  const urlVisibility = searchParams.get("visibility");
  const initialExplicitTrack: SidebarTrackView | null =
    urlTrack ??
    (urlVisibility === "mine" ? "custom" : urlVisibility === "bank" ? "all" : null);

  const [track, setTrack] = useState<SidebarTrackView>(initialExplicitTrack ?? "all");
  const trackInitializedRef = useRef<boolean>(initialExplicitTrack !== null);
  const [difficulty, setDifficulty] = useState<"" | "easy" | "medium" | "hard">("");
  const [statusFilter, setStatusFilter] = useState<"all" | "solved" | "unsolved">("all");
  const [selectedTopic, setSelectedTopic] = useState<string>("");
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"accordion" | "table">("accordion");
  const [sortKey, setSortKey] = useState<HubSortKey>("order");
  const [sortDir, setSortDir] = useState<HubSortDir>("asc");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  const [catalog, setCatalog] = useState<ProblemCatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [problemsVersion, setProblemsVersion] = useState(0);

  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());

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

  // Sync URL query param -> track
  useEffect(() => {
    const param = parseTrackParam(searchParams.get("track"));
    if (param) {
      setTrack(param);
      trackInitializedRef.current = true;
    } else if (searchParams.get("visibility") === "mine") {
      setTrack("custom");
      trackInitializedRef.current = true;
    }
  }, [searchParams]);

  const handleTrackChange = useCallback(
    (next: SidebarTrackView) => {
      setTrack(next);
      trackInitializedRef.current = true;
      setSelectedTopic("");
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("visibility");
      nextParams.set("track", next);
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const fetchCatalogAndBookmarks = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [catRes, savedRes] = await Promise.all([
        problemsHubApi.catalog({ visibility: "all" }),
        savedProblemsApi.list().catch(() => ({ problemIds: [] as string[] })),
      ]);
      setCatalog(catRes.items);
      setSavedIds(savedRes.problemIds);

      // Smart default track: "pairprep-150" once >= 10 problems exist (PR B2), else "all"
      if (!trackInitializedRef.current) {
        const pairprepCount = catRes.items.filter((p) =>
          p.tracks.includes("pairprep-150")
        ).length;
        setTrack(pairprepCount >= 10 ? "pairprep-150" : "all");
        trackInitializedRef.current = true;
      }
    } catch (err) {
      setCatalogError(
        err instanceof ApiClientError ? err.message : "Failed to load problems."
      );
    } finally {
      setCatalogLoading(false);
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
    void fetchCatalogAndBookmarks();
    void fetchRooms();
  }, [fetchCatalogAndBookmarks, fetchRooms]);

  useEffect(() => {
    void fetchActivity(selectedMonth);
  }, [selectedMonth, fetchActivity]);

  const solvedSet = useMemo(
    () => new Set(activity?.solvedProblemIds ?? []),
    [activity?.solvedProblemIds]
  );
  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const trackScopedProblems = useMemo(() => {
    return catalog.filter((p) => {
      if (track === "pairprep-150") return p.tracks.includes("pairprep-150");
      if (track === "blind-75") return p.tracks.includes("blind-75");
      if (track === "custom") return p.visibility === "private";
      if (track === "saved") return savedSet.has(p.id);
      return true;
    });
  }, [catalog, track, savedSet]);

  const topicCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of trackScopedProblems) {
      for (const t of p.topics) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
  }, [trackScopedProblems]);

  const visibleTopics = topicsExpanded ? topicCounts : topicCounts.slice(0, 5);

  const progressCounts = useMemo<TrackProgressCounts>(() => {
    const out: TrackProgressCounts = {
      total: trackScopedProblems.length,
      solved: 0,
      easy: { total: 0, solved: 0 },
      medium: { total: 0, solved: 0 },
      hard: { total: 0, solved: 0 },
    };
    for (const p of trackScopedProblems) {
      const isSolved = solvedSet.has(p.id);
      out[p.difficulty].total++;
      if (isSolved) {
        out.solved++;
        out[p.difficulty].solved++;
      }
    }
    return out;
  }, [trackScopedProblems, solvedSet]);

  const scopedSavedCount = useMemo(
    () => trackScopedProblems.filter((p) => savedSet.has(p.id)).length,
    [trackScopedProblems, savedSet]
  );

  const filteredProblems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trackScopedProblems.filter((p) => {
      if (difficulty && p.difficulty !== difficulty) return false;
      if (statusFilter === "solved" && !solvedSet.has(p.id)) return false;
      if (statusFilter === "unsolved" && solvedSet.has(p.id)) return false;
      if (selectedTopic && !p.topics.includes(selectedTopic)) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.slug.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q) &&
        !p.topics.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [
    trackScopedProblems,
    difficulty,
    statusFilter,
    selectedTopic,
    searchQuery,
    solvedSet,
  ]);

  const hasActiveFilter = Boolean(
    searchQuery.trim() ||
    difficulty ||
    statusFilter !== "all" ||
    selectedTopic ||
    track === "custom" ||
    track === "saved"
  );

  // Smart default accordion expansion:
  // - When filtering/searching or in small catalogs (<= 25 items, e.g. PR B1), expand all matching categories
  // - In full 150+ mode, expand only the first category by default (keeping private custom categories visible)
  useEffect(() => {
    if (filteredProblems.length === 0) return;
    if (hasActiveFilter || filteredProblems.length <= 25) {
      setExpandedCategories(new Set(filteredProblems.map((p) => p.category)));
      return;
    }
    setExpandedCategories((prev) => {
      if (prev.size > 0) return prev;
      const firstCat = filteredProblems[0]?.category;
      const next = new Set<string>();
      if (firstCat) next.add(firstCat);
      for (const p of filteredProblems) {
        if (p.visibility === "private") next.add(p.category);
      }
      return next;
    });
  }, [filteredProblems, hasActiveFilter]);

  const handleToggleCategory = useCallback((category: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }, []);

  const handleSortChange = useCallback(
    (key: HubSortKey) => {
      if (sortKey === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setSortDir("asc");
      }
    },
    [sortKey]
  );

  const handleToggleSave = useCallback(
    async (problemId: string) => {
      if (savingIds.has(problemId)) return;
      const wasSaved = savedSet.has(problemId);
      setActionError(null);
      setSavingIds((prev) => new Set(prev).add(problemId));
      // Optimistic update
      setSavedIds((prev) =>
        wasSaved ? prev.filter((id) => id !== problemId) : [...prev, problemId]
      );
      try {
        const res = wasSaved
          ? await savedProblemsApi.remove(problemId)
          : await savedProblemsApi.save(problemId);
        setSavedIds(res.problemIds);
      } catch (err) {
        // Rollback on failure
        setSavedIds((prev) =>
          wasSaved ? [...prev, problemId] : prev.filter((id) => id !== problemId)
        );
        setActionError(
          err instanceof ApiClientError ? err.message : "Failed to update bookmark."
        );
      } finally {
        setSavingIds((prev) => {
          const next = new Set(prev);
          next.delete(problemId);
          return next;
        });
      }
    },
    [savedSet, savingIds]
  );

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
    const pool = filteredProblems.length > 0 ? filteredProblems : trackScopedProblems;
    if (pool.length === 0) return;
    const unsolved = pool.filter((p) => !solvedSet.has(p.id));
    const source = unsolved.length > 0 ? unsolved : pool;
    const pick = source[Math.floor(Math.random() * source.length)]!;
    setPreviewProblemId(pick.id);
  }, [filteredProblems, trackScopedProblems, solvedSet]);

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    setDifficulty("");
    setStatusFilter("all");
    setSelectedTopic("");
    setSortKey("order");
    setSortDir("asc");
  }, []);

  const handleFocusCalendar = useCallback(() => {
    const el = calendarRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    el.focus({ preventScroll: true });
  }, []);

  const meta = TRACK_META[track];

  const rightRail = (
    <>
      <TrackProgressCard title={meta.progressTitle} counts={progressCounts} />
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
      activeTrackView={track}
      onTrackViewChange={handleTrackChange}
    >
      <div className="space-y-4 min-w-0">
        {/* Hero Header: Bold Track Title + Right SOLVED / SAVED stat cards */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-text-primary">
              {meta.heading}
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary max-w-xl">
              {meta.subtitle}
            </p>
          </div>

          <div className="flex items-stretch gap-2 shrink-0">
            <div className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2 min-w-[96px]">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-success">
                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Solved</span>
              </div>
              <div
                data-testid="problems-solved-counter"
                className="mt-0.5 text-lg font-bold leading-tight text-text-primary tabular-nums"
              >
                {progressCounts.solved}
                <span className="text-sm font-medium text-text-subtle">
                  /{progressCounts.total}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleTrackChange(track === "saved" ? "all" : "saved")}
              data-testid="saved-stat-card"
              className={cn(
                "rounded-xl border px-3.5 py-2 min-w-[84px] text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                track === "saved"
                  ? "border-warning/45 bg-warning/10"
                  : "border-border-subtle bg-surface hover:bg-surface-hover"
              )}
            >
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-warning">
                <Bookmark className="h-3 w-3 shrink-0 fill-current" aria-hidden="true" />
                <span>Saved</span>
              </div>
              <div
                data-testid="problems-saved-counter"
                className="mt-0.5 text-lg font-bold leading-tight text-text-primary tabular-nums"
              >
                {scopedSavedCount}
              </div>
            </button>
          </div>
        </div>

        {/* Track Pills + New Custom Problem */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:pb-0">
            {(
              [
                { id: "pairprep-150", label: "PairPrep 150" },
                { id: "blind-75", label: "Blind 75" },
                { id: "all", label: "All" },
                { id: "custom", label: "Custom" },
                { id: "saved", label: "Saved" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`track-pill-${item.id}`}
                onClick={() => handleTrackChange(item.id)}
                className={cn(
                  "h-8 whitespace-nowrap shrink-0 rounded-full border px-2.5 sm:px-3 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  track === item.id
                    ? "border-primary/45 bg-primary/12 text-primary"
                    : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setIsCustomOpen(true)}
            data-testid="custom-problem-button"
            className="h-8 gap-1.5 text-xs shrink-0 self-start sm:self-auto"
          >
            <Plus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Custom Problem
          </Button>
        </div>

        {/* Search + Utility Controls Toolbar */}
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

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              aria-label="Toggle filters"
              title="Filters"
              data-testid="toggle-filters-button"
              className={cn(
                "inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filtersOpen || difficulty || statusFilter !== "all"
                  ? "border-primary/45 bg-primary/12 text-primary"
                  : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() =>
                setViewMode((m) => (m === "accordion" ? "table" : "accordion"))
              }
              aria-label={
                viewMode === "accordion"
                  ? "Switch to flat table view"
                  : "Switch to topic accordion view"
              }
              title={viewMode === "accordion" ? "Flat table view" : "Accordion view"}
              data-testid="toggle-view-mode"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {viewMode === "accordion" ? (
                <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handlePickRandom}
              disabled={trackScopedProblems.length === 0}
              aria-label="Pick random unsolved problem"
              title="Pick random unsolved problem"
              data-testid="pick-random-button"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs font-medium text-text-primary hover:border-primary/40 hover:text-primary disabled:opacity-40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Random</span>
            </button>

            {(searchQuery || difficulty || statusFilter !== "all" || selectedTopic) && (
              <button
                type="button"
                onClick={handleResetFilters}
                aria-label="Reset filters"
                title="Reset filters"
                data-testid="reset-filters-button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text-subtle hover:text-destructive-text hover:border-destructive/40 hover:bg-destructive/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Difficulty & Status Filter Row */}
        {filtersOpen && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border-subtle bg-surface p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] font-medium text-text-subtle mr-1">
                Level:
              </span>
              {(["", "easy", "medium", "hard"] as const).map((d) => (
                <button
                  key={d || "all-diff"}
                  type="button"
                  data-testid={`difficulty-filter-${d || "all"}`}
                  onClick={() => setDifficulty(d)}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-[11px] font-medium capitalize transition-colors cursor-pointer",
                    difficulty === d
                      ? "border-primary/40 bg-primary/12 text-primary"
                      : "border-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                  )}
                >
                  {d || "Any"}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-border-subtle hidden sm:block" />

            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] font-medium text-text-subtle mr-1">
                Status:
              </span>
              {(["all", "solved", "unsolved"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  data-testid={`status-filter-${st}`}
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-[11px] font-medium capitalize transition-colors cursor-pointer",
                    statusFilter === st
                      ? "border-primary/40 bg-primary/12 text-primary"
                      : "border-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Expandable Horizontal Topic Chips */}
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
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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

        {actionError && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive-text"
          >
            {actionError}
          </p>
        )}

        {/* Topic Accordions (default) or Flat Table */}
        {catalogLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : catalogError ? (
          <ErrorState
            title="Unable to load problems"
            message={catalogError}
            onRetry={() => void fetchCatalogAndBookmarks()}
          />
        ) : filteredProblems.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-text-primary">
              {track === "saved"
                ? "No saved problems yet"
                : track === "custom"
                  ? "No custom problems yet"
                  : "No matching problems"}
            </p>
            <p className="text-xs text-text-secondary">
              {track === "saved"
                ? "Click the bookmark icon on any problem to save it here."
                : track === "custom"
                  ? "Create your first private custom problem with hidden tests."
                  : "Try clearing your difficulty, topic, or search filters."}
            </p>
            {track === "custom" ? (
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
            ) : track === "saved" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleTrackChange("all")}
                className="mt-2"
              >
                Browse All Problems
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleResetFilters}
                className="mt-2"
              >
                Reset filters
              </Button>
            )}
          </div>
        ) : (
          <CategoryAccordionList
            items={filteredProblems}
            solvedSet={solvedSet}
            savedSet={savedSet}
            expandedCategories={expandedCategories}
            viewMode={viewMode}
            sortKey={sortKey}
            sortDir={sortDir}
            launchingProblemId={launchingProblemId}
            savingIds={savingIds}
            onToggleCategory={handleToggleCategory}
            onSortChange={handleSortChange}
            onToggleSave={(id) => void handleToggleSave(id)}
            onPreview={(id) => setPreviewProblemId(id)}
            onPractice={(p) => void handleQuickPractice(p)}
            onInterview={handleOpenInterviewForProblem}
          />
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
              setCatalog((prev) => prev.filter((p) => p.id !== deletedId));
              setSavedIds((prev) => prev.filter((id) => id !== deletedId));
              setProblemsVersion((v) => v + 1);
            }}
          />
        )}
        {isCustomOpen && (
          <CustomProblemForm
            open={isCustomOpen}
            onOpenChange={setIsCustomOpen}
            onCreated={(created) => {
              const cat = created.category ?? "Core Practice";
              setCatalog((prev) => [
                {
                  id: created.id,
                  slug: created.slug,
                  title: created.title,
                  difficulty: created.difficulty,
                  category: cat,
                  tracks: created.tracks ?? [],
                  ...(created.roadmapOrder !== undefined
                    ? { roadmapOrder: created.roadmapOrder }
                    : {}),
                  topics: created.topics,
                  executionMode: created.executionMode ?? "stdio",
                  visibility: created.visibility,
                  testCount: created.testCount,
                },
                ...prev,
              ]);
              setExpandedCategories((prev) => new Set(prev).add(cat));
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
