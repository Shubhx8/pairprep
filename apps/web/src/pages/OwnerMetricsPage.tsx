import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  HardDrive,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import type {
  AdminMetricsResponse,
  AdminUserSummary,
  AdminUsersListResponse,
  DailyRoomBucket,
  FeatureUseMetric,
  MetricsWindow,
  UpdateUserStatusResponse,
} from "@pairprep/shared/admin";
import { AuthenticatedShell } from "../components/layout/AuthenticatedShell.js";
import { Button } from "../components/ui/Button.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { ErrorState } from "../components/ui/ErrorState.js";
import {
  Modal,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "../components/ui/Modal.js";
import { toast } from "../components/ui/Toast.js";
import { useAuth } from "../lib/authContext.js";
import { apiClient, ApiClientError } from "../lib/apiClient.js";
import { cn } from "../lib/utils.js";

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function formatDurationSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(ms < 10 ? 1 : 0)}ms`;
}

function formatMiB(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatDateLabel(dateStr: string): string {
  return dateStr.slice(5); // MM-DD
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function DailyRoomsChart({ daily }: { daily: DailyRoomBucket[] }) {
  const maxTotal = useMemo(() => {
    let max = 0;
    for (const d of daily) {
      const sum = d.practice + d.interview;
      if (sum > max) max = sum;
    }
    return Math.max(1, max);
  }, [daily]);

  const totalPractice = useMemo(
    () => daily.reduce((acc, d) => acc + d.practice, 0),
    [daily]
  );
  const totalInterview = useMemo(
    () => daily.reduce((acc, d) => acc + d.interview, 0),
    [daily]
  );

  const svgWidth = 640;
  const svgHeight = 160;
  const padTop = 12;
  const padBottom = 24;
  const padLeft = 6;
  const padRight = 6;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;
  const slotW = chartW / Math.max(1, daily.length);
  const barW = Math.max(4, Math.min(28, slotW * 0.68));
  const labelStep = daily.length <= 7 ? 1 : 5;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-primary shrink-0"
              aria-hidden="true"
            />
            Practice ({totalPractice})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-warning shrink-0"
              aria-hidden="true"
            />
            Interview ({totalInterview})
          </span>
        </div>
        <span className="tabular-nums text-text-subtle">Peak: {maxTotal}/day</span>
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`Daily rooms created across ${daily.length} UTC days: ${totalPractice} practice and ${totalInterview} interview`}
          className="w-full h-40 block"
          preserveAspectRatio="xMidYMid meet"
        >
          <line
            x1={padLeft}
            y1={padTop + chartH}
            x2={svgWidth - padRight}
            y2={padTop + chartH}
            stroke="var(--border-subtle)"
            strokeWidth={1}
          />
          {daily.map((d, i) => {
            const x = padLeft + i * slotW + (slotW - barW) / 2;
            const pH = (d.practice / maxTotal) * chartH;
            const iH = (d.interview / maxTotal) * chartH;
            const yPractice = padTop + chartH - pH;
            const yInterview = yPractice - iH;
            const showLabel = i % labelStep === 0 || i === daily.length - 1;
            return (
              <g key={d.date}>
                <title>{`${d.date} UTC — Practice: ${d.practice}, Interview: ${d.interview}`}</title>
                {d.practice > 0 && (
                  <rect
                    x={x}
                    y={yPractice}
                    width={barW}
                    height={Math.max(2, pH)}
                    rx={2}
                    fill="var(--primary)"
                  />
                )}
                {d.interview > 0 && (
                  <rect
                    x={x}
                    y={yInterview}
                    width={barW}
                    height={Math.max(2, iH)}
                    rx={2}
                    fill="var(--warning)"
                  />
                )}
                {showLabel && (
                  <text
                    x={x + barW / 2}
                    y={svgHeight - 6}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--text-subtle)"
                  >
                    {formatDateLabel(d.date)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <table className="sr-only">
        <caption>Daily rooms created (UTC)</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Practice</th>
            <th>Interview</th>
          </tr>
        </thead>
        <tbody>
          {daily.map((d) => (
            <tr key={d.date}>
              <td>{d.date}</td>
              <td>{d.practice}</td>
              <td>{d.interview}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FeatureUseRow({ label, metric }: { label: string; metric: FeatureUseMetric }) {
  if (!metric.tracked) {
    return (
      <div className="flex items-center justify-between gap-3 py-1.5">
        <span className="text-sm text-text-primary">{label}</span>
        <span className="inline-flex items-center rounded-full border border-border-subtle bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-text-subtle">
          Not tracked yet
        </span>
      </div>
    );
  }
  const pct = metric.share === null ? 0 : Math.min(100, Math.max(0, metric.share * 100));
  return (
    <div className="space-y-1.5 py-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-text-primary font-medium">{label}</span>
        <span className="tabular-nums text-xs text-text-secondary">
          {metric.share === null ? "—" : `${pct.toFixed(1)}%`} (
          {metric.activeRoomsWithFeature} / {metric.totalRoomsInWindow} rooms)
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-surface-subtle border border-border-subtle overflow-hidden">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function AccessRestrictedView() {
  return (
    <main
      data-testid="admin-metrics-forbidden"
      className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center px-4 py-12 text-center"
    >
      <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive-text">
        <Lock className="h-5 w-5" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-text-primary">
        403 — Access Restricted
      </h1>
      <p className="mt-2 text-sm text-text-secondary">
        Owner metrics and account moderation tools are restricted to PairPrep owner-admin
        accounts.
      </p>
      <Link
        to="/dashboard"
        className="mt-6 inline-flex items-center rounded-lg border border-border-subtle bg-surface px-4 py-2 text-sm font-medium text-text-primary hover:bg-surface-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Back to My Rooms
      </Link>
    </main>
  );
}

export default function OwnerMetricsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOwner = user?.role === "owner-admin";

  const [windowRange, setWindowRange] = useState<MetricsWindow>("7d");
  const [metrics, setMetrics] = useState<AdminMetricsResponse | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [serverForbidden, setServerForbidden] = useState(false);

  // SEC-7 User Status panel state
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoadingMore, setUsersLoadingMore] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  const [targetUser, setTargetUser] = useState<AdminUserSummary | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const metricsAbortRef = useRef<AbortController | null>(null);
  const usersAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.title = "Owner Metrics · PairPrep";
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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchMetrics = useCallback(
    async (win: MetricsWindow, forceRefresh = false) => {
      if (!isOwner) return;
      metricsAbortRef.current?.abort();
      const controller = new AbortController();
      metricsAbortRef.current = controller;

      setMetricsLoading(true);
      setMetricsError(null);
      try {
        const qs = new URLSearchParams({ window: win });
        if (forceRefresh) qs.set("refresh", "true");
        const data = await apiClient.get<AdminMetricsResponse>(
          `/admin/metrics?${qs.toString()}`,
          { signal: controller.signal }
        );
        setMetrics(data);
        setServerForbidden(false);
      } catch (err) {
        if (isAbortError(err)) return;
        if (err instanceof ApiClientError && err.status === 403) {
          setServerForbidden(true);
          return;
        }
        setMetricsError(
          err instanceof ApiClientError ? err.message : "Failed to load owner metrics."
        );
      } finally {
        if (!controller.signal.aborted) {
          setMetricsLoading(false);
        }
      }
    },
    [isOwner]
  );

  const fetchUsers = useCallback(
    async (opts?: { cursor?: string | null; append?: boolean }) => {
      if (!isOwner) return;
      const append = Boolean(opts?.append && opts?.cursor);
      if (!append) {
        usersAbortRef.current?.abort();
      }
      const controller = new AbortController();
      usersAbortRef.current = controller;

      if (append) {
        setUsersLoadingMore(true);
      } else {
        setUsersLoading(true);
      }
      setUsersError(null);
      try {
        const qs = new URLSearchParams({ limit: "20" });
        if (debouncedQuery) qs.set("q", debouncedQuery);
        if (statusFilter === "active") qs.set("disabled", "false");
        if (statusFilter === "disabled") qs.set("disabled", "true");
        if (append && opts?.cursor) qs.set("cursor", opts.cursor);

        const data = await apiClient.get<AdminUsersListResponse>(
          `/admin/users?${qs.toString()}`,
          { signal: controller.signal }
        );
        setUsers((prev) => (append ? [...prev, ...data.items] : data.items));
        setNextCursor(data.nextCursor);
      } catch (err) {
        if (isAbortError(err)) return;
        if (err instanceof ApiClientError && err.status === 403) {
          setServerForbidden(true);
          return;
        }
        setUsersError(
          err instanceof ApiClientError ? err.message : "Failed to load users."
        );
      } finally {
        if (!controller.signal.aborted) {
          setUsersLoading(false);
          setUsersLoadingMore(false);
        }
      }
    },
    [isOwner, debouncedQuery, statusFilter]
  );

  useEffect(() => {
    if (!isOwner) return;
    void fetchMetrics(windowRange, false);
    return () => {
      metricsAbortRef.current?.abort();
    };
  }, [isOwner, windowRange, fetchMetrics]);

  useEffect(() => {
    if (!isOwner) return;
    void fetchUsers();
    return () => {
      usersAbortRef.current?.abort();
    };
  }, [isOwner, fetchUsers]);

  const handleConfirmUserStatus = async () => {
    if (!targetUser || updatingStatus) return;
    const nextDisabled = !targetUser.disabled;
    setUpdatingStatus(true);
    try {
      const res = await apiClient.patch<UpdateUserStatusResponse>(
        `/admin/users/${targetUser.id}/status`,
        {
          disabled: nextDisabled,
          ...(reasonInput.trim() ? { reason: reasonInput.trim() } : {}),
        }
      );
      setUsers((prev) =>
        prev.map((u) =>
          u.id === res.user.id ? { ...u, disabled: res.user.disabled } : u
        )
      );
      if (nextDisabled) {
        toast.success(
          `${res.user.displayName} disabled (${res.revoked.sessionsPurged} sessions, ${res.revoked.socketsDisconnected + res.revoked.syncConnectionsClosed} sockets closed)`
        );
      } else {
        toast.success(`${res.user.displayName} re-enabled`);
      }
      setTargetUser(null);
      setReasonInput("");
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : "Failed to update user status."
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  if (!isOwner || serverForbidden) {
    return (
      <AuthenticatedShell onNewRoom={() => navigate("/dashboard")}>
        <AccessRestrictedView />
      </AuthenticatedShell>
    );
  }

  const product = metrics?.product;
  const judge = metrics?.engineering.persistedJudge;
  const live = metrics?.engineering.liveSnapshot;
  const external = metrics?.engineering.externalSources;

  return (
    <AuthenticatedShell onNewRoom={() => navigate("/dashboard")}>
      <div
        data-testid="owner-metrics-page"
        className="mx-auto w-full max-w-6xl min-w-0 px-4 py-6 sm:px-6 space-y-6"
      >
        {/* Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-border-subtle pb-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.08em] text-primary">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Owner Console</span>
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-text-primary">
              Owner Metrics
            </h1>
            <p className="mt-1 text-xs text-text-subtle">
              Aggregated strictly from persisted MongoDB records (zero PII, zero
              third-party trackers).
              {metrics && (
                <span className="ml-1.5 tabular-nums">
                  Updated {formatShortTime(metrics.generatedAtIso)}
                  {metrics.cacheHit ? " · cached" : ""}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Metrics time range"
              className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5"
            >
              {(["7d", "30d"] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  data-testid={`metrics-window-${w}`}
                  aria-pressed={windowRange === w}
                  onClick={() => setWindowRange(w)}
                  className={cn(
                    "px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    windowRange === w
                      ? "bg-primary text-primary-fg"
                      : "text-text-secondary hover:text-text-primary"
                  )}
                >
                  {w}
                </button>
              ))}
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="metrics-refresh-button"
              disabled={metricsLoading}
              onClick={() => void fetchMetrics(windowRange, true)}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5 mr-1.5", metricsLoading && "animate-spin")}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        </header>

        {metricsError && (
          <ErrorState
            title="Could not load metrics"
            message={metricsError}
            onRetry={() => void fetchMetrics(windowRange, true)}
          />
        )}

        {metricsLoading && !metrics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
        )}

        {metrics && product && judge && live && external && (
          <>
            {/* Section 1: Product Metrics (PRD §20.1) */}
            <section aria-labelledby="product-metrics-heading" className="space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  id="product-metrics-heading"
                  className="text-sm font-semibold uppercase tracking-[0.06em] text-text-secondary"
                >
                  Product Metrics ({metrics.window})
                </h2>
                <span className="text-xs text-text-subtle tabular-nums">
                  UTC window: {metrics.sinceIso.slice(0, 10)} →{" "}
                  {metrics.untilIso.slice(0, 10)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Registered Users</span>
                    <Users className="h-3.5 w-3.5 text-text-subtle" aria-hidden="true" />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {product.registeredUsers.total}
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    +{product.registeredUsers.newInWindow} new in {metrics.window}
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Guest Participants</span>
                    <Users className="h-3.5 w-3.5 text-text-subtle" aria-hidden="true" />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {product.guestParticipants.inWindow}
                  </p>
                  <p
                    data-testid="guest-retention-note"
                    className="text-xs text-text-subtle"
                  >
                    {product.guestParticipants.retentionNote}
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Weekly Active Users</span>
                    <Activity
                      className="h-3.5 w-3.5 text-text-subtle"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {product.weeklyActiveUsers}
                  </p>
                  <p className="text-xs text-text-subtle">
                    Signed-in users joined in last 7d
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Return Rate</span>
                    <RefreshCw
                      className="h-3.5 w-3.5 text-text-subtle"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {formatPct(product.returnRate.rate)}
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    {product.returnRate.label} ({product.returnRate.returnedCount} /{" "}
                    {product.returnRate.cohortSize})
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Completed Interviews</span>
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-text-subtle"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {product.completedInterviews.inWindow}
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    With scorecard (
                    {product.completedInterviews.endedWithoutScorecardInWindow} ended
                    without)
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
                    <span>Median Session Length</span>
                    <Clock className="h-3.5 w-3.5 text-text-subtle" aria-hidden="true" />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {formatDurationSec(product.sessionLengthMedianSec.medianSec)}
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    {product.sessionLengthMedianSec.sampleSize} ended interview(s)
                  </p>
                </article>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-xl border border-border-subtle bg-surface p-4 space-y-3 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-text-primary">
                      Daily Rooms Created
                    </h3>
                    <span className="text-xs text-text-subtle tabular-nums">
                      {product.roomsCreated.totalInWindow} total
                    </span>
                  </div>
                  <DailyRoomsChart daily={product.roomsCreated.daily} />
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3 min-w-0">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Feature Use ({metrics.window})
                  </h3>
                  <div className="space-y-2">
                    <FeatureUseRow label="Run Code" metric={product.featureUse.run} />
                    <FeatureUseRow
                      label="Submit Judge"
                      metric={product.featureUse.submit}
                    />
                    <FeatureUseRow
                      label="Session Replay"
                      metric={product.featureUse.replay}
                    />
                    <FeatureUseRow
                      label="Follow Mode"
                      metric={product.featureUse.follow}
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Engineering & Persisted Judge (PRD §20.2) */}
            <section aria-labelledby="judge-metrics-heading" className="space-y-4">
              <h2
                id="judge-metrics-heading"
                className="text-sm font-semibold uppercase tracking-[0.06em] text-text-secondary"
              >
                Persisted Judge & Submissions ({metrics.window})
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Run Success Rate</p>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {formatPct(judge.runSuccessRate)}
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    {judge.internalErrors} internal error(s)
                  </p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Judge Duration p95</p>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {formatMs(judge.durationP95Ms)}
                  </p>
                  <p className="text-xs text-text-subtle">Nearest-rank p95</p>
                </article>

                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Finished Submissions</p>
                  <p className="text-2xl font-semibold tabular-nums text-text-primary">
                    {judge.totalFinished}
                  </p>
                  <p className="text-xs text-text-subtle">Across all rooms</p>
                </article>
              </div>

              {judge.verdicts.length > 0 && (
                <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Verdict Distribution
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {judge.verdicts.map((v) => (
                      <span
                        key={v.verdict}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs text-text-primary tabular-nums"
                      >
                        <span className="font-medium">{v.verdict}:</span>
                        <span className="text-text-secondary">{v.count}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Section 3: Live Runtime Snapshot (OBS-5) */}
            <section aria-labelledby="live-metrics-heading" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="live-metrics-heading"
                  className="text-sm font-semibold uppercase tracking-[0.06em] text-text-secondary"
                >
                  Operational Runtime (OBS-5)
                </h2>
                <span
                  data-testid="live-snapshot-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-primary"
                    aria-hidden="true"
                  />
                  {live.label}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Uptime</p>
                  <p className="text-lg font-semibold tabular-nums text-text-primary">
                    {formatDurationSec(live.uptimeSec)}
                  </p>
                </article>
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Active Rooms / Conns</p>
                  <p className="text-lg font-semibold tabular-nums text-text-primary">
                    {live.activeRooms} / {live.activeSyncConnections} sync ·{" "}
                    {live.activeSocketConnections} ws
                  </p>
                </article>
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">Run Queue</p>
                  <p className="text-lg font-semibold tabular-nums text-text-primary">
                    {live.queue.active} active · {live.queue.waiting} wait
                  </p>
                </article>
                <article className="rounded-xl border border-border-subtle bg-surface p-4 space-y-1">
                  <p className="text-xs text-text-secondary">HTTP Status</p>
                  <p className="text-lg font-semibold tabular-nums text-text-primary">
                    {live.httpRequests.total} req
                  </p>
                  <p className="text-xs text-text-subtle tabular-nums">
                    4xx: {live.httpRequests.status4xx} · 5xx:{" "}
                    {live.httpRequests.status5xx} · 429:{" "}
                    {live.httpRequests.rateLimited429}
                  </p>
                </article>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    <Cpu className="h-4 w-4 text-text-subtle" aria-hidden="true" />
                    <span>Latency Summaries (p50 / p95)</span>
                  </div>
                  {[
                    ["Sync handling", live.syncHandlingMs],
                    ["Persistence flush", live.persistenceFlushMs],
                    ["Run duration", live.runDurationMs],
                    ["Submit duration", live.submitDurationMs],
                    ["Queue wait", live.queueWaitMs],
                  ].map(([label, summary]) => {
                    const s = summary as typeof live.syncHandlingMs;
                    return (
                      <div
                        key={label as string}
                        className="flex items-center justify-between gap-2 border-t border-border-subtle pt-1.5 first:border-t-0 first:pt-0"
                      >
                        <span className="text-text-secondary">{label as string}</span>
                        <span className="tabular-nums text-text-primary font-medium">
                          {formatMs(s.p50)} / {formatMs(s.p95)} (n={s.sampleSize})
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    <HardDrive className="h-4 w-4 text-text-subtle" aria-hidden="true" />
                    <span>Process & Host Memory</span>
                  </div>
                  {[
                    ["API RSS", formatMiB(live.processMemory.rssBytes)],
                    ["Heap used", formatMiB(live.processMemory.heapUsedBytes)],
                    ["Heap total", formatMiB(live.processMemory.heapTotalBytes)],
                    ["External", formatMiB(live.processMemory.externalBytes)],
                    [
                      "Host MemAvailable",
                      formatMiB(live.processMemory.memAvailableBytes),
                    ],
                  ].map(([k, v]) => (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-2 border-t border-border-subtle pt-1.5 first:border-t-0 first:pt-0"
                    >
                      <span className="text-text-secondary">{k}</span>
                      <span className="tabular-nums text-text-primary font-medium">
                        {v}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* External Tracking Strip */}
              <div className="rounded-xl border border-border-subtle bg-surface-subtle p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {[
                  { title: "Uptime", label: external.uptime.label },
                  { title: "Deploy Frequency", label: external.deployFrequency.label },
                  { title: "Test Health", label: external.testHealth.label },
                ].map((item) => (
                  <div key={item.title} className="flex items-start gap-2 min-w-0">
                    <ExternalLink
                      className="h-3.5 w-3.5 text-text-subtle shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-text-primary">{item.title}</p>
                      <p className="text-text-subtle">{item.label}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {/* Section 4: Compact SEC-7 User Status Panel */}
        <section
          aria-labelledby="user-status-heading"
          className="rounded-xl border border-border-subtle bg-surface p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2
                id="user-status-heading"
                className="text-sm font-semibold uppercase tracking-[0.06em] text-text-secondary inline-flex items-center gap-1.5"
              >
                <ShieldAlert className="h-4 w-4 text-text-subtle" aria-hidden="true" />
                <span>User Status (SEC-7)</span>
              </h2>
              <p className="mt-0.5 text-xs text-text-subtle">
                Disabling immediately purges sessions and closes active Socket.IO & Yjs
                connections.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial min-w-[180px]">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-subtle"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search user…"
                  aria-label="Search users"
                  data-testid="admin-users-search"
                  className="h-8 w-full rounded-lg border border-border-input bg-canvas pl-8 pr-2.5 text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div
                role="group"
                aria-label="Filter users by status"
                className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5"
              >
                {(["all", "active", "disabled"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={statusFilter === f}
                    onClick={() => setStatusFilter(f)}
                    className={cn(
                      "px-2.5 py-1 text-xs font-medium capitalize rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      statusFilter === f
                        ? "bg-primary text-primary-fg"
                        : "text-text-secondary hover:text-text-primary"
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {usersError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              {usersError}
            </div>
          )}

          {usersLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 rounded-lg" />
              <Skeleton className="h-10 rounded-lg" />
            </div>
          ) : users.length === 0 ? (
            <p className="text-xs text-text-subtle py-4 text-center">
              No matching users found.
            </p>
          ) : (
            <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border-subtle text-text-subtle">
                    <th className="py-2 pr-3 font-medium">Display Name</th>
                    <th className="py-2 px-3 font-medium">Provider</th>
                    <th className="py-2 px-3 font-medium">Role</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 pl-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {users.map((u) => {
                    const isSelf = u.id === user?.id;
                    return (
                      <tr key={u.id} data-testid={`admin-user-row-${u.id}`}>
                        <td className="py-2.5 pr-3 font-medium text-text-primary max-w-[180px] truncate">
                          {u.displayName}
                          {isSelf && (
                            <span className="ml-1.5 text-[11px] font-normal text-text-subtle">
                              (you)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 uppercase font-mono text-text-secondary">
                          {u.provider}
                        </td>
                        <td className="py-2.5 px-3 text-text-secondary">{u.role}</td>
                        <td className="py-2.5 px-3">
                          {u.disabled ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive-text">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Disabled
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              Active
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant={u.disabled ? "secondary" : "destructive"}
                            disabled={isSelf}
                            title={
                              isSelf
                                ? "Cannot disable your own account"
                                : u.disabled
                                  ? "Re-enable account"
                                  : "Disable account"
                            }
                            data-testid={`admin-user-toggle-${u.id}`}
                            onClick={() => {
                              setTargetUser(u);
                              setReasonInput("");
                            }}
                          >
                            {u.disabled ? "Enable" : "Disable"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {nextCursor && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={usersLoadingMore}
                onClick={() => void fetchUsers({ cursor: nextCursor, append: true })}
              >
                Load more
              </Button>
            </div>
          )}
        </section>

        {/* Confirmation Modal */}
        <Modal
          open={Boolean(targetUser)}
          onOpenChange={(open) => {
            if (!open && !updatingStatus) {
              setTargetUser(null);
              setReasonInput("");
            }
          }}
        >
          <ModalContent className="w-[calc(100vw-2rem)] max-w-md p-5 space-y-4">
            <ModalHeader>
              <ModalTitle>
                {targetUser?.disabled ? "Enable account?" : "Disable account?"}
              </ModalTitle>
              <ModalDescription>
                {targetUser?.disabled
                  ? `Re-enable ${targetUser.displayName} so they can sign in again.`
                  : `Disable ${targetUser?.displayName}? All active sessions, Socket.IO sockets, and Yjs editor connections will be revoked immediately.`}
              </ModalDescription>
            </ModalHeader>

            <div className="space-y-1.5">
              <label
                htmlFor="admin-status-reason"
                className="text-xs font-medium text-text-secondary"
              >
                Reason (optional, max 200 chars — not logged verbatim)
              </label>
              <input
                id="admin-status-reason"
                type="text"
                maxLength={200}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="e.g., policy violation"
                disabled={updatingStatus}
                className="h-9 w-full rounded-lg border border-border-input bg-canvas px-3 text-xs text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <ModalFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={updatingStatus}
                onClick={() => {
                  setTargetUser(null);
                  setReasonInput("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={targetUser?.disabled ? "primary" : "destructive"}
                isLoading={updatingStatus}
                data-testid="admin-user-confirm-button"
                onClick={() => void handleConfirmUserStatus()}
              >
                {targetUser?.disabled ? "Confirm Enable" : "Confirm Disable"}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      </div>
    </AuthenticatedShell>
  );
}
