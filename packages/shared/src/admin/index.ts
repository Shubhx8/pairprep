/**
 * Zero-Zod shared contracts for PairPrep Owner-Admin APIs (SEC-7 & MET-1).
 * Safe to import from browser bundles without pulling Zod into client chunks.
 */

export type MetricsWindow = "7d" | "30d";

export interface DailyRoomBucket {
  date: string; // YYYY-MM-DD (UTC)
  practice: number;
  interview: number;
}

export interface FeatureUseMetric {
  activeRoomsWithFeature: number;
  totalRoomsInWindow: number;
  share: number | null; // 0..1, or null when denominator === 0 or untracked
  tracked: boolean; // false => UI renders "Not tracked yet"
}

export interface VerdictDistributionEntry {
  verdict: string;
  count: number;
}

export interface AdminLatencySummary {
  count: number;
  p50: number | null;
  p95: number | null;
  sampleSize: number;
}

export interface AdminLiveSnapshot {
  label: "Live since last restart";
  startedAtIso: string;
  uptimeSec: number;
  activeRooms: number;
  activeSyncConnections: number;
  activeSocketConnections: number;
  queue: { active: number; waiting: number };
  syncHandlingMs: AdminLatencySummary;
  persistenceFlushMs: AdminLatencySummary;
  runDurationMs: AdminLatencySummary;
  submitDurationMs: AdminLatencySummary;
  queueWaitMs: AdminLatencySummary;
  verdicts: Record<string, number>;
  httpRequests: {
    total: number;
    status4xx: number;
    status5xx: number;
    rateLimited429: number;
  };
  processMemory: {
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
    memAvailableBytes: number | null;
  };
}

export interface AdminMetricsResponse {
  window: MetricsWindow;
  generatedAtIso: string;
  sinceIso: string;
  untilIso: string;
  cacheHit: boolean;
  product: {
    registeredUsers: { total: number; newInWindow: number };
    guestParticipants: {
      inWindow: number;
      retentionNote: string;
    };
    roomsCreated: {
      totalInWindow: number;
      practiceInWindow: number;
      interviewInWindow: number;
      daily: DailyRoomBucket[];
    };
    completedInterviews: {
      inWindow: number;
      endedWithoutScorecardInWindow: number;
    };
    weeklyActiveUsers: number;
    returnRate: {
      cohortSize: number;
      returnedCount: number;
      rate: number | null;
      label: "Window-cohort 7d return rate";
    };
    sessionLengthMedianSec: {
      sampleSize: number;
      medianSec: number | null;
    };
    featureUse: {
      run: FeatureUseMetric;
      submit: FeatureUseMetric;
      replay: FeatureUseMetric;
      follow: FeatureUseMetric;
    };
  };
  engineering: {
    persistedJudge: {
      totalFinished: number;
      internalErrors: number;
      runSuccessRate: number | null;
      durationP95Ms: number | null;
      verdicts: VerdictDistributionEntry[];
    };
    liveSnapshot: AdminLiveSnapshot;
    externalSources: {
      uptime: { trackedExternally: true; label: string };
      deployFrequency: { trackedExternally: true; label: string };
      testHealth: { trackedExternally: true; label: string };
    };
  };
}

export interface AdminUserSummary {
  id: string;
  provider: "google" | "github";
  displayName: string;
  role: "user" | "owner-admin";
  disabled: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface AdminUsersListResponse {
  items: AdminUserSummary[];
  nextCursor: string | null;
}

export interface UpdateUserStatusResponse {
  user: {
    id: string;
    displayName: string;
    role: "user" | "owner-admin";
    disabled: boolean;
  };
  revoked: {
    sessionsPurged: number;
    socketsDisconnected: number;
    syncConnectionsClosed: number;
  };
}
