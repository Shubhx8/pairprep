import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FastForward,
  FileCode2,
  History,
  List,
  MessageSquare,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Terminal,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  REPLAY_EVENT_PRIORITY,
  formatDurationClock,
  formatShortIdleSkip,
  type ReplayEventType,
  type ReplayMarkerDto,
  type ReplayResponse,
  type ReplaySnapshotDto,
  type SupportedCodeLanguage,
} from "@pairprep/shared/replay";
import { AuthoredCodeView } from "../components/workspace/AuthoredCodeView.js";
import { ReplayEngine, type ReplayFrameState } from "../lib/replayEngine.js";

const IDLE_SKIP_THRESHOLD_MS = 3000;
const CLUSTER_PCT_THRESHOLD = 1.5;
const MOBILE_CLUSTER_PCT_THRESHOLD = 4.5;
const SPEEDS = [1, 2, 4] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];
type MarkerFilter = "all" | "run" | "submit" | "chat" | "join";

interface MarkerCluster {
  id: string;
  pct: number;
  primary: ReplayMarkerDto;
  items: ReplayMarkerDto[];
}

function getLangDisplay(lang: SupportedCodeLanguage): string {
  if (lang === "cpp") return "C++";
  if (lang === "javascript") return "JS";
  return "Python";
}

function getLangFilename(lang: SupportedCodeLanguage): string {
  if (lang === "cpp") return "main.cpp";
  if (lang === "javascript") return "main.js";
  return "main.py";
}

function getEventIcon(type: ReplayEventType) {
  switch (type) {
    case "submit":
      return CheckCircle2;
    case "timer":
      return Clock;
    case "problem":
    case "language":
      return FileCode2;
    case "run":
      return Terminal;
    case "join":
      return UserPlus;
    case "chat":
      return MessageSquare;
  }
}

function getEventToneClass(type: ReplayEventType): string {
  switch (type) {
    case "submit":
      return "text-success border-success/50 bg-success/10";
    case "timer":
      return "text-warning border-warning/50 bg-warning/10";
    case "run":
      return "text-primary border-primary/50 bg-primary/10";
    case "problem":
    case "language":
      return "text-text-primary border-border-input bg-surface-subtle";
    case "join":
      return "text-primary border-border-subtle bg-surface-subtle";
    case "chat":
      return "text-text-secondary border-border-subtle bg-surface-subtle";
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

function buildMarkerClusters(
  markers: readonly ReplayMarkerDto[],
  startMs: number,
  durationMs: number,
  clusterThresholdPct = CLUSTER_PCT_THRESHOLD
): MarkerCluster[] {
  if (markers.length === 0 || durationMs <= 0) return [];
  const positioned = markers
    .map((m) => {
      const ms = Date.parse(m.ts) || startMs;
      const pct = Math.max(0, Math.min(100, ((ms - startMs) / durationMs) * 100));
      return { marker: m, pct };
    })
    .sort((a, b) => a.pct - b.pct);

  const clusters: MarkerCluster[] = [];
  for (const entry of positioned) {
    const prev = clusters[clusters.length - 1];
    if (prev && entry.pct - prev.pct <= clusterThresholdPct) {
      prev.items.push(entry.marker);
      if (
        REPLAY_EVENT_PRIORITY[entry.marker.type] >
        REPLAY_EVENT_PRIORITY[prev.primary.type]
      ) {
        prev.primary = entry.marker;
      }
      prev.pct = (prev.pct * (prev.items.length - 1) + entry.pct) / prev.items.length;
    } else {
      clusters.push({
        id: entry.marker.id,
        pct: entry.pct,
        primary: entry.marker,
        items: [entry.marker],
      });
    }
  }
  return clusters;
}

export const ReplayPage: FC = () => {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const shareToken = searchParams.get("share") ?? "";

  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [meta, setMeta] = useState<ReplayResponse | null>(null);
  const [totalUpdates, setTotalUpdates] = useState(0);
  const [isStreamingMore, setIsStreamingMore] = useState(false);

  const [frame, setFrame] = useState<ReplayFrameState | null>(null);
  const [playbackTsMs, setPlaybackTsMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [skipIdle, setSkipIdle] = useState(true);
  const [showAuthors, setShowAuthors] = useState(true);
  const [showEventLog, setShowEventLog] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [markerFilter, setMarkerFilter] = useState<MarkerFilter>("all");
  const [idleSkipBadge, setIdleSkipBadge] = useState<string | null>(null);
  const [activeClusterId, setActiveClusterId] = useState<string | null>(null);
  const [changedHighlightLines, setChangedHighlightLines] = useState<Set<number>>(
    () => new Set()
  );
  const [isNarrowViewport, setIsNarrowViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = (event: MediaQueryListEvent) => {
      setIsNarrowViewport(event.matches);
    };
    setIsNarrowViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const engineRef = useRef<ReplayEngine | null>(null);
  const playbackTsRef = useRef(0);
  const isPlayingRef = useRef(false);
  const autoScrollRef = useRef(true);
  const codeContainerRef = useRef<HTMLDivElement | null>(null);
  const idleBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  isPlayingRef.current = isPlaying;

  const triggerChangedLineFade = useCallback((lines: Set<number>) => {
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    if (lines.size === 0) {
      setChangedHighlightLines(new Set());
      return;
    }
    setChangedHighlightLines(new Set(lines));
    fadeTimerRef.current = setTimeout(() => {
      fadeTimerRef.current = null;
      setChangedHighlightLines(new Set());
    }, 400);
  }, []);

  const showIdleNotice = useCallback((skippedMs: number) => {
    if (idleBadgeTimerRef.current) clearTimeout(idleBadgeTimerRef.current);
    setIdleSkipBadge(formatShortIdleSkip(skippedMs));
    idleBadgeTimerRef.current = setTimeout(() => {
      idleBadgeTimerRef.current = null;
      setIdleSkipBadge(null);
    }, 1500);
  }, []);

  const scrollFirstChangedIntoView = useCallback((lines: Set<number>) => {
    if (!autoScrollRef.current || lines.size === 0 || !codeContainerRef.current) return;
    const firstLine = Math.min(...lines);
    const row = codeContainerRef.current.querySelector(
      `tr[data-line-number="${firstLine}"]`
    );
    if (row && typeof (row as HTMLElement).scrollIntoView === "function") {
      (row as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, []);

  // Load page 1 and stream remaining pages seamlessly in the background
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setLoading(true);
    setErrorCode(null);
    setErrorMessage(null);
    setIsPlaying(false);
    setFrame(null);
    engineRef.current?.destroy();
    engineRef.current = null;

    const loadAllPages = async () => {
      const shareQs = shareToken ? `&share=${encodeURIComponent(shareToken)}` : "";
      const res = await fetch(
        `/api/v1/rooms/${encodeURIComponent(slug)}/replay?afterSeq=0&limit=200${shareQs}`,
        { credentials: "include" }
      );
      if (!res.ok) {
        if (cancelled) return;
        setErrorCode(res.status);
        let msg =
          res.status === 404
            ? "This room was deleted or does not exist."
            : res.status === 403
              ? "You do not have permission to replay this room."
              : "Could not load session replay.";
        try {
          const body = (await res.json()) as { error?: { message?: string } };
          if (body?.error?.message) msg = body.error.message;
        } catch {
          // keep fallback message
        }
        setErrorMessage(msg);
        setLoading(false);
        return;
      }

      const firstPage = (await res.json()) as ReplayResponse;
      if (cancelled) return;

      const engine = ReplayEngine.fromResponse(firstPage);
      engineRef.current = engine;
      setMeta(firstPage);
      setTotalUpdates(engine.updateCount);

      const startMs = engine.getStartTsMs();
      const firstFrame = engine.seekToIndex(engine.updateCount > 0 ? 0 : -1);
      playbackTsRef.current = firstFrame.tsMs || startMs;
      setPlaybackTsMs(playbackTsRef.current);
      setFrame(firstFrame);
      setLoading(false);

      // Stream subsequent pages in the background
      let hasMore = firstPage.hasMore;
      let cursor = firstPage.nextAfterSeq;
      if (hasMore) setIsStreamingMore(true);

      while (hasMore && !cancelled) {
        const nextRes = await fetch(
          `/api/v1/rooms/${encodeURIComponent(slug)}/replay?afterSeq=${cursor}&limit=200${shareQs}`,
          { credentials: "include" }
        );
        if (!nextRes.ok || cancelled) break;
        const page = (await nextRes.json()) as ReplayResponse;
        if (cancelled) break;
        engine.appendUpdates(page.updates);
        setTotalUpdates(engine.updateCount);
        hasMore = page.hasMore;
        if (page.nextAfterSeq <= cursor) break;
        cursor = page.nextAfterSeq;
      }
      if (!cancelled) setIsStreamingMore(false);
    };

    loadAllPages().catch(() => {
      if (!cancelled) {
        setErrorCode(500);
        setErrorMessage("Network error while loading session replay.");
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      engineRef.current?.destroy();
      engineRef.current = null;
      if (idleBadgeTimerRef.current) clearTimeout(idleBadgeTimerRef.current);
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, [slug, shareToken]);

  const startMs = engineRef.current?.getStartTsMs() ?? 0;
  const endMs = engineRef.current?.getEndTsMs() ?? startMs;
  const durationMs = Math.max(0, endMs - startMs);
  const elapsedMs = Math.max(0, Math.min(durationMs, playbackTsMs - startMs));

  const seekToTimestamp = useCallback(
    (targetTsMs: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      const clampedTs = Math.max(
        engine.getStartTsMs(),
        Math.min(engine.getEndTsMs(), targetTsMs)
      );
      playbackTsRef.current = clampedTs;
      setPlaybackTsMs(clampedTs);
      const targetIdx = engine.findIndexForTimestamp(clampedTs);
      const nextFrame = engine.seekToIndex(targetIdx);
      setFrame(nextFrame);
      triggerChangedLineFade(nextFrame.changedLines);
    },
    [triggerChangedLineFade]
  );

  const stepBy = useCallback(
    (delta: number) => {
      const engine = engineRef.current;
      if (!engine || engine.updateCount === 0) return;
      setIsPlaying(false);
      const nextIdx = Math.max(
        -1,
        Math.min(engine.updateCount - 1, engine.frameIndex + delta)
      );
      const nextFrame = engine.seekToIndex(nextIdx);
      const ts = engine.getUpdateTsAt(nextIdx);
      playbackTsRef.current = ts;
      setPlaybackTsMs(ts);
      setFrame(nextFrame);
      triggerChangedLineFade(nextFrame.changedLines);
      scrollFirstChangedIntoView(nextFrame.changedLines);
    },
    [scrollFirstChangedIntoView, triggerChangedLineFade]
  );

  const loadCompactedSnapshot = useCallback(
    async (seq: number) => {
      const engine = engineRef.current;
      if (!engine || !slug) return;
      setIsPlaying(false);
      const shareQs = shareToken ? `?share=${encodeURIComponent(shareToken)}` : "";
      const res = await fetch(
        `/api/v1/rooms/${encodeURIComponent(slug)}/replay/snapshots/${seq}${shareQs}`,
        { credentials: "include" }
      );
      if (!res.ok) return;
      const dto = (await res.json()) as ReplaySnapshotDto;
      const nextFrame = engine.seekToExternalSnapshot(dto);
      playbackTsRef.current = nextFrame.tsMs;
      setPlaybackTsMs(nextFrame.tsMs);
      setFrame(nextFrame);
    },
    [slug, shareToken]
  );

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.updateCount === 0) return;
    if (isPlayingRef.current) {
      setIsPlaying(false);
      return;
    }
    autoScrollRef.current = true;
    if (engine.frameIndex >= engine.updateCount - 1) {
      const firstFrame = engine.seekToIndex(0);
      const ts = engine.getUpdateTsAt(0);
      playbackTsRef.current = ts;
      setPlaybackTsMs(ts);
      setFrame(firstFrame);
    }
    setIsPlaying(true);
  }, []);

  // rAF playback loop (clamps deltaMs <= 100ms, applies batch per tick, supports idle-skip > 3s)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastNow = performance.now();

    const tick = (now: number) => {
      const engine = engineRef.current;
      if (!engine || !isPlayingRef.current) return;

      const rawDelta = now - lastNow;
      lastNow = now;
      const clampedDelta = Math.min(100, Math.max(0, rawDelta));
      let nextTs = playbackTsRef.current + clampedDelta * speed;

      // Optional idle-gap compression (> 3s pause between consecutive updates)
      if (skipIdle) {
        const nextIdx = engine.frameIndex + 1;
        if (nextIdx < engine.updateCount) {
          const upcomingTs = engine.getUpdateTsAt(nextIdx);
          const gap = upcomingTs - nextTs;
          if (gap > IDLE_SKIP_THRESHOLD_MS) {
            nextTs = upcomingTs;
            showIdleNotice(gap);
          }
        }
      }

      const end = engine.getEndTsMs();
      if (nextTs >= end) {
        nextTs = end;
      }

      playbackTsRef.current = nextTs;
      setPlaybackTsMs(nextTs);

      const targetIdx = engine.findIndexForTimestamp(nextTs);
      if (targetIdx !== engine.frameIndex) {
        const nextFrame = engine.seekToIndex(targetIdx);
        setFrame(nextFrame);
        triggerChangedLineFade(nextFrame.changedLines);
        scrollFirstChangedIntoView(nextFrame.changedLines);
      }

      if (nextTs >= end) {
        setIsPlaying(false);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    speed,
    skipIdle,
    showIdleNotice,
    triggerChangedLineFade,
    scrollFirstChangedIntoView,
  ]);

  // Focus-safe global shortcuts (`Space`, `ArrowLeft`/`ArrowRight`, `1`/`2`/`4`, `A`)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const onInteractive = targetEl?.tagName === "BUTTON" || targetEl?.tagName === "A";

      if (e.key === " " && !onInteractive) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepBy(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepBy(1);
      } else if (e.key === "1") {
        setSpeed(1);
      } else if (e.key === "2") {
        setSpeed(2);
      } else if (e.key === "4") {
        setSpeed(4);
      } else if (e.key.toLowerCase() === "a") {
        setShowAuthors((v) => !v);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, stepBy]);

  const clusters = useMemo(
    () =>
      buildMarkerClusters(
        meta?.markers ?? [],
        startMs,
        durationMs,
        isNarrowViewport ? MOBILE_CLUSTER_PCT_THRESHOLD : CLUSTER_PCT_THRESHOLD
      ),
    [meta?.markers, startMs, durationMs, isNarrowViewport]
  );

  const filteredMarkers = useMemo(() => {
    const list = meta?.markers ?? [];
    if (markerFilter === "all") return list;
    return list.filter((m) => m.type === markerFilter);
  }, [meta?.markers, markerFilter]);

  const activeMarkerId = useMemo(() => {
    const list = meta?.markers ?? [];
    let best: ReplayMarkerDto | null = null;
    for (const m of list) {
      const ms = Date.parse(m.ts) || 0;
      if (ms <= playbackTsMs) {
        best = m;
      } else {
        break;
      }
    }
    return best?.id ?? null;
  }, [meta?.markers, playbackTsMs]);

  const handleManualCodeScroll = useCallback(() => {
    if (isPlayingRef.current) {
      autoScrollRef.current = false;
    }
  }, []);

  const handleScrubberKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === " ") {
      e.preventDefault();
      togglePlay();
    }
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-text-secondary">
          <History className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          <span>Loading session replay…</span>
        </div>
      </main>
    );
  }

  if (errorCode || !meta) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6">
        <div
          data-testid="replay-error-state"
          className="max-w-md w-full rounded-xl border border-border-subtle bg-surface p-6 text-center space-y-4"
        >
          <History className="h-8 w-8 mx-auto text-text-subtle" aria-hidden="true" />
          <h1 className="text-lg font-semibold">
            {errorCode === 404
              ? "Replay unavailable"
              : errorCode === 403
                ? "Access denied"
                : "Could not load replay"}
          </h1>
          <p className="text-sm text-text-secondary">{errorMessage}</p>
          <div className="flex justify-center gap-2">
            {shareToken ? (
              <Link
                to={`/s/${encodeURIComponent(shareToken)}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover transition-colors"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to Summary
              </Link>
            ) : (
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover transition-colors"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to Dashboard
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  const isEmptySession = totalUpdates === 0 && (frame?.code.length ?? 0) === 0;
  const activeLanguage = frame?.language ?? meta.language;

  return (
    <div
      data-testid="replay-page"
      className="min-h-screen h-screen bg-canvas text-text-primary flex flex-col overflow-x-hidden"
    >
      {/* Top Compact Header Bar (48px) */}
      <header className="h-12 shrink-0 border-b border-border-subtle bg-surface px-3 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            to={shareToken ? `/s/${encodeURIComponent(shareToken)}` : `/r/${slug}`}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors shrink-0 min-h-[32px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{shareToken ? "Summary" : "Room"}</span>
          </Link>
          <span className="text-border-subtle hidden sm:inline" aria-hidden="true">
            /
          </span>
          <h1 className="text-sm font-semibold truncate">{meta.roomTitle}</h1>
          <span className="hidden sm:inline-flex items-center rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] font-mono text-text-secondary shrink-0">
            {getLangDisplay(activeLanguage)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary shrink-0">
            <History className="h-3 w-3" aria-hidden="true" />
            Replay
          </span>
          {meta.mode !== "raw" && (
            <span
              data-testid="replay-compacted-badge"
              className="hidden md:inline-flex items-center rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[10px] font-medium text-warning shrink-0"
            >
              Compacted
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="replay-authors-toggle"
            aria-pressed={showAuthors}
            onClick={() => setShowAuthors((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors min-h-[32px] ${
              showAuthors
                ? "border-primary/50 bg-primary/15 text-primary"
                : "border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary"
            }`}
            title="Toggle authorship colors (A)"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Authors</span>
          </button>

          <button
            type="button"
            data-testid="replay-event-log-toggle"
            aria-pressed={showEventLog}
            onClick={() => setShowEventLog((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors min-h-[32px] ${
              showEventLog
                ? "border-primary/50 bg-primary/15 text-primary"
                : "border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary"
            }`}
            title="Toggle Event Log"
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Events</span>
          </button>
        </div>
      </header>

      {/* Main Content Split */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Code Stage */}
        <main className="flex-1 min-w-0 overflow-auto p-3 sm:p-4 space-y-3">
          {meta.mode !== "raw" && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning flex flex-wrap items-center justify-between gap-2">
              <span>
                Older than 30 days — compacted ranges jump between 5-minute snapshots.
              </span>
              {meta.compactedSnapshots.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {meta.compactedSnapshots.slice(-5).map((s) => (
                    <button
                      key={s.seq}
                      type="button"
                      onClick={() => void loadCompactedSnapshot(s.seq)}
                      className="rounded border border-warning/40 bg-surface px-2 py-0.5 text-[10px] font-mono text-text-primary hover:bg-surface-hover"
                    >
                      #{s.seq}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {isEmptySession ? (
            <div
              data-testid="replay-empty-state"
              className="max-w-md mx-auto mt-12 rounded-xl border border-border-subtle bg-surface p-8 text-center space-y-4"
            >
              <History className="h-8 w-8 mx-auto text-text-subtle" aria-hidden="true" />
              <h2 className="text-base font-semibold">No edits recorded yet</h2>
              <p className="text-sm text-text-secondary">
                Once participants write code in this room, you can scrub and replay every
                step here.
              </p>
              <Link
                to={shareToken ? `/s/${encodeURIComponent(shareToken)}` : `/r/${slug}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:bg-primary-hover transition-colors"
              >
                {shareToken ? "Back to Summary" : "Return to room"}
              </Link>
            </div>
          ) : (
            <div className="space-y-2 max-w-5xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-subtle">
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono tabular-nums"
                    data-testid="replay-step-count"
                  >
                    Update {Math.max(0, (frame?.index ?? -1) + 1)} / {totalUpdates}
                  </span>
                  {isStreamingMore && (
                    <span className="text-primary">Loading more history…</span>
                  )}
                </div>
                <span className="font-mono text-[10px]">
                  {getLangDisplay(activeLanguage)} · {getLangFilename(activeLanguage)}
                </span>
              </div>

              {frame && (
                <AuthoredCodeView
                  authors={meta.authors}
                  breakdown={frame.breakdown}
                  title={`Replay Snapshot · ${getLangDisplay(activeLanguage)}`}
                  showAuthors={showAuthors}
                  changedLines={changedHighlightLines}
                  codeContainerRef={codeContainerRef}
                  onManualScroll={handleManualCodeScroll}
                />
              )}
            </div>
          )}
        </main>

        {/* Collapsible Event Log Rail (Desktop sidebar / Mobile slide-over drawer) */}
        {showEventLog && (
          <aside
            data-testid="replay-event-log"
            aria-label="Session event log"
            className="w-[280px] max-w-[85vw] shrink-0 border-l border-border-subtle bg-surface flex flex-col absolute inset-y-0 right-0 z-20 lg:static lg:z-auto shadow-xl lg:shadow-none"
          >
            <div className="px-3 py-2.5 border-b border-border-subtle flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Event Log ({filteredMarkers.length})
              </h2>
              <button
                type="button"
                aria-label="Close event log"
                onClick={() => setShowEventLog(false)}
                className="lg:hidden rounded p-1 text-text-subtle hover:text-text-primary hover:bg-surface-hover"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="px-2.5 py-2 border-b border-border-subtle flex flex-wrap gap-1">
              {(["all", "run", "submit", "chat", "join"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMarkerFilter(key)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize border transition-colors ${
                    markerFilter === key
                      ? "border-primary/60 bg-primary/15 text-primary"
                      : "border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-border-subtle/50">
              {meta.markersTruncated && (
                <p className="px-3 py-2 text-[10px] text-warning bg-warning/5">
                  Showing first 1,500 events.
                </p>
              )}
              {filteredMarkers.length === 0 ? (
                <p className="px-3 py-6 text-xs text-text-subtle text-center">
                  No events recorded for this filter.
                </p>
              ) : (
                filteredMarkers.map((m) => {
                  const Icon = getEventIcon(m.type);
                  const ms = Date.parse(m.ts) || startMs;
                  const relMs = Math.max(0, ms - startMs);
                  const isActive = m.id === activeMarkerId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-testid={`replay-event-${m.type}`}
                      onClick={() => {
                        setIsPlaying(false);
                        seekToTimestamp(ms);
                      }}
                      className={`w-full text-left px-3 py-2 flex items-start gap-2 hover:bg-surface-hover transition-colors border-l-2 ${
                        isActive
                          ? "border-l-primary bg-primary/5"
                          : "border-l-transparent"
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${getEventToneClass(m.type)}`}
                      >
                        <Icon className="h-3 w-3" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs text-text-primary truncate">
                          {m.label}
                        </span>
                        <span className="block text-[10px] font-mono text-text-subtle tabular-nums">
                          {formatDurationClock(relMs)}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Sticky Bottom Transport Dock */}
      <footer className="shrink-0 border-t border-border-subtle bg-surface px-3 sm:px-4 py-2.5 space-y-2">
        {/* Scrubber Track + Clustered Marker Pins */}
        <div className="relative pt-4 pb-1">
          {clusters.map((cluster) => {
            const Icon = getEventIcon(cluster.primary.type);
            const isTooltipOpen = activeClusterId === cluster.id;
            const tooltipAlign =
              cluster.pct < 15
                ? "left-0"
                : cluster.pct > 85
                  ? "right-0"
                  : "left-1/2 -translate-x-1/2";

            return (
              <div
                key={cluster.id}
                style={{ left: `clamp(8px, ${cluster.pct}%, calc(100% - 8px))` }}
                className="absolute top-0 -translate-x-1/2 z-10"
              >
                <button
                  type="button"
                  data-testid="replay-scrubber-pin"
                  aria-label={
                    cluster.items.length > 1
                      ? `${cluster.items.length} events: ${cluster.primary.label}`
                      : cluster.primary.label
                  }
                  onMouseEnter={() => setActiveClusterId(cluster.id)}
                  onMouseLeave={() => setActiveClusterId(null)}
                  onFocus={() => setActiveClusterId(cluster.id)}
                  onBlur={() => setActiveClusterId(null)}
                  onClick={() => {
                    setIsPlaying(false);
                    seekToTimestamp(Date.parse(cluster.primary.ts) || startMs);
                  }}
                  className={`inline-flex h-4 min-w-[16px] px-0.5 items-center justify-center rounded-full border text-[9px] font-bold transition-transform hover:scale-110 ${getEventToneClass(cluster.primary.type)}`}
                >
                  <Icon className="h-2.5 w-2.5" aria-hidden="true" />
                  {cluster.items.length > 1 && (
                    <span className="ml-0.5 tabular-nums">{cluster.items.length}</span>
                  )}
                </button>
                {isTooltipOpen && (
                  <div
                    role="tooltip"
                    className={`pointer-events-none absolute bottom-5 ${tooltipAlign} z-30 w-max max-w-[220px] rounded-md border border-border-subtle bg-surface-subtle px-2 py-1 text-[10px] text-text-primary shadow-lg`}
                  >
                    {cluster.items.slice(0, 4).map((item) => (
                      <div key={item.id} className="truncate">
                        {item.label}
                      </div>
                    ))}
                    {cluster.items.length > 4 && (
                      <div className="text-text-subtle">
                        +{cluster.items.length - 4} more
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <input
            type="range"
            data-testid="replay-scrubber"
            aria-label="Replay timeline"
            aria-valuetext={`${formatDurationClock(elapsedMs)} of ${formatDurationClock(durationMs)}`}
            min={0}
            max={Math.max(1, durationMs)}
            value={Math.min(elapsedMs, Math.max(1, durationMs))}
            disabled={isEmptySession || durationMs === 0}
            onKeyDown={handleScrubberKeyDown}
            onChange={(e) => {
              setIsPlaying(false);
              seekToTimestamp(startMs + Number(e.target.value));
            }}
            className="w-full h-2 accent-primary cursor-pointer disabled:opacity-40"
          />
        </div>

        {/* Transport Controls Row (wraps cleanly on 360px mobile) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Step back"
              disabled={isEmptySession}
              onClick={() => stepBy(-1)}
              className="inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface-subtle text-text-primary hover:bg-surface-hover disabled:opacity-40"
            >
              <SkipBack className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="replay-play-pause"
              aria-label={isPlaying ? "Pause replay" : "Play replay"}
              disabled={isEmptySession}
              onClick={togglePlay}
              className="inline-flex h-10 px-3.5 sm:h-9 items-center justify-center gap-1.5 rounded-lg bg-primary text-primary-fg text-xs font-semibold hover:bg-primary-hover disabled:opacity-40"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Play</span>
                </>
              )}
            </button>

            <button
              type="button"
              aria-label="Step forward"
              disabled={isEmptySession}
              onClick={() => stepBy(1)}
              className="inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface-subtle text-text-primary hover:bg-surface-hover disabled:opacity-40"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            </button>

            <div
              role="group"
              aria-label="Playback speed"
              className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5 ml-1"
            >
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  data-testid={`replay-speed-${s}x`}
                  aria-pressed={speed === s}
                  onClick={() => setSpeed(s)}
                  className={`rounded-md px-2 py-1 text-xs font-mono tabular-nums transition-colors min-h-[32px] ${
                    speed === s
                      ? "bg-primary text-primary-fg font-semibold"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {idleSkipBadge && (
              <span
                data-testid="replay-idle-skip-pill"
                className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-subtle px-2 py-0.5 text-[10px] font-mono text-text-subtle"
              >
                <FastForward className="h-2.5 w-2.5" aria-hidden="true" />
                {idleSkipBadge}
              </span>
            )}

            <button
              type="button"
              data-testid="replay-skip-idle-toggle"
              aria-pressed={skipIdle}
              onClick={() => setSkipIdle((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors min-h-[32px] ${
                skipIdle
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border-subtle bg-surface-subtle text-text-secondary"
              }`}
              title="Skip idle pauses longer than 3 seconds during playback"
            >
              <FastForward className="h-3 w-3" aria-hidden="true" />
              <span>Skip idle &gt; 3s</span>
            </button>

            <span
              data-testid="replay-clock"
              className="font-mono text-xs text-text-secondary tabular-nums shrink-0"
            >
              {formatDurationClock(elapsedMs)} / {formatDurationClock(durationMs)}
            </span>

            <span className="hidden xl:inline-flex items-center gap-1 text-[10px] text-text-subtle">
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
              step · Space play
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default ReplayPage;
