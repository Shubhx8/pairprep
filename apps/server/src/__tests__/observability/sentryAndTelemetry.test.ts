import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import { loadConfig } from "../../config.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import { csrfProtection } from "../../middleware/csrf.js";
import { createRequestLogger, createLogger } from "../../middleware/logger.js";
import { AppError } from "../../errors/AppError.js";
import { Writable } from "node:stream";
import {
  buildSentryEnvelope,
  captureClientRelayEvent,
  captureServerException,
  flushSentry,
  getSentryInFlightCountForTests,
  initSentry,
  parseSentryDsn,
  parseSentryRateLimitCooldownMs,
  parseStackFrames,
  resetSentryForTests,
  scrubSentryEvent,
  setSentryTransportForTests,
} from "../../observability/sentry.js";
import { resetTelemetryStateForTests, telemetryRouter } from "../../routes/telemetry.js";
import { config } from "../../config.js";

describe("OBS-2 — Config empty-string safety", () => {
  it("maps empty/whitespace SENTRY_DSN and LOG_HASH_SALT to undefined", () => {
    const cfg = loadConfig({
      NODE_ENV: "development",
      SENTRY_DSN: "   ",
      LOG_HASH_SALT: "",
    });
    expect(cfg.SENTRY_DSN).toBeUndefined();
    expect(cfg.LOG_HASH_SALT).toBeUndefined();
  });

  it("rejects non-empty invalid SENTRY_DSN and short LOG_HASH_SALT", () => {
    expect(() =>
      loadConfig({ NODE_ENV: "development", SENTRY_DSN: "not-a-url" })
    ).toThrow(/SENTRY_DSN/);
    expect(() =>
      loadConfig({ NODE_ENV: "development", LOG_HASH_SALT: "too-short" })
    ).toThrow(/LOG_HASH_SALT/);
  });
});

describe("OBS-2 — Zero-dep Sentry v7 Envelope Sender", () => {
  beforeEach(() => {
    resetSentryForTests();
    resetTelemetryStateForTests();
  });

  afterEach(() => {
    resetSentryForTests();
    resetTelemetryStateForTests();
    vi.restoreAllMocks();
  });

  it("parseSentryDsn supports optional port/prefix and rejects http: in production", () => {
    const basic = parseSentryDsn("https://abc123@o1.ingest.sentry.io/42", "production");
    expect(basic?.envelopeUrl).toBe("https://o1.ingest.sentry.io/api/42/envelope/");
    expect(basic?.authHeader).toContain("sentry_key=abc123");
    expect(basic?.authHeader).toContain("sentry_version=7");

    const prefixed = parseSentryDsn(
      "https://key99@sentry.example.com:8443/sub/path/7",
      "production"
    );
    expect(prefixed?.envelopeUrl).toBe(
      "https://sentry.example.com:8443/sub/path/api/7/envelope/"
    );

    expect(parseSentryDsn("http://abc123@localhost:9000/1", "production")).toBeNull();
    expect(parseSentryDsn("http://abc123@localhost:9000/1", "test")?.projectId).toBe("1");
    expect(parseSentryDsn("ftp://abc123@host/1", "test")).toBeNull();
    expect(parseSentryDsn("https://abc123@host/notanumber", "test")).toBeNull();
    expect(parseSentryDsn("https://@host/1", "test")).toBeNull();
  });

  it("buildSentryEnvelope emits 3-line NDJSON with UTF-8 byte length and matching 32-hex event_id", () => {
    const { eventId, body } = buildSentryEnvelope({
      platform: "node",
      exception: { values: [{ type: "Error", value: "Boom — café 🚀" }] },
    });
    expect(eventId).toMatch(/^[0-9a-f]{32}$/);
    const lines = body.split("\n");
    expect(lines).toHaveLength(3);
    const envHeader = JSON.parse(lines[0]!);
    const itemHeader = JSON.parse(lines[1]!);
    const payload = JSON.parse(lines[2]!);
    expect(envHeader.event_id).toBe(eventId);
    expect(payload.event_id).toBe(eventId);
    expect(itemHeader.length).toBe(Buffer.byteLength(lines[2]!, "utf8"));
    expect(itemHeader.length).toBeGreaterThan(lines[2]!.length);
  });

  it("parseStackFrames parses V8, Chrome, Firefox/Safari, reverses order, and guards lineno/colno", () => {
    const v8 = [
      "Error: boom",
      "    at innerFn (/app/r/SECRET_SLUG/index.ts:10:5)",
      "    at async outerFn (/app/node_modules/pkg/index.js:0:0)",
      "    at /app/s/SECRET_TOK/file.ts:3:2",
    ].join("\n");
    const frames = parseStackFrames(v8);
    expect(frames).toHaveLength(3);
    // Reversed: oldest first, innermost last
    expect(frames[2]!.function).toBe("innerFn");
    expect(frames[2]!.filename).toContain("/r/[REDACTED]/");
    expect(frames[2]!.lineno).toBe(10);
    expect(frames[2]!.colno).toBe(5);
    expect(frames[2]!.in_app).toBe(true);
    // lineno/colno 0 omitted
    expect(frames[1]!.in_app).toBe(false);
    expect(frames[1]!.lineno).toBeUndefined();
    expect(frames[1]!.colno).toBeUndefined();
    // Safari/Firefox format
    const ff = parseStackFrames(
      "handleClick@https://app.test/s/TOK_1/app.js:22:7\n@https://app.test/b.js:1:1"
    );
    expect(ff).toHaveLength(2);
    expect(ff[1]!.function).toBe("handleClick");
    expect(ff[1]!.filename).toContain("/s/[REDACTED]/");
  });

  it("category-aware X-Sentry-Rate-Limits: transaction does NOT suppress errors; error & empty DO", () => {
    expect(parseSentryRateLimitCooldownMs("60:transaction:org", null, 200)).toBeNull();
    expect(parseSentryRateLimitCooldownMs("30:error:org", null, 200)).toBe(30_000);
    expect(parseSentryRateLimitCooldownMs("45::org", null, 200)).toBe(45_000);
    expect(parseSentryRateLimitCooldownMs("9999:error;session:org", null, 200)).toBe(
      15 * 60_000
    );
    expect(parseSentryRateLimitCooldownMs(null, "12", 429)).toBe(12_000);
    expect(parseSentryRateLimitCooldownMs(null, null, 429)).toBe(60_000);
  });

  it("cancels response body, respects 60s dedupe, cools down on error rate limits, and caps inFlight at 20", async () => {
    const sent: Array<{ body: string; headers: Record<string, string> }> = [];
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const transport = vi.fn(
      async (_url: string, init: { body: string; headers: Record<string, string> }) => {
        sent.push({ body: init.body, headers: init.headers });
        return {
          status: 200,
          headers: new Headers({ "x-sentry-rate-limits": "60:transaction:org" }),
          body: { cancel: cancelSpy },
        } as unknown as Response;
      }
    );

    initSentry("https://abc123@sentry.example.com/99", "test");
    setSentryTransportForTests(transport);

    captureServerException(new Error("same boom"), { route: "/api/v1/test" });
    captureServerException(new Error("same boom"), { route: "/api/v1/test" }); // deduped
    await flushSentry(1000);

    expect(sent).toHaveLength(1);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(sent[0]!.headers["Content-Type"]).toBe("application/x-sentry-envelope");
    expect(JSON.parse(sent[0]!.body.split("\n")[2]!).platform).toBe("node");
    expect(getSentryInFlightCountForTests()).toBe(0);

    // Transaction rate limit must NOT suppress next distinct error
    captureServerException(new Error("second boom"), { route: "/api/v1/test" });
    await flushSentry(1000);
    expect(sent).toHaveLength(2);

    // Error rate limit MUST suppress subsequent errors
    transport.mockImplementationOnce(
      async (_url: string, init: { body: string; headers: Record<string, string> }) => {
        sent.push({ body: init.body, headers: init.headers });
        return {
          status: 200,
          headers: new Headers({ "x-sentry-rate-limits": "30:error:org" }),
          body: { cancel: cancelSpy },
        } as unknown as Response;
      }
    );
    captureServerException(new Error("trigger cooldown"), { route: "/api/v1/test" });
    await flushSentry(1000);
    expect(sent).toHaveLength(3);

    captureServerException(new Error("should be suppressed"), { route: "/api/v1/test" });
    await flushSentry(1000);
    expect(sent).toHaveLength(3);

    // Reset and test inFlight cap <= 20 + cleanup
    resetSentryForTests();
    initSentry("https://abc123@sentry.example.com/99", "test");
    const resolvers: Array<() => void> = [];
    setSentryTransportForTests(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(() =>
            resolve({
              status: 200,
              headers: new Headers(),
              body: null,
            } as unknown as Response)
          );
        })
    );
    for (let i = 0; i < 25; i++) {
      captureServerException(new Error(`flood-${i}`), { route: `/r-${i}` });
    }
    expect(getSentryInFlightCountForTests()).toBe(20);
    for (const r of resolvers) r();
    const flushed = await flushSentry(1000);
    expect(flushed).toBe(true);
    expect(getSentryInFlightCountForTests()).toBe(0);
  });

  it("flushSentry times out cleanly without throwing", async () => {
    initSentry("https://abc123@sentry.example.com/99", "test");
    let resolveHang!: () => void;
    setSentryTransportForTests(
      () =>
        new Promise<Response>((resolve) => {
          resolveHang = () =>
            resolve({
              status: 200,
              headers: new Headers(),
              body: null,
            } as unknown as Response);
        })
    );
    captureServerException(new Error("hang"), { route: "/hang" });
    const ok = await flushSentry(25);
    expect(ok).toBe(false);
    resolveHang();
    await flushSentry(500);
    expect(getSentryInFlightCountForTests()).toBe(0);
  });

  it("scrubSentryEvent strips sensitive fields, cookies, emails, and share tokens", () => {
    const cleaned = scrubSentryEvent({
      request: {
        method: "POST",
        url: "https://pairprep.test/s/SECRET_TOK?share=QUERY_SECRET",
        cookies: { "pairprep.sid": "CANARY_COOKIE" },
        data: { source: "CANARY_SOURCE" },
        headers: {
          cookie: "CANARY_COOKIE",
          authorization: "Bearer CANARY_BEARER",
          "user-agent": "Vitest",
        },
      },
      user: { id: "507f1f77bcf86cd799439011", email: "alice@example.com" },
      extra: { chat: "CANARY_CHAT", ok: "safe value" },
    });
    const text = JSON.stringify(cleaned);
    for (const canary of [
      "SECRET_TOK",
      "QUERY_SECRET",
      "CANARY_COOKIE",
      "CANARY_SOURCE",
      "CANARY_BEARER",
      "CANARY_CHAT",
      "alice@example.com",
      "507f1f77bcf86cd799439011",
    ]) {
      expect(text).not.toContain(canary);
    }
    expect((cleaned["user"] as { id: string }).id).toMatch(/^u_[0-9a-f]{16}$/);
    expect((cleaned["extra"] as { ok: string }).ok).toBe("safe value");
  });

  it("errorHandler captures 5xx only and ignores 400, 413, 415, and 4xx AppErrors", async () => {
    const calls: string[] = [];
    initSentry("https://abc123@sentry.example.com/99", "test");
    setSentryTransportForTests(async (_u, init) => {
      calls.push(init.body);
      return { status: 200, headers: new Headers(), body: null } as unknown as Response;
    });

    const app = express();
    const sink = new Writable({
      write(_c, _e, cb) {
        cb();
      },
    });
    app.use(createRequestLogger(createLogger(sink)));
    app.use(express.json({ limit: "8kb" }));
    app.post("/echo", (_req, res) => res.status(200).json({ ok: true }));
    app.get("/app404", () => {
      throw new AppError("nope", 404, "NOT_FOUND");
    });
    app.get("/boom", () => {
      throw new Error("REAL_500_BOOM");
    });
    app.use(errorHandler);

    await request(app).post("/echo").set("Content-Type", "application/json").send("{bad");
    await request(app)
      .post("/echo")
      .send({ big: "x".repeat(10 * 1024) });
    await request(app).get("/app404");
    expect(calls).toHaveLength(0);

    await request(app).get("/boom");
    await flushSentry(1000);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("REAL_500_BOOM");
  });

  it("Option B relay enforces CSRF, 8kb limit, Zod .strict(), prod Origin, 10/min/IP, 30/hr, and 10m dedupe", async () => {
    const forwarded: Array<Record<string, unknown>> = [];
    initSentry("https://abc123@sentry.example.com/99", "test");
    setSentryTransportForTests(async (_u, init) => {
      forwarded.push(JSON.parse(init.body.split("\n")[2]!));
      return { status: 200, headers: new Headers(), body: null } as unknown as Response;
    });

    const app = express();
    app.post(
      "/api/v1/telemetry/client-error",
      express.json({ limit: "8kb", inflate: false })
    );
    app.use(express.json({ limit: "100kb" }));
    app.use("/api", csrfProtection);
    app.use("/api/v1/telemetry", telemetryRouter);
    app.use(errorHandler);

    // Missing CSRF -> 403
    const noCsrf = await request(app)
      .post("/api/v1/telemetry/client-error")
      .send({ kind: "error", name: "TypeError", message: "bad" });
    expect(noCsrf.status).toBe(403);

    // Unknown field -> 400 (strict)
    const extraField = await request(app)
      .post("/api/v1/telemetry/client-error")
      .set("X-Requested-With", "pairprep")
      .send({ kind: "error", name: "TypeError", message: "bad", extra: "nope" });
    expect(extraField.status).toBe(400);

    // > 8kb -> 413, zero Sentry events
    const tooBig = await request(app)
      .post("/api/v1/telemetry/client-error")
      .set("X-Requested-With", "pairprep")
      .send({ kind: "error", name: "TypeError", message: "x".repeat(9000) });
    expect(tooBig.status).toBe(413);
    await flushSentry(500);
    expect(forwarded).toHaveLength(0);

    // Valid event -> 204 with platform "javascript" and scrubbed route
    const ok1 = await request(app)
      .post("/api/v1/telemetry/client-error")
      .set("X-Requested-With", "pairprep")
      .send({
        kind: "react_boundary",
        name: "RenderError",
        message: "Crash on /s/CANARY_SHARE",
        route: "/s/CANARY_SHARE?share=QUERY_CANARY",
      });
    expect(ok1.status).toBe(204);
    expect(ok1.headers["cache-control"]).toBe("no-store");
    await flushSentry(500);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]!["platform"]).toBe("javascript");
    expect(JSON.stringify(forwarded[0])).not.toContain("CANARY_SHARE");
    expect(JSON.stringify(forwarded[0])).not.toContain("QUERY_CANARY");

    // Same fingerprint within 10m -> 204 but NOT forwarded again
    const dup = await request(app)
      .post("/api/v1/telemetry/client-error")
      .set("X-Requested-With", "pairprep")
      .send({
        kind: "react_boundary",
        name: "RenderError",
        message: "Crash on /s/CANARY_SHARE",
        route: "/s/CANARY_SHARE",
      });
    expect(dup.status).toBe(204);
    await flushSentry(500);
    expect(forwarded).toHaveLength(1);

    // Production Origin enforcement
    const origEnv = config.NODE_ENV;
    const origOrigin = config.SITE_ORIGIN;
    (config as { NODE_ENV: string }).NODE_ENV = "production";
    (config as { SITE_ORIGIN: string }).SITE_ORIGIN = "https://pairprep.example";
    try {
      const missingOrigin = await request(app)
        .post("/api/v1/telemetry/client-error")
        .set("X-Requested-With", "pairprep")
        .send({ kind: "error", name: "E", message: "m-origin" });
      expect(missingOrigin.status).toBe(403);

      const badOrigin = await request(app)
        .post("/api/v1/telemetry/client-error")
        .set("X-Requested-With", "pairprep")
        .set("Origin", "https://evil.example")
        .send({ kind: "error", name: "E", message: "m-origin2" });
      expect(badOrigin.status).toBe(403);
    } finally {
      (config as { NODE_ENV: string }).NODE_ENV = origEnv;
      (config as { SITE_ORIGIN: string }).SITE_ORIGIN = origOrigin;
    }

    // Per-IP 10/min limit (already sent 3 requests that passed CSRF/Origin: 1x 400 + 2x 204)
    for (let i = 0; i < 7; i++) {
      const r = await request(app)
        .post("/api/v1/telemetry/client-error")
        .set("X-Requested-With", "pairprep")
        .send({ kind: "error", name: "E", message: `unique-${i}` });
      expect(r.status).toBe(204);
    }
    const r429 = await request(app)
      .post("/api/v1/telemetry/client-error")
      .set("X-Requested-With", "pairprep")
      .send({ kind: "error", name: "E", message: "overflow" });
    expect(r429.status).toBe(429);

    // Verify 30/hr global budget cap via distinct simulated client IPs
    resetTelemetryStateForTests();
    forwarded.length = 0;
    const budgetApp = express();
    budgetApp.set("trust proxy", true);
    budgetApp.use(express.json({ limit: "8kb" }));
    budgetApp.use("/api/v1/telemetry", telemetryRouter);
    for (let i = 0; i < 35; i++) {
      const r = await request(budgetApp)
        .post("/api/v1/telemetry/client-error")
        .set("X-Forwarded-For", `203.0.113.${i + 1}`)
        .send({ kind: "error", name: "E", message: `budget-${i}` });
      expect(r.status).toBe(204);
    }
    await flushSentry(1000);
    expect(forwarded).toHaveLength(30);

    // Verify unset DSN is a safe no-op
    resetSentryForTests();
    captureClientRelayEvent({ kind: "error", name: "Noop", message: "silent" });
    expect(await flushSentry(200)).toBe(true);
  });
});
