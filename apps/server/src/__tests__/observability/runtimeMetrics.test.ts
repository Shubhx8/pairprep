import { describe, it, expect, beforeEach } from "vitest";
import {
  getRuntimeMetricsSnapshot,
  parseMemAvailableBytesFromProcMeminfo,
  recordHttpRequest,
  recordPersistenceFlushMs,
  recordQueueWaitMs,
  recordRunDurationMs,
  recordSubmitDurationMs,
  recordSyncHandlingMs,
  recordVerdict,
  registerRuntimeGaugeProviders,
  resetRuntimeMetricsForTests,
} from "../../observability/runtimeMetrics.js";

describe("OBS-5 — Bounded In-Process Runtime Metrics", () => {
  beforeEach(() => {
    resetRuntimeMetricsForTests({ clearProviders: true });
  });

  it("returns null percentiles when empty and computes exact nearest-rank p50/p95 on partial fills", () => {
    const empty = getRuntimeMetricsSnapshot();
    expect(empty.syncHandlingMs).toEqual({
      count: 0,
      p50: null,
      p95: null,
      sampleSize: 0,
    });

    for (let i = 1; i <= 20; i++) {
      recordSyncHandlingMs(i * 10);
    }
    const partial = getRuntimeMetricsSnapshot();
    expect(partial.syncHandlingMs.count).toBe(20);
    expect(partial.syncHandlingMs.sampleSize).toBe(20);
    expect(partial.syncHandlingMs.p50).toBe(100);
    expect(partial.syncHandlingMs.p95).toBe(190);
  });

  it("bounds ring buffer to 200 samples on wrap-around and ignores negative/NaN inputs", () => {
    recordRunDurationMs(-5);
    recordRunDurationMs(Number.NaN);
    recordRunDurationMs(Number.POSITIVE_INFINITY);
    expect(getRuntimeMetricsSnapshot().runDurationMs.count).toBe(0);

    for (let i = 1; i <= 10_000; i++) {
      recordRunDurationMs(i);
    }
    const snap = getRuntimeMetricsSnapshot();
    expect(snap.runDurationMs.count).toBe(10_000);
    expect(snap.runDurationMs.sampleSize).toBe(200);
    // Most recent 200 values are 9801..10000
    expect(snap.runDurationMs.p50).toBe(9900);
    expect(snap.runDurationMs.p95).toBe(9990);

    recordPersistenceFlushMs(12.34);
    recordSubmitDurationMs(22.5);
    recordQueueWaitMs(5.1);
    const s2 = getRuntimeMetricsSnapshot();
    expect(s2.persistenceFlushMs.p50).toBe(12.34);
    expect(s2.submitDurationMs.p50).toBe(22.5);
    expect(s2.queueWaitMs.p50).toBe(5.1);
  });

  it("tracks closed 10-verdict enum map and HTTP status counters", () => {
    recordVerdict("Accepted");
    recordVerdict("Completed");
    recordVerdict("Executed");
    recordVerdict("ARBITRARY_USER_INPUT_KEY");
    recordHttpRequest(200);
    recordHttpRequest(404);
    recordHttpRequest(429);
    recordHttpRequest(503);

    const snap = getRuntimeMetricsSnapshot();
    expect(snap.verdicts.Accepted).toBe(1);
    expect(snap.verdicts.Completed).toBe(1);
    expect(snap.verdicts.Executed).toBe(1);
    expect(Object.keys(snap.verdicts)).toHaveLength(10);
    expect(snap.httpRequests).toEqual({
      total: 4,
      status4xx: 2,
      status5xx: 1,
      rateLimited429: 1,
    });
  });

  it("preserves registered gauge providers across default reset unless clearProviders: true", () => {
    registerRuntimeGaugeProviders({
      getActiveRooms: () => 4,
      getActiveSyncConnections: () => 9,
      getActiveSocketConnections: () => 7,
      getQueueStats: () => ({ active: 1, waiting: 2 }),
    });
    recordVerdict("Accepted");

    resetRuntimeMetricsForTests();
    const afterDefault = getRuntimeMetricsSnapshot();
    expect(afterDefault.verdicts.Accepted).toBe(0);
    expect(afterDefault.activeRooms).toBe(4);
    expect(afterDefault.activeSyncConnections).toBe(9);
    expect(afterDefault.activeSocketConnections).toBe(7);
    expect(afterDefault.queue).toEqual({ active: 1, waiting: 2 });

    resetRuntimeMetricsForTests({ clearProviders: true });
    const afterClear = getRuntimeMetricsSnapshot();
    expect(afterClear.activeRooms).toBe(0);
    expect(afterClear.queue).toEqual({ active: 0, waiting: 0 });
  });

  it("parses Linux /proc/meminfo MemAvailable cleanly", () => {
    const sample = "MemTotal:         912384 kB\nMemAvailable:     389120 kB\n";
    expect(parseMemAvailableBytesFromProcMeminfo(sample)).toBe(389120 * 1024);
    expect(parseMemAvailableBytesFromProcMeminfo("no match here")).toBeNull();
  });
});
