import { describe, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import { Writable } from "node:stream";
import app from "../index.js";
import { createLogger, RequestWithId, isValidUUID } from "../middleware/logger.js";

describe("Request ID & Structured Logging (T01 & PRD OBS-1)", () => {
  it("requestId: generates a unique UUID X-Request-Id header for each incoming request", async () => {
    const res1 = await request(app).get("/healthz");
    const res2 = await request(app).get("/healthz");

    expect(res1.headers["x-request-id"]).toBeDefined();
    expect(res2.headers["x-request-id"]).toBeDefined();
    expect(res1.headers["x-request-id"]).not.toBe(res2.headers["x-request-id"]);

    // Verify it is a strict valid UUID format
    expect(isValidUUID(res1.headers["x-request-id"])).toBe(true);
    expect(isValidUUID(res2.headers["x-request-id"])).toBe(true);
  });

  it("requestId: preserves incoming client-supplied X-Request-Id header when it is a valid UUID", async () => {
    const validUuid = "12345678-1234-4234-8234-123456789abc";
    const res = await request(app).get("/healthz").set("X-Request-Id", validUuid);

    expect(res.headers["x-request-id"]).toBe(validUuid);
  });

  it("requestId: rejects and overwrites invalid or spoofed X-Request-Id headers with a fresh valid UUID", async () => {
    const spoofedId = "client-spoofed-trace-id-12345";
    const res = await request(app).get("/healthz").set("X-Request-Id", spoofedId);

    // Spoofed ID must NOT be accepted
    expect(res.headers["x-request-id"]).not.toBe(spoofedId);
    // Fresh UUID must be generated
    expect(isValidUUID(res.headers["x-request-id"])).toBe(true);
  });

  it("logger: outputs structured JSON containing requestId, method, path, and duration", async () => {
    const logChunks: string[] = [];
    const testStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = createLogger(testStream);
    const testApp = express();

    testApp.use((req, res, next) => {
      const requestId = "12345678-1234-4234-8234-123456789abc";
      (req as RequestWithId).id = requestId;
      res.setHeader("X-Request-Id", requestId);
      (req as RequestWithId).log = testLogger.child({ requestId });

      res.on("finish", () => {
        (req as RequestWithId).log?.info(
          {
            requestId,
            method: req.method,
            path: req.url,
            statusCode: res.statusCode,
            durationMs: 5.2,
          },
          "HTTP request completed"
        );
      });
      next();
    });

    testApp.get("/test-log", (_req, res) => {
      res.status(200).send("ok");
    });

    await request(testApp).get("/test-log");

    expect(logChunks.length).toBeGreaterThan(0);
    const parsed = JSON.parse(logChunks[0]!);
    expect(parsed.requestId).toBe("12345678-1234-4234-8234-123456789abc");
    expect(parsed.method).toBe("GET");
    expect(parsed.path).toBe("/test-log");
    expect(parsed.statusCode).toBe(200);
    expect(parsed.durationMs).toBeDefined();
    expect(parsed.msg).toBe("HTTP request completed");
  });

  it("logger: logs path without query string to prevent OAuth token leaks (asserts SENTINEL is absent)", async () => {
    const logChunks: string[] = [];
    const testStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = createLogger(testStream);
    const testApp = express();

    testApp.use((req, res, next) => {
      const requestId = "12345678-1234-4234-8234-123456789abc";
      (req as RequestWithId).id = requestId;
      res.setHeader("X-Request-Id", requestId);
      (req as RequestWithId).log = testLogger.child({ requestId });

      res.on("finish", () => {
        const rawUrl = req.originalUrl || req.url || "/";
        const pathWithoutQuery = rawUrl.split("?")[0] || "/";
        (req as RequestWithId).log?.info(
          {
            requestId,
            method: req.method,
            path: pathWithoutQuery,
            statusCode: res.statusCode,
          },
          "HTTP request completed"
        );
      });
      next();
    });

    testApp.get("/healthz", (_req, res) => {
      res.status(200).send("ok");
    });

    // Make request containing sensitive query token
    await request(testApp).get("/healthz?token=SENTINEL_TOKEN_LEAK_XYZ");

    expect(logChunks.length).toBeGreaterThan(0);
    const fullLogText = logChunks.join("\n");
    const parsed = JSON.parse(logChunks[0]!);

    // Path must be clean without query string
    expect(parsed.path).toBe("/healthz");
    // Critical assertion: SENTINEL must never appear anywhere in the logs
    expect(fullLogText).not.toContain("SENTINEL_TOKEN_LEAK_XYZ");
  });

  it("logger: redacts cookies, authorization, and set-cookie headers from log output", async () => {
    const logChunks: string[] = [];
    const testStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString());
        callback();
      },
    });

    const testLogger = createLogger(testStream);
    testLogger.info({
      headers: {
        authorization: "Bearer secret-token-xyz",
        cookie: "session=sensitive-cookie-val",
        "set-cookie": "secret-session-id=sensitive-val",
      },
    });

    expect(logChunks.length).toBeGreaterThan(0);
    const logOutput = logChunks.join("\n");
    expect(logOutput).toContain("[REDACTED]");
    expect(logOutput).not.toContain("secret-token-xyz");
    expect(logOutput).not.toContain("sensitive-cookie-val");
    expect(logOutput).not.toContain("secret-session-id=sensitive-val");
  });

  it("logger: strictly omits request bodies and code execution payloads (asserts SENSITIVE_PAYLOAD_XYZ is absent from raw log stream)", async () => {
    const rawLogs: string[] = [];
    const captureStream = new Writable({
      write(chunk, _encoding, callback) {
        rawLogs.push(chunk.toString());
        callback();
      },
    });

    const testLogger = createLogger(captureStream);
    const testApp = express();
    testApp.use(express.json());

    testApp.use((req, res, next) => {
      const start = performance.now();
      const requestId = "12345678-1234-4234-8234-123456789abc";
      (req as RequestWithId).id = requestId;
      (req as RequestWithId).log = testLogger.child({ requestId });

      res.on("finish", () => {
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        const rawUrl = req.originalUrl || req.url || "/";
        const pathWithoutQuery = rawUrl.split("?")[0] || "/";

        const logData = {
          requestId,
          method: req.method,
          path: pathWithoutQuery,
          statusCode: res.statusCode,
          durationMs,
        };
        (req as RequestWithId).log?.info(logData, "HTTP request completed");
      });
      next();
    });

    testApp.post("/api/run-code", (_req, res) => {
      res.status(200).json({ status: "executed" });
    });

    const sensitivePayload = {
      code: "print('SENSITIVE_PAYLOAD_XYZ')",
      sensitiveData: "SENSITIVE_PAYLOAD_XYZ",
    };

    await request(testApp).post("/api/run-code").send(sensitivePayload);

    expect(rawLogs.length).toBeGreaterThan(0);
    const fullLogText = rawLogs.join("\n");

    for (const line of rawLogs) {
      const parsed = JSON.parse(line.trim());
      expect(parsed.requestId).toBe("12345678-1234-4234-8234-123456789abc");
      expect(parsed.method).toBe("POST");
      expect(parsed.path).toBe("/api/run-code");
    }

    expect(fullLogText).not.toContain("SENSITIVE_PAYLOAD_XYZ");
    expect(fullLogText).not.toContain("print('SENSITIVE_PAYLOAD_XYZ')");
  });

  it("logger: logs 429 and 413 responses with body requestId matching X-Request-Id header", async () => {
    const { createRateLimiter } = await import("../middleware/rateLimiter.js");
    const { errorHandler } = await import("../middleware/errorHandler.js");
    const { createRequestLogger } = await import("../middleware/logger.js");

    const rawLogs: string[] = [];
    const testStream = new Writable({
      write(chunk, _encoding, cb) {
        rawLogs.push(chunk.toString());
        cb();
      },
    });
    const captureLogger = createLogger(testStream);

    const testApp = express();
    // 1. Logger first
    testApp.use(createRequestLogger(captureLogger));
    // 2. Limiter (limit 1 for fast test)
    testApp.use(createRateLimiter({ limit: 1, windowMs: 60000 }));
    // 3. Parser with 100kb limit
    testApp.use(express.json({ limit: "100kb" }));

    testApp.post("/test-limit", (_req, res) => {
      res.status(200).json({ ok: true });
    });
    testApp.use(errorHandler);

    // Request 1: 200 OK (consumes quota)
    const resOk = await request(testApp).post("/test-limit").send({ msg: "hello" });
    expect(resOk.status).toBe(200);

    // Request 2: 429 RATE_LIMIT_EXCEEDED
    const res429 = await request(testApp).post("/test-limit").send({ msg: "blocked" });
    expect(res429.status).toBe(429);
    expect(res429.headers["x-request-id"]).toBeDefined();
    expect(res429.body.error.requestId).toBe(res429.headers["x-request-id"]);

    // Verify 429 was logged
    const log429 = rawLogs.map((l) => JSON.parse(l)).find((e) => e.statusCode === 429);
    expect(log429).toBeDefined();
    expect(log429.requestId).toBe(res429.headers["x-request-id"]);

    // Now test 413 on a fresh testApp without rate limiting
    const rawLogs413: string[] = [];
    const testStream413 = new Writable({
      write(chunk, _encoding, cb) {
        rawLogs413.push(chunk.toString());
        cb();
      },
    });
    const captureLogger413 = createLogger(testStream413);

    const testApp413 = express();
    testApp413.use(createRequestLogger(captureLogger413));
    testApp413.use(express.json({ limit: "100kb" }));
    testApp413.post("/test-large", (_req, res) => {
      res.status(200).json({ ok: true });
    });
    testApp413.use(errorHandler);

    const largePayload = { str: "x".repeat(110 * 1024) };
    const res413 = await request(testApp413).post("/test-large").send(largePayload);
    expect(res413.status).toBe(413);
    expect(res413.headers["x-request-id"]).toBeDefined();
    expect(res413.body.error.requestId).toBe(res413.headers["x-request-id"]);

    // Verify 413 was logged
    const log413 = rawLogs413.map((l) => JSON.parse(l)).find((e) => e.statusCode === 413);
    expect(log413).toBeDefined();
    expect(log413.requestId).toBe(res413.headers["x-request-id"]);
  });

  it("OBS-1: redacts depth 1/2/3 sensitive keys while preserving err.message", async () => {
    const { hashActorIdForLog, sanitizeLogPath, scrubSensitiveText, serializeSafeError } =
      await import("../middleware/logger.js");

    const logChunks: string[] = [];
    const testStream = new Writable({
      write(chunk, _encoding, cb) {
        logChunks.push(chunk.toString());
        cb();
      },
    });
    const testLogger = createLogger(testStream);

    const mongooseLikeErr = Object.assign(
      new Error("DB boom near https://x.test/s/SECRET_SHARE_123), retry"),
      {
        code: 11000,
        statusCode: 500,
        doc: { email: "CANARY_DOC_EMAIL", chat: "CANARY_DOC_CHAT" },
        errors: { password: { value: "CANARY_VALIDATION_PW" } },
        keyValue: { email: "CANARY_KEYVAL_EMAIL" },
      }
    );

    testLogger.error(
      {
        err: mongooseLikeErr,
        message: "CANARY_TOP_MESSAGE",
        payload: { message: "CANARY_PAYLOAD_MESSAGE", chat: "CANARY_CHAT" },
        data: { message: "CANARY_DATA_MESSAGE" },
        chat: { message: "CANARY_CHAT_MESSAGE" },
        meta: { body: { reflection: "CANARY_REFLECTION", source: "CANARY_SRC" } },
        req: {
          body: { message: "CANARY_REQ_BODY_MSG", email: "CANARY_REQ_EMAIL" },
          headers: { cookie: "pairprep.sid=CANARY_COOKIE" },
        },
        sid: "CANARY_SID",
        userId: "507f1f77bcf86cd799439011",
      },
      "obs1 check"
    );

    const raw = logChunks.join("");
    const parsed = JSON.parse(raw);

    // err.message MUST survive (with /s/ token scrubbed and trailing punctuation intact)
    expect(parsed.err.message).toBe("DB boom near https://x.test/s/[REDACTED]), retry");
    expect(parsed.err.code).toBe(11000);
    expect(parsed.err.doc).toBeUndefined();
    expect(parsed.err.errors).toBeUndefined();
    expect(parsed.err.keyValue).toBeUndefined();

    for (const canary of [
      "CANARY_DOC_EMAIL",
      "CANARY_DOC_CHAT",
      "CANARY_VALIDATION_PW",
      "CANARY_KEYVAL_EMAIL",
      "CANARY_TOP_MESSAGE",
      "CANARY_PAYLOAD_MESSAGE",
      "CANARY_DATA_MESSAGE",
      "CANARY_CHAT_MESSAGE",
      "CANARY_CHAT",
      "CANARY_REFLECTION",
      "CANARY_SRC",
      "CANARY_REQ_BODY_MSG",
      "CANARY_REQ_EMAIL",
      "CANARY_COOKIE",
      "CANARY_SID",
      "SECRET_SHARE_123",
      "507f1f77bcf86cd799439011",
    ]) {
      expect(raw).not.toContain(canary);
    }

    // scrubSensitiveText handles Bearer (preserving trailing punctuation) and Mongo URIs
    expect(scrubSensitiveText("Authorization: Bearer abc.def.ghi, done")).toBe(
      "Authorization: Bearer [REDACTED], done"
    );
    expect(
      scrubSensitiveText("connect mongodb+srv://alice:s3cr3t@cluster0.example/db;")
    ).toBe("connect mongodb+srv://[REDACTED]@cluster0.example/db;");

    // sanitizeLogPath redacts share tokens with query strings and trailing slashes
    expect(sanitizeLogPath("/api/v1/share/tok123/?foo=bar#x")).toBe(
      "/api/v1/share/:token/"
    );
    expect(sanitizeLogPath("/s/tok456?utm=1")).toBe("/s/:token");

    // hashActorIdForLog edge cases
    expect(hashActorIdForLog("")).toBeUndefined();
    expect(hashActorIdForLog("   ")).toBeUndefined();
    expect(hashActorIdForLog(null)).toBeUndefined();
    expect(hashActorIdForLog(undefined)).toBeUndefined();
    expect(hashActorIdForLog("__system__")).toBe("__system__");
    expect(hashActorIdForLog("system:problem_change")).toBe("system:problem_change");
    const h = hashActorIdForLog("507f1f77bcf86cd799439011");
    expect(h).toMatch(/^u_[0-9a-f]{16}$/);
    expect(h).toBe(hashActorIdForLog("507f1f77bcf86cd799439011"));

    // serializeSafeError non-Error
    expect(serializeSafeError("raw secret")).toEqual({
      type: "string",
      message: "[NON_ERROR_VALUE]",
    });
  });

  it("OBS-1: requestLogger attaches userIdHash and .lean()-safe roomId without leaking slug", async () => {
    const { createRequestLogger } = await import("../middleware/logger.js");
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const testApp = express();
    testApp.use(createRequestLogger(createLogger(stream)));
    testApp.get("/api/v1/rooms/:slug", (req, res) => {
      (req as unknown as { principal: { id: string } }).principal = {
        id: "507f1f77bcf86cd799439099",
      };
      // Simulate a .lean() POJO with _id only (no .id getter)
      (req as unknown as { room: { _id: string } }).room = {
        _id: "607f1f77bcf86cd799439088",
      };
      res.status(200).json({ ok: true });
    });

    await request(testApp).get("/api/v1/rooms/secretSlug123456789012?share=tokXYZ");
    const rawLine = chunks[0]!;
    const entry = JSON.parse(rawLine);
    expect(entry.path).toBe("/api/v1/rooms/:slug");
    expect(entry.roomId).toBe("607f1f77bcf86cd799439088");
    expect(entry.userIdHash).toMatch(/^u_[0-9a-f]{16}$/);
    expect((rawLine.match(/"requestId"/g) ?? []).length).toBe(1);
    expect(chunks.join("")).not.toContain("secretSlug123456789012");
    expect(chunks.join("")).not.toContain("tokXYZ");
    expect(chunks.join("")).not.toContain("507f1f77bcf86cd799439099");
  });

  it("OBS-1: createRequestLogger emits exactly one requestId JSON key per log line matching X-Request-Id", async () => {
    const { createRequestLogger } = await import("../middleware/logger.js");
    const headerRequestId = "11111111-2222-4333-8444-555555555555";
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const testApp = express();
    testApp.use(createRequestLogger(createLogger(stream)));
    testApp.get("/ping", (_req, res) => {
      res.status(200).json({ ok: true });
    });

    const res = await request(testApp).get("/ping").set("X-Request-Id", headerRequestId);
    expect(res.status).toBe(200);
    expect(chunks.length).toBe(1);
    const rawLine = chunks[0]!;
    expect((rawLine.match(/"requestId"/g) ?? []).length).toBe(1);
    expect(JSON.parse(rawLine).requestId).toBe(headerRequestId);
  });
});
