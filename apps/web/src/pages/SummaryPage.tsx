import "@fontsource/instrument-serif/latin-400.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileX2,
  History,
  Link2,
  Lock,
  XCircle,
} from "lucide-react";
import {
  NEUTRAL_AUTHOR_COLOR_HEX,
  SYSTEM_ACTOR_ID,
  type AuthorInfo,
} from "@pairprep/shared/authorship";
import { formatDurationClock } from "@pairprep/shared/replay";
import {
  REFLECTION_NOTES_MAX_CHARS,
  SCORECARD_AUTOSAVE_DEBOUNCE_MS,
  SCORECARD_COMMENTS_MAX_CHARS,
  SCORECARD_RATING_LABELS,
  SCORECARD_RUBRIC_KEYS,
  SCORECARD_RUBRIC_LABELS,
  type ScorecardDto,
  type ScorecardRubricKey,
  type ScorecardScores,
  type ShareAuthorDto,
  type ShareStatusDto,
  type SummaryResponse,
} from "@pairprep/shared/scorecard";
import type { SubmissionInterviewerDto } from "@pairprep/shared/submissions";
import { AuthoredCodeView } from "../components/workspace/AuthoredCodeView.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { downloadSummaryMarkdown } from "../lib/exportSummaryMarkdown.js";

const LazyShareSummaryModal = lazy(() =>
  import("../components/workspace/ShareSummaryModal.js").then((m) => ({
    default: m.ShareSummaryModal,
  }))
);

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function getInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed)[0]!.toUpperCase() : "?";
}

function normalizeAuthors(list: SummaryResponse["authors"]): AuthorInfo[] {
  return list.map((a) => {
    if ("actorId" in a) return a;
    const sa = a as ShareAuthorDto;
    return {
      actorId: sa.isStarter ? SYSTEM_ACTOR_ID : sa.id,
      displayName: sa.displayName,
      isGuest: false,
      color: sa.isStarter ? NEUTRAL_AUTHOR_COLOR_HEX : sa.color,
      initial: sa.isStarter ? "S" : getInitial(sa.displayName),
    };
  });
}

function SummarySkeleton() {
  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      <div className="h-14 border-b border-border-subtle bg-surface px-4 flex items-center justify-between">
        <Skeleton className="h-5 w-40" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24 rounded-md" />
          <Skeleton className="h-8 w-24 rounded-md" />
        </div>
      </div>
      <div className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="space-y-3">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-5">
            <Skeleton className="h-32 rounded-lg" />
            <Skeleton className="h-64 rounded-lg" />
          </div>
          <div className="lg:col-span-4">
            <Skeleton className="h-80 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}

export const SummaryPage: FC = () => {
  const { slug = "", shareToken = "" } = useParams<{
    slug?: string;
    shareToken?: string;
  }>();
  const isShareMode = shareToken.length > 0;

  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [showHiddenDetails, setShowHiddenDetails] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareStatus, setShareStatus] = useState<ShareStatusDto>({
    active: false,
    createdAt: null,
  });

  // Interviewer post-end editable scorecard state
  const [scores, setScores] = useState<ScorecardScores>({});
  const [comments, setComments] = useState("");
  const [scorecardStatus, setScorecardStatus] = useState<
    "idle" | "saving" | "saved" | "error" | "conflict"
  >("idle");
  const [scorecardSavedAt, setScorecardSavedAt] = useState<string | null>(null);
  const scoresRef = useRef<ScorecardScores>({});
  const commentsRef = useRef("");
  const versionRef = useRef<number | undefined>(undefined);
  const scoreDirtyRef = useRef(false);
  const scoreKeyRef = useRef<string | null>(null);
  const scorePayloadRef = useRef<string | null>(null);
  const scoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Candidate private reflection state
  const [reflectionNotes, setReflectionNotes] = useState("");
  const [reflectionStatus, setReflectionStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [reflectionSavedAt, setReflectionSavedAt] = useState<string | null>(null);
  const reflectionRef = useRef("");
  const reflectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setErrorCode(null);
    const endpoint = isShareMode
      ? `/api/v1/share/${encodeURIComponent(shareToken)}`
      : `/api/v1/rooms/${encodeURIComponent(slug)}/summary`;
    try {
      const res = await fetch(endpoint, { credentials: "include" });
      if (!res.ok) {
        setErrorCode(res.status);
        setData(null);
        return;
      }
      const payload = (await res.json()) as SummaryResponse;
      setData(payload);
      if (payload.shareStatus) {
        setShareStatus(payload.shareStatus);
      }
      if (payload.scorecard) {
        setScores(payload.scorecard.scores ?? {});
        setComments(payload.scorecard.comments ?? "");
        scoresRef.current = payload.scorecard.scores ?? {};
        commentsRef.current = payload.scorecard.comments ?? "";
        versionRef.current = payload.scorecard.version;
        setScorecardSavedAt(payload.scorecard.updatedAt);
        setScorecardStatus("saved");
      } else {
        versionRef.current = 0;
        setScorecardStatus("idle");
      }
      scoreDirtyRef.current = false;
      scoreKeyRef.current = null;
      scorePayloadRef.current = null;

      if (payload.myReflection) {
        setReflectionNotes(payload.myReflection.notes);
        reflectionRef.current = payload.myReflection.notes;
        setReflectionSavedAt(payload.myReflection.updatedAt);
        setReflectionStatus("saved");
      }
    } catch {
      setErrorCode(500);
    } finally {
      setLoading(false);
    }
  }, [isShareMode, shareToken, slug]);

  useEffect(() => {
    void loadSummary();
    return () => {
      if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current);
      if (reflectionTimerRef.current) clearTimeout(reflectionTimerRef.current);
    };
  }, [loadSummary]);

  const normalizedAuthors = useMemo(
    () => (data ? normalizeAuthors(data.authors) : []),
    [data]
  );

  const saveScorecard = useCallback(async () => {
    if (!data || data.viewerRole !== "interviewer" || !scoreDirtyRef.current) return;
    const body = {
      scores: scoresRef.current,
      comments: commentsRef.current,
      ...(versionRef.current !== undefined
        ? { expectedVersion: versionRef.current }
        : {}),
    };
    const bodyJson = JSON.stringify(body);
    const key =
      scorePayloadRef.current === bodyJson && scoreKeyRef.current
        ? scoreKeyRef.current
        : makeUuid();
    scorePayloadRef.current = bodyJson;
    scoreKeyRef.current = key;
    setScorecardStatus("saving");
    try {
      const res = await fetch(
        `/api/v1/rooms/${encodeURIComponent(data.room.slug)}/scorecard`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "pairprep",
            "Idempotency-Key": key,
          },
          body: bodyJson,
        }
      );
      if (res.status === 409) {
        setScorecardStatus("conflict");
        return;
      }
      if (!res.ok) {
        setScorecardStatus("error");
        return;
      }
      const saved = (await res.json()) as {
        scorecard: ScorecardDto;
        updatedAt: string;
      };
      versionRef.current = saved.scorecard.version;
      setScorecardSavedAt(saved.updatedAt);
      setData((prev) => (prev ? { ...prev, scorecard: saved.scorecard } : prev));
      if (scorePayloadRef.current === bodyJson) {
        scoreDirtyRef.current = false;
        scoreKeyRef.current = null;
        scorePayloadRef.current = null;
        setScorecardStatus("saved");
      }
    } catch {
      setScorecardStatus("error");
    }
  }, [data]);

  const scheduleScorecardSave = () => {
    scoreDirtyRef.current = true;
    scoreKeyRef.current = null;
    scorePayloadRef.current = null;
    setScorecardStatus("saving");
    if (scoreTimerRef.current) clearTimeout(scoreTimerRef.current);
    scoreTimerRef.current = setTimeout(() => {
      scoreTimerRef.current = null;
      void saveScorecard();
    }, SCORECARD_AUTOSAVE_DEBOUNCE_MS);
  };

  const handleSelectRating = (key: ScorecardRubricKey, val: number) => {
    const next = { ...scoresRef.current, [key]: val };
    setScores(next);
    scoresRef.current = next;
    scheduleScorecardSave();
  };

  const handleRatingKeyDown = (
    key: ScorecardRubricKey,
    e: ReactKeyboardEvent<HTMLDivElement>
  ) => {
    const cur = scoresRef.current[key] ?? 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      handleSelectRating(key, Math.min(5, Math.max(1, cur + 1)));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      handleSelectRating(key, Math.max(1, cur <= 1 ? 1 : cur - 1));
    } else if (/^[1-5]$/.test(e.key)) {
      e.preventDefault();
      handleSelectRating(key, Number(e.key));
    }
  };

  const saveReflection = useCallback(async () => {
    if (!data || data.viewerRole !== "candidate") return;
    setReflectionStatus("saving");
    try {
      const res = await fetch(
        `/api/v1/rooms/${encodeURIComponent(data.room.slug)}/reflection`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "pairprep",
          },
          body: JSON.stringify({ notes: reflectionRef.current }),
        }
      );
      if (!res.ok) {
        setReflectionStatus("error");
        return;
      }
      const saved = (await res.json()) as { notes: string; updatedAt: string };
      setReflectionSavedAt(saved.updatedAt);
      setData((prev) => (prev ? { ...prev, myReflection: saved } : prev));
      setReflectionStatus("saved");
    } catch {
      setReflectionStatus("error");
    }
  }, [data]);

  const scheduleReflectionSave = () => {
    setReflectionStatus("saving");
    if (reflectionTimerRef.current) clearTimeout(reflectionTimerRef.current);
    reflectionTimerRef.current = setTimeout(() => {
      reflectionTimerRef.current = null;
      void saveReflection();
    }, SCORECARD_AUTOSAVE_DEBOUNCE_MS);
  };

  if (loading) {
    return <SummarySkeleton />;
  }

  if (errorCode || !data) {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6">
        <div
          data-testid="summary-error-state"
          className="max-w-md w-full rounded-xl border border-border-subtle bg-surface p-6 text-center space-y-3"
        >
          <FileX2
            className="h-8 w-8 mx-auto text-text-subtle"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <h1 className="text-lg font-semibold">Summary unavailable</h1>
          <p className="text-sm text-text-secondary">
            {errorCode === 403
              ? "You do not have permission to view this summary."
              : "This summary link has been revoked, expired, or the room was deleted."}
          </p>
        </div>
      </main>
    );
  }

  const { room, viewerRole, timeUsedSec, latestSubmission, scorecard } = data;
  const isInterviewer = viewerRole === "interviewer" && room.type === "interview";
  const isCandidate = viewerRole === "candidate" && room.type === "interview";
  const canEditScorecard = isInterviewer;
  const replayHref = isShareMode
    ? `/r/${encodeURIComponent(room.slug)}/replay?share=${encodeURIComponent(shareToken)}`
    : `/r/${encodeURIComponent(room.slug)}/replay`;

  const displayScores = canEditScorecard ? scores : (scorecard?.scores ?? {});
  const ratedValues = SCORECARD_RUBRIC_KEYS.map((k) => displayScores[k]).filter(
    (v): v is number => typeof v === "number"
  );
  const averageScore =
    ratedValues.length > 0
      ? Math.round((ratedValues.reduce((a, b) => a + b, 0) / ratedValues.length) * 10) /
        10
      : null;

  const sampleTests = latestSubmission?.perTest.filter((t) => !t.isHidden) ?? [];
  const hiddenTests = latestSubmission?.perTest.filter((t) => t.isHidden) ?? [];
  const samplePassed = sampleTests.filter((t) => t.verdict === "Accepted").length;
  const hiddenPassed = hiddenTests.filter((t) => t.verdict === "Accepted").length;
  const sampleTimeMs = sampleTests.reduce((acc, t) => acc + t.timeMs, 0);
  const hiddenTimeMs = hiddenTests.reduce((acc, t) => acc + t.timeMs, 0);
  const hiddenDetails =
    isInterviewer && latestSubmission && "perTest" in latestSubmission
      ? (latestSubmission as SubmissionInterviewerDto).perTest.filter((t) => t.isHidden)
      : [];

  const handleExport = () => {
    const exportPayload: SummaryResponse = {
      ...data,
      scorecard: canEditScorecard
        ? {
            scores: scoresRef.current,
            comments: commentsRef.current,
            version: versionRef.current ?? 1,
            averageScore,
            ratedCount: ratedValues.length,
            submittedAt: scorecard?.submittedAt ?? null,
            updatedAt: scorecardSavedAt ?? new Date().toISOString(),
          }
        : scorecard,
      ...(isCandidate
        ? {
            myReflection: {
              notes: reflectionRef.current,
              updatedAt: reflectionSavedAt ?? new Date().toISOString(),
            },
          }
        : {}),
    };
    downloadSummaryMarkdown(exportPayload);
  };

  return (
    <div
      data-testid="summary-page"
      className="min-h-screen bg-canvas text-text-primary flex flex-col overflow-x-hidden"
    >
      {/* Minimal Sticky Top Bar */}
      <header className="h-14 sticky top-0 z-30 border-b border-border-subtle bg-surface px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {isShareMode ? (
            <>
              <span className="text-sm font-semibold tracking-tight text-text-primary shrink-0">
                PairPrep
              </span>
              <span
                data-testid="summary-shared-badge"
                className="inline-flex items-center rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-0.5 text-xs font-medium text-text-secondary shrink-0"
              >
                Shared summary
              </span>
            </>
          ) : (
            <>
              <Link
                to={`/r/${encodeURIComponent(room.slug)}`}
                data-testid="summary-back-to-room"
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary transition-colors duration-150 ease-out shrink-0 min-h-[36px]"
              >
                <ArrowLeft
                  className="h-3.5 w-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Room</span>
              </Link>
              <span className="text-border-subtle hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-sm font-medium text-text-primary truncate hidden sm:inline">
                {room.title}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to={replayHref}
            data-testid="summary-replay-link"
            className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-2.5 sm:px-3 text-xs font-medium text-text-primary hover:bg-surface-hover transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
          >
            <History className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Replay</span>
          </Link>

          <button
            type="button"
            data-testid="summary-export-md-button"
            onClick={handleExport}
            className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-primary hover:bg-surface-hover transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Export .md</span>
          </button>

          {isInterviewer && (
            <button
              type="button"
              data-testid="summary-share-button"
              onClick={() => setShareModalOpen(true)}
              className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-fg hover:bg-primary-hover transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
            >
              <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Share</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Editorial Header */}
        <section className="space-y-3 border-b border-border-subtle pb-5">
          <h1
            className="text-[28px] sm:text-[36px] leading-tight font-normal tracking-tight text-text-primary"
            style={{ fontFamily: '"Instrument Serif", Georgia, serif' }}
          >
            {room.title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-text-secondary tabular-nums">
            {room.problem && (
              <span>
                {room.problem.title}{" "}
                <span className="capitalize text-text-subtle">
                  ({room.problem.difficulty})
                </span>
              </span>
            )}
            <span className="font-mono text-xs text-text-secondary">
              {room.languageLabel} · {room.filename}
            </span>
            {room.endedAt && <span>{formatShortDate(room.endedAt)}</span>}
            <span className="font-mono text-xs" data-testid="summary-time-used">
              {formatDurationClock(timeUsedSec * 1000)}
            </span>
            {latestSubmission?.verdictSummary && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  latestSubmission.verdictSummary === "Accepted"
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-destructive/40 bg-destructive/10 text-destructive-text"
                }`}
              >
                {latestSubmission.verdictSummary} {latestSubmission.passedTests}/
                {latestSubmission.totalTests}
              </span>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="sm:hidden inline-flex h-10 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-primary"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              Export .md
            </button>
          </div>
        </section>

        {/* Asymmetric 12-Col Debrief Layout (Scorecard leads on mobile) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Sticky Right Rail (Scorecard) */}
          {room.type === "interview" && (
            <aside className="order-1 lg:order-2 lg:col-span-4 lg:sticky lg:top-20 rounded-lg border border-border-subtle bg-surface overflow-hidden">
              {isCandidate && room.status !== "ended" ? (
                <div className="p-5 space-y-2" data-testid="summary-scorecard-locked">
                  <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                    <Lock
                      className="h-4 w-4 text-text-subtle"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Rubric pending
                  </div>
                  <p className="text-sm text-text-secondary">
                    Rubric scores and notes unlock once the interview ends.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  <div className="p-5 space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div
                        data-testid="summary-average-score"
                        className="text-2xl font-semibold font-mono tabular-nums text-text-primary"
                      >
                        {averageScore !== null
                          ? `${averageScore.toFixed(1)} / 5.0`
                          : "— / 5.0"}
                      </div>
                      {canEditScorecard && (
                        <span
                          role="status"
                          aria-live="polite"
                          className={`text-xs tabular-nums ${
                            scorecardStatus === "error"
                              ? "text-destructive-text"
                              : scorecardStatus === "conflict"
                                ? "text-warning"
                                : "text-text-subtle"
                          }`}
                        >
                          {scorecardStatus === "saving"
                            ? "Saving…"
                            : scorecardStatus === "saved" && scorecardSavedAt
                              ? `Saved ${formatShortTime(scorecardSavedAt)}`
                              : scorecardStatus === "conflict"
                                ? "Updated elsewhere"
                                : scorecardStatus === "error"
                                  ? "Not saved"
                                  : "Autosaves"}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-text-subtle tabular-nums">
                      {ratedValues.length > 0
                        ? `Overall average (${ratedValues.length} of 4 rated)`
                        : canEditScorecard
                          ? "0 of 4 criteria rated"
                          : "Rubric scores have not been finalized yet."}
                    </p>
                    {scorecardStatus === "conflict" && (
                      <button
                        type="button"
                        onClick={() => void loadSummary()}
                        className="text-xs font-medium text-warning underline pt-1"
                      >
                        Reload latest
                      </button>
                    )}
                    {scorecardStatus === "error" && (
                      <button
                        type="button"
                        onClick={() => void saveScorecard()}
                        className="text-xs font-medium text-destructive-text underline pt-1"
                      >
                        Retry save
                      </button>
                    )}
                  </div>

                  <div className="p-5 space-y-4">
                    {SCORECARD_RUBRIC_KEYS.map((key) => {
                      const val = displayScores[key];
                      const label = val ? (SCORECARD_RATING_LABELS[val] ?? "") : "";
                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-sm font-medium text-text-primary">
                              {SCORECARD_RUBRIC_LABELS[key]}
                            </span>
                            <span className="text-xs font-mono text-text-secondary tabular-nums">
                              {val ? `${val} / 5` : "— / 5"}
                              {label ? ` · ${label}` : ""}
                            </span>
                          </div>
                          {canEditScorecard ? (
                            <div
                              role="radiogroup"
                              aria-label={SCORECARD_RUBRIC_LABELS[key]}
                              onKeyDown={(e) => handleRatingKeyDown(key, e)}
                              className="grid grid-cols-5 gap-1.5"
                            >
                              {[1, 2, 3, 4, 5].map((n) => {
                                const selected = val === n;
                                return (
                                  <button
                                    key={n}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    onClick={() => handleSelectRating(key, n)}
                                    className={`h-10 sm:h-9 rounded-md border text-xs font-mono font-medium tabular-nums transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                      selected
                                        ? "border-primary bg-primary text-primary-fg font-semibold"
                                        : "border-border-subtle bg-surface-subtle text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                                    }`}
                                  >
                                    {n}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div aria-hidden="true" className="grid grid-cols-5 gap-1.5">
                              {[1, 2, 3, 4, 5].map((n) => (
                                <span
                                  key={n}
                                  className={`h-1.5 rounded-full ${
                                    val !== undefined && n <= val
                                      ? "bg-primary"
                                      : "bg-surface-subtle border border-border-subtle"
                                  }`}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="p-5 space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      {canEditScorecard ? (
                        <label
                          htmlFor="summary-interviewer-notes"
                          className="text-sm font-medium text-text-primary"
                        >
                          Interviewer notes
                        </label>
                      ) : (
                        <h3 className="text-sm font-medium text-text-primary">
                          Interviewer notes
                        </h3>
                      )}
                      {canEditScorecard && (
                        <span className="text-[11px] font-mono text-text-subtle tabular-nums">
                          {comments.length} / {SCORECARD_COMMENTS_MAX_CHARS}
                        </span>
                      )}
                    </div>
                    {canEditScorecard ? (
                      <textarea
                        id="summary-interviewer-notes"
                        data-testid="summary-comments-input"
                        value={comments}
                        maxLength={SCORECARD_COMMENTS_MAX_CHARS}
                        rows={5}
                        placeholder="Add debrief notes on approach, code quality, and edge cases."
                        onChange={(e) => {
                          const next = e.target.value;
                          setComments(next);
                          commentsRef.current = next;
                          scheduleScorecardSave();
                        }}
                        className="w-full rounded-md border border-border-input bg-canvas px-3 py-2 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-y"
                      />
                    ) : (
                      <p className="text-sm text-text-secondary whitespace-pre-wrap leading-relaxed">
                        {scorecard?.comments.trim()
                          ? scorecard.comments
                          : "No interviewer notes recorded."}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* Main Column (Checks + Final Code + Candidate Private Reflection) */}
          <div
            className={`order-2 lg:order-1 space-y-6 ${
              room.type === "interview" ? "lg:col-span-8" : "lg:col-span-12"
            }`}
          >
            {/* Submission Check-Run Card */}
            <section className="rounded-lg border border-border-subtle bg-surface overflow-hidden">
              <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-text-primary">Checks</h2>
                {latestSubmission && latestSubmission.status === "finished" && (
                  <span className="text-xs font-mono text-text-secondary tabular-nums">
                    {latestSubmission.passedTests} / {latestSubmission.totalTests} pass
                  </span>
                )}
              </div>

              {!latestSubmission || latestSubmission.status !== "finished" ? (
                <p className="px-4 py-4 text-sm text-text-subtle">
                  No submissions recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-border-subtle/70 text-sm">
                  {sampleTests.length > 0 && (
                    <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-text-primary">
                        {samplePassed === sampleTests.length ? (
                          <CheckCircle2
                            className="h-4 w-4 text-success"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="h-4 w-4 text-destructive-text"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        )}
                        Sample tests ({samplePassed}/{sampleTests.length})
                      </span>
                      <span className="font-mono text-xs text-text-subtle tabular-nums">
                        {sampleTimeMs} ms
                      </span>
                    </div>
                  )}

                  {hiddenTests.length > 0 && (
                    <div className="px-4 py-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-text-primary">
                          {hiddenPassed === hiddenTests.length ? (
                            <CheckCircle2
                              className="h-4 w-4 text-success"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          ) : (
                            <XCircle
                              className="h-4 w-4 text-destructive-text"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          )}
                          Hidden tests ({hiddenPassed}/{hiddenTests.length})
                        </span>
                        <span className="font-mono text-xs text-text-subtle tabular-nums">
                          {hiddenTimeMs} ms
                        </span>
                      </div>

                      {isInterviewer && hiddenDetails.length > 0 && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowHiddenDetails((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary"
                          >
                            {showHiddenDetails ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {showHiddenDetails
                              ? "Hide hidden test details"
                              : "View hidden test details"}
                          </button>
                          {showHiddenDetails && (
                            <div className="mt-2 space-y-2 max-h-64 overflow-y-auto overscroll-contain">
                              {hiddenDetails.slice(0, 10).map((t) => (
                                <div
                                  key={t.index}
                                  className="rounded-md bg-surface-subtle px-3 py-2 text-xs font-mono space-y-0.5"
                                >
                                  <div className="flex justify-between">
                                    <span>Test #{t.index + 1}</span>
                                    <span>{t.verdict}</span>
                                  </div>
                                  {t.input !== undefined && (
                                    <div className="text-text-secondary truncate">
                                      in: {t.input}
                                    </div>
                                  )}
                                  {t.expected !== undefined && (
                                    <div className="text-text-secondary truncate">
                                      exp: {t.expected}
                                    </div>
                                  )}
                                  {t.actual !== undefined && (
                                    <div className="text-text-secondary truncate">
                                      got: {t.actual}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Reused IDE-Framed Final Code & Authorship (ATTR-5) */}
            <AuthoredCodeView
              authors={normalizedAuthors}
              breakdown={data.breakdown}
              title={room.filename}
              showAuthors
            />

            {/* Candidate Private Self-Reflection (SC-5) */}
            {isCandidate && (
              <section
                data-testid="summary-reflection-section"
                className="rounded-lg border border-dashed border-border-input bg-surface-subtle p-4 sm:p-5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="candidate-reflection-notes"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-primary"
                  >
                    <Lock
                      className="h-3.5 w-3.5 text-text-subtle"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Private self-reflection
                  </label>
                  <span
                    role="status"
                    aria-live="polite"
                    data-testid="reflection-save-status"
                    className={`text-xs tabular-nums ${
                      reflectionStatus === "error"
                        ? "text-destructive-text"
                        : "text-text-subtle"
                    }`}
                  >
                    {reflectionStatus === "saving"
                      ? "Saving…"
                      : reflectionStatus === "saved" && reflectionSavedAt
                        ? `Saved ${formatShortTime(reflectionSavedAt)}`
                        : reflectionStatus === "error"
                          ? "Not saved"
                          : "Only visible to you"}
                  </span>
                </div>
                <p className="text-xs text-text-secondary">
                  Only visible to you. Never shown to the interviewer or on shared links.
                </p>
                <textarea
                  id="candidate-reflection-notes"
                  data-testid="candidate-reflection-input"
                  value={reflectionNotes}
                  maxLength={REFLECTION_NOTES_MAX_CHARS}
                  rows={5}
                  placeholder="Note what went well, where you got stuck, and what to revisit next."
                  onChange={(e) => {
                    const next = e.target.value;
                    setReflectionNotes(next);
                    reflectionRef.current = next;
                    scheduleReflectionSave();
                  }}
                  className="w-full rounded-md border border-border-input bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-y"
                />
              </section>
            )}
          </div>
        </div>
      </main>

      {isInterviewer && shareModalOpen && (
        <Suspense fallback={null}>
          <LazyShareSummaryModal
            slug={room.slug}
            isOpen={shareModalOpen}
            shareStatus={shareStatus}
            onClose={() => setShareModalOpen(false)}
            onStatusChange={setShareStatus}
          />
        </Suspense>
      )}
    </div>
  );
};

export default SummaryPage;
