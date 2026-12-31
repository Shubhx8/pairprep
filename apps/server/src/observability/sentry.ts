import crypto from "node:crypto";
import { config } from "../config.js";
import { resolveAppVersion } from "../version.js";
import {
  SENSITIVE_LEAF_KEYS,
  hashActorIdForLog,
  scrubSensitiveText,
} from "../middleware/logger.js";

const MAX_IN_FLIGHT = 20;
const MAX_DEDUPE_KEYS = 100;
const SERVER_DEDUPE_TTL_MS = 60_000;
const MIN_COOLDOWN_MS = 1_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
const DEFAULT_429_COOLDOWN_MS = 60_000;
const MAX_STACK_FRAMES = 50;
const FETCH_TIMEOUT_MS = 2_000;

const SENSITIVE_KEY_SET: ReadonlySet<string> = new Set([
  ...SENSITIVE_LEAF_KEYS.map((k) => k.toLowerCase()),
  "message",
  "body",
  "doc",
  "errors",
  "keyvalue",
  "config",
  "request",
  "response",
  "cause",
  "username",
  "ip_address",
  "cookies",
  "query_string",
]);

const ALLOWLISTED_REQUEST_HEADERS = new Set(["user-agent", "x-request-id"]);

export interface ParsedSentryDsn {
  readonly publicKey: string;
  readonly projectId: string;
  readonly envelopeUrl: string;
  readonly authHeader: string;
}

export interface SentryStackFrame {
  filename: string;
  abs_path: string;
  function: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

export interface SentryRequestContext {
  method?: string;
  url?: string;
  headers?: Record<string, string | undefined>;
}

export interface SentryCaptureContext {
  requestId?: string;
  route?: string;
  userIdHash?: string;
  roomId?: string;
  source?: string;
  level?: "error" | "fatal";
  request?: SentryRequestContext;
  tags?: Record<string, string | undefined>;
  extra?: Record<string, unknown>;
}

export interface ClientRelayEventInput {
  kind: "error" | "unhandledrejection" | "react_boundary";
  name: string;
  message: string;
  stack?: string;
  route?: string;
  componentStack?: string;
  userIdHash?: string;
}

export type SentryTransportFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  }
) => Promise<Response>;

let parsedDsn: ParsedSentryDsn | null = null;
let initialized = false;
let cooldownUntilMs = 0;
let transportOverride: SentryTransportFn | null = null;
const inFlight = new Set<Promise<void>>();
const serverDedupeMap = new Map<string, number>();

/**
 * Parses a Sentry DSN with optional port and path prefix.
 * Enforces HTTPS in production; returns null silently on invalid input.
 */
export function parseSentryDsn(
  raw: string | undefined,
  nodeEnv: string = config.NODE_ENV
): ParsedSentryDsn | null {
  if (!raw || !raw.trim()) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (nodeEnv === "production") {
    if (u.protocol !== "https:") return null;
  } else if (u.protocol !== "https:" && u.protocol !== "http:") {
    return null;
  }

  const publicKey = u.username.trim();
  if (!publicKey || !/^[A-Za-z0-9]+$/.test(publicKey)) return null;

  const segments = u.pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const projectId = segments.pop()!;
  if (!/^\d+$/.test(projectId)) return null;

  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  const origin = `${u.protocol}//${u.host}`;
  return {
    publicKey,
    projectId,
    envelopeUrl: `${origin}${prefix}/api/${projectId}/envelope/`,
    authHeader: `Sentry sentry_version=7, sentry_client=pairprep-sentry/1.0.0, sentry_key=${publicKey}`,
  };
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Parses V8/Node/Chrome and Firefox/Safari stack traces into Sentry frames,
 * ordered oldest-first (innermost-last) with scrubbed paths.
 */
export function parseStackFrames(stack: string | undefined): SentryStackFrame[] {
  if (!stack || typeof stack !== "string") return [];
  const frames: SentryStackFrame[] = [];
  const lines = stack.split(/\r?\n/);

  for (const rawLine of lines) {
    if (frames.length >= MAX_STACK_FRAMES) break;
    const line = rawLine.trim();
    if (!line) continue;

    let fnName = "<anonymous>";
    let fileRaw: string | undefined;
    let lineRaw: string | undefined;
    let colRaw: string | undefined;

    // V8 / Node / Chrome: "at [async ]func (file:line:col)"
    let m = line.match(/^at\s+(?:async\s+)?(.+?)\s+\((.+?)(?::(\d+))?(?::(\d+))?\)$/);
    if (m) {
      fnName = (m[1] || "<anonymous>").trim();
      fileRaw = m[2];
      lineRaw = m[3];
      colRaw = m[4];
    } else {
      // V8 / Node / Chrome: "at file:line:col"
      m = line.match(/^at\s+(.+?)(?::(\d+))?(?::(\d+))?$/);
      if (
        m &&
        m[1] &&
        (m[1].includes("/") || m[1].includes("\\") || m[1].includes(":"))
      ) {
        fileRaw = m[1];
        lineRaw = m[2];
        colRaw = m[3];
      } else {
        // Firefox / Safari: "func@file:line:col" or "@file:line:col"
        m = line.match(/^([^@]*)@(.+?)(?::(\d+))?(?::(\d+))?$/);
        if (m) {
          fnName = (m[1] || "<anonymous>").trim();
          fileRaw = m[2];
          lineRaw = m[3];
          colRaw = m[4];
        }
      }
    }

    if (!fileRaw) continue;
    const scrubbedFile = scrubSensitiveText(fileRaw).slice(0, 300);
    const frame: SentryStackFrame = {
      filename: scrubbedFile,
      abs_path: scrubbedFile,
      function: scrubSensitiveText(fnName).slice(0, 160),
      in_app: !/node_modules|node:internal/.test(scrubbedFile),
    };
    const lineno = parsePositiveInt(lineRaw);
    const colno = parsePositiveInt(colRaw);
    if (lineno !== undefined) frame.lineno = lineno;
    if (colno !== undefined) frame.colno = colno;
    frames.push(frame);
  }

  return frames.reverse();
}

function scrubValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return scrubSensitiveText(value).slice(0, 1000);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (depth >= 4 || typeof value !== "object") {
    return "[TRUNCATED]";
  }
  if (seen.has(value as object)) {
    return "[CIRCULAR]";
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubValue(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_SET.has(k.toLowerCase())) continue;
    out[k] = scrubValue(v, depth + 1, seen);
  }
  return out;
}

/**
 * Scrubs an outbound Sentry event payload defensively before serialization.
 */
export function scrubSentryEvent(
  event: Record<string, unknown>
): Record<string, unknown> {
  const seen = new WeakSet<object>();
  const cleaned: Record<string, unknown> = { ...event };

  if (cleaned["request"] && typeof cleaned["request"] === "object") {
    const req = cleaned["request"] as Record<string, unknown>;
    const safeReq: Record<string, unknown> = {};
    if (typeof req["method"] === "string") safeReq["method"] = req["method"];
    if (typeof req["url"] === "string") {
      const noQuery = req["url"].split("?")[0]?.split("#")[0] ?? "";
      safeReq["url"] = scrubSensitiveText(noQuery).slice(0, 300);
    }
    if (req["headers"] && typeof req["headers"] === "object") {
      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req["headers"] as Record<string, unknown>)) {
        if (ALLOWLISTED_REQUEST_HEADERS.has(k.toLowerCase()) && typeof v === "string") {
          safeHeaders[k.toLowerCase()] = scrubSensitiveText(v).slice(0, 200);
        }
      }
      if (Object.keys(safeHeaders).length > 0) {
        safeReq["headers"] = safeHeaders;
      }
    }
    cleaned["request"] = safeReq;
  }

  if (cleaned["user"] && typeof cleaned["user"] === "object") {
    const rawUser = cleaned["user"] as Record<string, unknown>;
    const rawId = typeof rawUser["id"] === "string" ? rawUser["id"] : undefined;
    const hashed = rawId && rawId.startsWith("u_") ? rawId : hashActorIdForLog(rawId);
    if (hashed) {
      cleaned["user"] = { id: hashed };
    } else {
      delete cleaned["user"];
    }
  }

  if (cleaned["tags"] && typeof cleaned["tags"] === "object") {
    const safeTags: Record<string, string> = {};
    for (const [k, v] of Object.entries(cleaned["tags"] as Record<string, unknown>)) {
      if (SENSITIVE_KEY_SET.has(k.toLowerCase())) continue;
      if (typeof v === "string" && v.length > 0) {
        safeTags[k] = scrubSensitiveText(v).slice(0, 200);
      }
    }
    cleaned["tags"] = safeTags;
  }

  if (cleaned["extra"] && typeof cleaned["extra"] === "object") {
    cleaned["extra"] = scrubValue(cleaned["extra"], 0, seen);
  }
  if (cleaned["contexts"] && typeof cleaned["contexts"] === "object") {
    cleaned["contexts"] = scrubValue(cleaned["contexts"], 0, seen);
  }

  if (cleaned["exception"] && typeof cleaned["exception"] === "object") {
    const exObj = cleaned["exception"] as { values?: unknown };
    if (Array.isArray(exObj.values)) {
      cleaned["exception"] = {
        values: exObj.values.map((entry) => {
          if (!entry || typeof entry !== "object") return entry;
          const ev = entry as Record<string, unknown>;
          const next: Record<string, unknown> = {
            type:
              typeof ev["type"] === "string"
                ? scrubSensitiveText(ev["type"]).slice(0, 120)
                : "Error",
            value:
              typeof ev["value"] === "string"
                ? scrubSensitiveText(ev["value"]).slice(0, 500)
                : "",
          };
          const st = ev["stacktrace"] as { frames?: unknown } | undefined;
          if (st && Array.isArray(st.frames) && st.frames.length > 0) {
            next["stacktrace"] = {
              frames: st.frames.map((rawFrame) => {
                const f = rawFrame as SentryStackFrame;
                const cleanFrame: SentryStackFrame = {
                  filename: scrubSensitiveText(String(f.filename ?? "")).slice(0, 300),
                  abs_path: scrubSensitiveText(String(f.abs_path ?? "")).slice(0, 300),
                  function: scrubSensitiveText(String(f.function ?? "<anonymous>")).slice(
                    0,
                    160
                  ),
                };
                if (typeof f.in_app === "boolean") cleanFrame.in_app = f.in_app;
                if (Number.isInteger(f.lineno) && (f.lineno as number) > 0) {
                  cleanFrame.lineno = f.lineno;
                }
                if (Number.isInteger(f.colno) && (f.colno as number) > 0) {
                  cleanFrame.colno = f.colno;
                }
                return cleanFrame;
              }),
            };
          }
          return next;
        }),
      };
    }
  }

  return cleaned;
}

/**
 * Category-aware parser for Sentry `X-Sentry-Rate-Limits` headers
 * (`retryAfter:categories:scope`, comma-separated). Applies cooldown ONLY when
 * categories is empty (`""`) or contains `"error"` (semicolon-separated).
 */
export function parseSentryRateLimitCooldownMs(
  rateLimitsHeader: string | null,
  retryAfterHeader: string | null,
  status: number
): number | null {
  let maxSeconds = 0;

  if (rateLimitsHeader) {
    for (const part of rateLimitsHeader.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const fields = trimmed.split(":");
      const retrySec = Number(fields[0]?.trim());
      if (!Number.isFinite(retrySec) || retrySec <= 0) continue;
      const categoriesRaw = (fields[1] ?? "").trim();
      const categories = categoriesRaw
        ? categoriesRaw
            .split(";")
            .map((c) => c.trim().toLowerCase())
            .filter(Boolean)
        : [];
      if (categories.length === 0 || categories.includes("error")) {
        if (retrySec > maxSeconds) maxSeconds = retrySec;
      }
    }
  }

  if (maxSeconds > 0) {
    return Math.min(
      MAX_COOLDOWN_MS,
      Math.max(MIN_COOLDOWN_MS, Math.round(maxSeconds * 1000))
    );
  }

  if (status === 429) {
    const retrySec = Number(retryAfterHeader?.trim());
    if (Number.isFinite(retrySec) && retrySec > 0) {
      return Math.min(
        MAX_COOLDOWN_MS,
        Math.max(MIN_COOLDOWN_MS, Math.round(retrySec * 1000))
      );
    }
    return DEFAULT_429_COOLDOWN_MS;
  }

  return null;
}

/**
 * Builds the exact 3-line NDJSON Sentry v7 Envelope string using UTF-8 byte length.
 */
export function buildSentryEnvelope(
  eventPayload: Record<string, unknown>,
  nowIso: string = new Date().toISOString()
): { eventId: string; body: string } {
  const eventId =
    typeof eventPayload["event_id"] === "string" &&
    /^[0-9a-f]{32}$/.test(eventPayload["event_id"])
      ? eventPayload["event_id"]
      : crypto.randomBytes(16).toString("hex");

  const finalPayload = { ...eventPayload, event_id: eventId };
  const payloadJson = JSON.stringify(finalPayload);
  const envelopeHeader = JSON.stringify({ event_id: eventId, sent_at: nowIso });
  const itemHeader = JSON.stringify({
    type: "event",
    content_type: "application/json",
    length: Buffer.byteLength(payloadJson, "utf8"),
  });

  return {
    eventId,
    body: `${envelopeHeader}\n${itemHeader}\n${payloadJson}`,
  };
}

function shouldDedupeServerEvent(key: string, nowMs: number): boolean {
  for (const [k, expiresAt] of serverDedupeMap.entries()) {
    if (expiresAt <= nowMs) serverDedupeMap.delete(k);
  }
  const existingExpiry = serverDedupeMap.get(key);
  if (existingExpiry !== undefined && existingExpiry > nowMs) {
    return true;
  }
  if (serverDedupeMap.size >= MAX_DEDUPE_KEYS) {
    const oldestKey = serverDedupeMap.keys().next().value;
    if (oldestKey !== undefined) serverDedupeMap.delete(oldestKey);
  }
  serverDedupeMap.set(key, nowMs + SERVER_DEDUPE_TTL_MS);
  return false;
}

function enqueueEnvelopeSend(eventPayload: Record<string, unknown>): void {
  const dsn = parsedDsn;
  if (!dsn) return;
  const nowMs = Date.now();
  if (nowMs < cooldownUntilMs) return;
  if (inFlight.size >= MAX_IN_FLIGHT) return;

  const scrubbed = scrubSentryEvent(eventPayload);
  const { body } = buildSentryEnvelope(scrubbed);
  const sendFn: SentryTransportFn =
    transportOverride ?? ((url, init) => fetch(url, init));

  const task: Promise<void> = (async () => {
    try {
      const res = await sendFn(dsn.envelopeUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-sentry-envelope",
          "X-Sentry-Auth": dsn.authHeader,
        },
        body,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const cooldownMs = parseSentryRateLimitCooldownMs(
        res.headers.get("x-sentry-rate-limits"),
        res.headers.get("retry-after"),
        res.status
      );
      if (cooldownMs !== null) {
        cooldownUntilMs = Math.max(cooldownUntilMs, Date.now() + cooldownMs);
      }
      await res.body?.cancel().catch(() => {});
    } catch {
      // Never crash or log recursively if Sentry is unreachable or times out
    }
  })().finally(() => {
    inFlight.delete(task);
  });

  inFlight.add(task);
}

/**
 * Initializes the zero-dependency Sentry v7 Envelope sender if SENTRY_DSN is valid.
 * Safe no-op when unset or blank.
 */
export function initSentry(rawDsn?: string, nodeEnv?: string): boolean {
  const candidate = rawDsn !== undefined ? rawDsn : config.SENTRY_DSN;
  parsedDsn = parseSentryDsn(candidate, nodeEnv ?? config.NODE_ENV);
  initialized = parsedDsn !== null;
  return initialized;
}

export function isSentryEnabled(): boolean {
  return parsedDsn !== null;
}

export function captureServerException(
  err: unknown,
  ctx: SentryCaptureContext = {}
): void {
  try {
    if (!parsedDsn) return;
    const isErr = err instanceof Error;
    const exType = isErr ? err.name || "Error" : "NonErrorException";
    const exValue = isErr
      ? scrubSensitiveText(String(err.message || exType))
      : scrubSensitiveText(String(err ?? "Unknown error"));
    const route = ctx.route ? scrubSensitiveText(ctx.route).slice(0, 200) : "unknown";

    const dedupeKey = `${exType}|${exValue.slice(0, 120)}|${route}`;
    if (shouldDedupeServerEvent(dedupeKey, Date.now())) {
      return;
    }

    const frames = isErr ? parseStackFrames(err.stack) : [];
    const payload: Record<string, unknown> = {
      timestamp: Date.now() / 1000,
      platform: "node",
      level: ctx.level ?? "error",
      environment: config.NODE_ENV,
      release: config.GIT_SHA?.trim() || resolveAppVersion(),
      sdk: { name: "pairprep-sentry", version: "1.0.0" },
      exception: {
        values: [
          {
            type: exType,
            value: exValue,
            ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
          },
        ],
      },
      tags: {
        source: ctx.source ?? "server",
        route,
        ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
        ...(ctx.roomId ? { roomId: ctx.roomId } : {}),
        ...(ctx.tags ?? {}),
      },
      ...(ctx.userIdHash ? { user: { id: ctx.userIdHash } } : {}),
      ...(ctx.request ? { request: ctx.request } : {}),
      ...(ctx.extra ? { extra: ctx.extra } : {}),
    };

    enqueueEnvelopeSend(payload);
  } catch {
    // Silent failure guarantee
  }
}

export function captureClientRelayEvent(input: ClientRelayEventInput): void {
  try {
    if (!parsedDsn) return;
    const frames = parseStackFrames(input.stack);
    const route = input.route ? scrubSensitiveText(input.route).slice(0, 200) : "/";
    const payload: Record<string, unknown> = {
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "error",
      environment: config.NODE_ENV,
      release: config.GIT_SHA?.trim() || resolveAppVersion(),
      sdk: { name: "pairprep-sentry", version: "1.0.0" },
      exception: {
        values: [
          {
            type: scrubSensitiveText(input.name).slice(0, 80),
            value: scrubSensitiveText(input.message).slice(0, 500),
            ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
          },
        ],
      },
      tags: {
        source: "browser_relay",
        kind: input.kind,
        route,
      },
      ...(input.userIdHash ? { user: { id: input.userIdHash } } : {}),
      ...(input.componentStack
        ? {
            extra: {
              componentStack: scrubSensitiveText(input.componentStack).slice(0, 1500),
            },
          }
        : {}),
    };

    enqueueEnvelopeSend(payload);
  } catch {
    // Silent failure guarantee
  }
}

/**
 * Waits for bounded in-flight Sentry sends up to `timeoutMs`. Never throws.
 */
export async function flushSentry(timeoutMs = 2_000): Promise<boolean> {
  try {
    if (inFlight.size === 0) return true;
    const pending = [...inFlight];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeoutPromise = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve();
      }, timeoutMs);
      timer.unref();
    });
    await Promise.race([Promise.allSettled(pending), timeoutPromise]);
    if (timer) clearTimeout(timer);
    return !timedOut;
  } catch {
    return false;
  }
}

export function getSentryInFlightCountForTests(): number {
  return inFlight.size;
}

export function setSentryTransportForTests(fn: SentryTransportFn | null): void {
  transportOverride = fn;
}

export function resetSentryForTests(): void {
  parsedDsn = null;
  initialized = false;
  cooldownUntilMs = 0;
  transportOverride = null;
  inFlight.clear();
  serverDedupeMap.clear();
}
