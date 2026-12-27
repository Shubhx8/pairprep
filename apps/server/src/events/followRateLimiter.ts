export interface FollowRateLimiterOptions {
  windowMs?: number;
  userMax?: number;
  ipMax?: number;
  maxEntries?: number;
}

export interface FollowRateLimitResult {
  allowed: boolean;
  retryAfter?: number;
  reason?: "user_limit" | "ip_limit";
}

/**
 * Bounded sliding-window rate limiter for inbound `follow:start` / `follow:stop` events.
 * Defaults to 10 events per user per 10 seconds (60 per IP for campus NAT).
 */
export class FollowRateLimiter {
  private readonly windowMs: number;
  private readonly userMax: number;
  private readonly ipMax: number;
  private readonly maxEntries: number;
  private readonly userTimestamps = new Map<string, number[]>();
  private readonly ipTimestamps = new Map<string, number[]>();

  constructor(options: FollowRateLimiterOptions = {}) {
    this.windowMs = options.windowMs ?? 10_000;
    this.userMax = options.userMax ?? (process.env["PAIRPREP_E2E"] === "1" ? 100 : 10);
    this.ipMax = options.ipMax ?? (process.env["PAIRPREP_E2E"] === "1" ? 500 : 60);
    this.maxEntries = options.maxEntries ?? 10_000;
  }

  private pruneTimestamps(timestamps: number[], now: number): number[] {
    return timestamps.filter((ts) => now - ts < this.windowMs);
  }

  public consume(
    userId: string,
    ip: string,
    now: number = Date.now()
  ): FollowRateLimitResult {
    const cleanUserId = userId.trim();
    const cleanIp = ip.trim() || "unknown";

    const userHistory = this.pruneTimestamps(
      this.userTimestamps.get(cleanUserId) ?? [],
      now
    );
    if (userHistory.length >= this.userMax) {
      const oldest = userHistory[0] ?? now;
      return {
        allowed: false,
        retryAfter: Math.ceil(Math.max(100, this.windowMs - (now - oldest)) / 1000),
        reason: "user_limit",
      };
    }

    const ipHistory = this.pruneTimestamps(this.ipTimestamps.get(cleanIp) ?? [], now);
    if (ipHistory.length >= this.ipMax) {
      const oldest = ipHistory[0] ?? now;
      return {
        allowed: false,
        retryAfter: Math.ceil(Math.max(100, this.windowMs - (now - oldest)) / 1000),
        reason: "ip_limit",
      };
    }

    if (
      !this.userTimestamps.has(cleanUserId) &&
      this.userTimestamps.size >= this.maxEntries
    ) {
      this.pruneAll(now);
      if (this.userTimestamps.size >= this.maxEntries) {
        const firstKey = this.userTimestamps.keys().next().value;
        if (firstKey !== undefined) this.userTimestamps.delete(firstKey);
      }
    }

    if (!this.ipTimestamps.has(cleanIp) && this.ipTimestamps.size >= this.maxEntries) {
      this.pruneAll(now);
      if (this.ipTimestamps.size >= this.maxEntries) {
        const firstKey = this.ipTimestamps.keys().next().value;
        if (firstKey !== undefined) this.ipTimestamps.delete(firstKey);
      }
    }

    userHistory.push(now);
    this.userTimestamps.set(cleanUserId, userHistory);

    ipHistory.push(now);
    this.ipTimestamps.set(cleanIp, ipHistory);

    return { allowed: true };
  }

  public pruneAll(now: number = Date.now()): void {
    for (const [key, history] of this.userTimestamps.entries()) {
      const valid = this.pruneTimestamps(history, now);
      if (valid.length === 0) this.userTimestamps.delete(key);
      else this.userTimestamps.set(key, valid);
    }

    for (const [key, history] of this.ipTimestamps.entries()) {
      const valid = this.pruneTimestamps(history, now);
      if (valid.length === 0) this.ipTimestamps.delete(key);
      else this.ipTimestamps.set(key, valid);
    }
  }

  public reset(): void {
    this.userTimestamps.clear();
    this.ipTimestamps.clear();
  }
}

export const followRateLimiter = new FollowRateLimiter();

export const followStopRateLimiter = new FollowRateLimiter({
  userMax: process.env["PAIRPREP_E2E"] === "1" ? 300 : 30,
  ipMax: process.env["PAIRPREP_E2E"] === "1" ? 1500 : 180,
});
