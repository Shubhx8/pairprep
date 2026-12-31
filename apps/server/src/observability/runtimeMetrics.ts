import fs from "node:fs";

const RING_CAPACITY = 200;

export interface LatencySummary {
  count: number;
  p50: number | null;
  p95: number | null;
  sampleSize: number;
}

export const ALL_METRIC_VERDICTS = [
  "Accepted",
  "Wrong Answer",
  "Completed",
  "Executed",
  "Compile Error",
  "Runtime Error",
  "Time Limit",
  "Memory Limit",
  "Output Limit",
  "Internal Error",
] as const;

export type MetricVerdict = (typeof ALL_METRIC_VERDICTS)[number];
export type VerdictCounts = Record<MetricVerdict, number>;

const VERDICT_SET: ReadonlySet<string> = new Set(ALL_METRIC_VERDICTS);

export interface HttpRequestCounts {
  total: number;
  status4xx: number;
  status5xx: number;
  rateLimited429: number;
}

export interface ProcessMemoryStats {
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  memAvailableBytes: number | null;
}

export interface RuntimeGaugeProviders {
  getActiveRooms?: () => number;
  getActiveSyncConnections?: () => number;
  getActiveSocketConnections?: () => number;
  getQueueStats?: () => { active: number; waiting: number };
}

export interface RuntimeMetricsSnapshot {
  startedAtIso: string;
  uptimeSec: number;
  activeRooms: number;
  activeSyncConnections: number;
  activeSocketConnections: number;
  queue: { active: number; waiting: number };
  syncHandlingMs: LatencySummary;
  persistenceFlushMs: LatencySummary;
  runDurationMs: LatencySummary;
  submitDurationMs: LatencySummary;
  queueWaitMs: LatencySummary;
  verdicts: VerdictCounts;
  httpRequests: HttpRequestCounts;
  processMemory: ProcessMemoryStats;
}

class BoundedLatencyBuffer {
  private readonly samples = new Float64Array(RING_CAPACITY);
  private writeIndex = 0;
  private filled = 0;
  private totalCount = 0;

  record(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.samples[this.writeIndex] = ms;
    this.writeIndex = (this.writeIndex + 1) % RING_CAPACITY;
    if (this.filled < RING_CAPACITY) {
      this.filled += 1;
    }
    this.totalCount += 1;
  }

  summary(): LatencySummary {
    if (this.filled === 0) {
      return { count: this.totalCount, p50: null, p95: null, sampleSize: 0 };
    }
    const copy = new Float64Array(this.samples.subarray(0, this.filled)).sort();
    const pick = (pct: number): number => {
      const idx = Math.max(
        0,
        Math.min(copy.length - 1, Math.ceil((pct / 100) * copy.length) - 1)
      );
      return Math.round(copy[idx]! * 100) / 100;
    };
    return {
      count: this.totalCount,
      p50: pick(50),
      p95: pick(95),
      sampleSize: this.filled,
    };
  }

  reset(): void {
    this.samples.fill(0);
    this.writeIndex = 0;
    this.filled = 0;
    this.totalCount = 0;
  }
}

function createZeroVerdictCounts(): VerdictCounts {
  return {
    Accepted: 0,
    "Wrong Answer": 0,
    Completed: 0,
    Executed: 0,
    "Compile Error": 0,
    "Runtime Error": 0,
    "Time Limit": 0,
    "Memory Limit": 0,
    "Output Limit": 0,
    "Internal Error": 0,
  };
}

let startedAtMs = Date.now();
let startedAtIso = new Date(startedAtMs).toISOString();

const syncHandlingBuffer = new BoundedLatencyBuffer();
const persistenceFlushBuffer = new BoundedLatencyBuffer();
const runDurationBuffer = new BoundedLatencyBuffer();
const submitDurationBuffer = new BoundedLatencyBuffer();
const queueWaitBuffer = new BoundedLatencyBuffer();

let verdictCounts: VerdictCounts = createZeroVerdictCounts();
let httpCounts: HttpRequestCounts = {
  total: 0,
  status4xx: 0,
  status5xx: 0,
  rateLimited429: 0,
};

let gaugeProviders: RuntimeGaugeProviders = {};

/**
 * Registers lazy live-gauge callbacks from server subsystems once during bootstrap.
 * Keeps runtimeMetrics.ts a pure leaf module with zero circular ESM imports.
 */
export function registerRuntimeGaugeProviders(providers: RuntimeGaugeProviders): void {
  gaugeProviders = { ...providers };
}

export function recordSyncHandlingMs(ms: number): void {
  syncHandlingBuffer.record(ms);
}

export function recordPersistenceFlushMs(ms: number): void {
  persistenceFlushBuffer.record(ms);
}

export function recordRunDurationMs(ms: number): void {
  runDurationBuffer.record(ms);
}

export function recordSubmitDurationMs(ms: number): void {
  submitDurationBuffer.record(ms);
}

export function recordQueueWaitMs(ms: number): void {
  queueWaitBuffer.record(ms);
}

export function recordVerdict(raw: string): void {
  if (!VERDICT_SET.has(raw)) return;
  const key = raw as MetricVerdict;
  verdictCounts[key] += 1;
}

export function recordHttpRequest(statusCode: number): void {
  if (!Number.isFinite(statusCode)) return;
  httpCounts.total += 1;
  if (statusCode === 429) {
    httpCounts.rateLimited429 += 1;
  }
  if (statusCode >= 500) {
    httpCounts.status5xx += 1;
  } else if (statusCode >= 400) {
    httpCounts.status4xx += 1;
  }
}

export function parseMemAvailableBytesFromProcMeminfo(raw: string): number | null {
  const match = raw.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
  if (!match || !match[1]) return null;
  const kb = Number(match[1]);
  if (!Number.isFinite(kb) || kb < 0) return null;
  return kb * 1024;
}

function readMemAvailableBytes(): number | null {
  if (process.platform !== "linux") return null;
  try {
    const raw = fs.readFileSync("/proc/meminfo", "utf8");
    return parseMemAvailableBytesFromProcMeminfo(raw);
  } catch {
    return null;
  }
}

function safeGaugeNumber(fn: (() => number) | undefined): number {
  if (!fn) return 0;
  try {
    const v = fn();
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}

function safeQueueStats(): { active: number; waiting: number } {
  if (!gaugeProviders.getQueueStats) return { active: 0, waiting: 0 };
  try {
    const q = gaugeProviders.getQueueStats();
    return {
      active: Number.isFinite(q.active) && q.active >= 0 ? q.active : 0,
      waiting: Number.isFinite(q.waiting) && q.waiting >= 0 ? q.waiting : 0,
    };
  } catch {
    return { active: 0, waiting: 0 };
  }
}

/**
 * Returns an operational snapshot since container boot (internal only in T29;
 * exposed behind owner-admin auth in T31).
 */
export function getRuntimeMetricsSnapshot(): RuntimeMetricsSnapshot {
  const mem = process.memoryUsage();
  return {
    startedAtIso,
    uptimeSec: Math.round(((Date.now() - startedAtMs) / 1000) * 100) / 100,
    activeRooms: safeGaugeNumber(gaugeProviders.getActiveRooms),
    activeSyncConnections: safeGaugeNumber(gaugeProviders.getActiveSyncConnections),
    activeSocketConnections: safeGaugeNumber(gaugeProviders.getActiveSocketConnections),
    queue: safeQueueStats(),
    syncHandlingMs: syncHandlingBuffer.summary(),
    persistenceFlushMs: persistenceFlushBuffer.summary(),
    runDurationMs: runDurationBuffer.summary(),
    submitDurationMs: submitDurationBuffer.summary(),
    queueWaitMs: queueWaitBuffer.summary(),
    verdicts: { ...verdictCounts },
    httpRequests: { ...httpCounts },
    processMemory: {
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
      memAvailableBytes: readMemAvailableBytes(),
    },
  };
}

/**
 * Resets samples and counters for unit test isolation.
 * Preserves registered gauge providers by default so server tests are not broken.
 */
export function resetRuntimeMetricsForTests(opts?: { clearProviders?: boolean }): void {
  startedAtMs = Date.now();
  startedAtIso = new Date(startedAtMs).toISOString();
  syncHandlingBuffer.reset();
  persistenceFlushBuffer.reset();
  runDurationBuffer.reset();
  submitDurationBuffer.reset();
  queueWaitBuffer.reset();
  verdictCounts = createZeroVerdictCounts();
  httpCounts = {
    total: 0,
    status4xx: 0,
    status5xx: 0,
    rateLimited429: 0,
  };
  if (opts?.clearProviders) {
    gaugeProviders = {};
  }
}
