import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import request from "supertest";
import mongoose from "mongoose";
import app from "../index.js";
import { config } from "../config.js";
import * as runsModule from "../routes/runs.js";
import type { RunnerClient } from "../services/runnerClient.js";
import { HealthResponseSchema } from "@pairprep/shared";

const SERVER_PKG_VERSION = (
  JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

describe("Healthz & Observability Endpoint (OBS-4 & T01/T03)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("healthz: returns 200 with status, uptimeSec, version, and db status", async () => {
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      1 as unknown as mongoose.ConnectionStates
    );
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.headers["x-request-id"]).toBeDefined();

    // Verify fields required by PRD & T01/T03/T28 (CO-1)
    expect(res.body.status).toBe("ok");
    expect(res.body.uptimeSec).toBeDefined();
    expect(typeof res.body.uptimeSec).toBe("number");
    expect(res.body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(res.body.version).toBe(SERVER_PKG_VERSION);
    expect(res.body.gitSha).toBeUndefined();
    expect(["ok", "down"]).toContain(res.body.db);

    const parseResult = HealthResponseSchema.safeParse(res.body);
    expect(parseResult.success).toBe(true);
  });

  it("healthz: includes gitSha when GIT_SHA is configured and omits it when blank", async () => {
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      1 as unknown as mongoose.ConnectionStates
    );
    const prev = config.GIT_SHA;
    try {
      config.GIT_SHA = "fa4e047fcf839ec7e3eb641f46ad1da817e6f9ad";
      const withSha = await request(app).get("/healthz");
      expect(withSha.status).toBe(200);
      expect(withSha.body.version).toBe(SERVER_PKG_VERSION);
      expect(withSha.body.gitSha).toBe("fa4e047fcf839ec7e3eb641f46ad1da817e6f9ad");
      expect(HealthResponseSchema.safeParse(withSha.body).success).toBe(true);

      config.GIT_SHA = "   ";
      const blankSha = await request(app).get("/healthz");
      expect(blankSha.status).toBe(200);
      expect(blankSha.body.gitSha).toBeUndefined();
    } finally {
      config.GIT_SHA = prev;
    }
  });

  // T03 CRITICAL FIX: /healthz must NEVER set a session cookie or create guest records
  it("healthz: does not set session cookie or Set-Cookie header on requests", async () => {
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      1 as unknown as mongoose.ConnectionStates
    );
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    // Explicitly assert that no Set-Cookie header exists on health checks
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("healthz: reports db as ok when mongodb is connected", async () => {
    // Mock readyState as 1 (connected)
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      1 as unknown as mongoose.ConnectionStates
    );
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.body.db).toBe("ok");
  });

  it("healthz: reports db as down with HTTP 503 and without error details or credentials when disconnected", async () => {
    // Mock readyState as 0 (disconnected)
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      0 as unknown as mongoose.ConnectionStates
    );
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(503);
    expect(res.body.db).toBe("down");
    // Ensure no connection details, credentials, or stack traces are leaked
    expect(res.text).not.toMatch(/mongodb/i);
    expect(res.text).not.toMatch(/password/i);
  });

  it("healthz: returns 200 for busy and 503 for degraded/unavailable sandbox in production when RUNNER_ENABLED", async () => {
    const prevEnv = config.NODE_ENV;
    const prevRunnerEnabled = config.RUNNER_ENABLED;
    vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(
      1 as unknown as mongoose.ConnectionStates
    );

    const makeMockRunner = (
      status: "ok" | "busy" | "degraded" | "unavailable"
    ): RunnerClient => ({
      health: vi.fn().mockResolvedValue(status),
      execute: vi.fn(),
      judgeBatch: vi.fn(),
    });

    try {
      (config as { NODE_ENV: string }).NODE_ENV = "production";
      config.RUNNER_ENABLED = true;

      vi.spyOn(runsModule, "getDefaultRunnerClient").mockReturnValue(
        makeMockRunner("busy")
      );
      const busyRes = await request(app).get("/healthz");
      expect(busyRes.status).toBe(200);
      expect(busyRes.body.sandbox).toBe("busy");

      vi.spyOn(runsModule, "getDefaultRunnerClient").mockReturnValue(
        makeMockRunner("degraded")
      );
      const degradedRes = await request(app).get("/healthz");
      expect(degradedRes.status).toBe(503);
      expect(degradedRes.body.sandbox).toBe("degraded");

      vi.spyOn(runsModule, "getDefaultRunnerClient").mockReturnValue(
        makeMockRunner("unavailable")
      );
      const unavailableRes = await request(app).get("/healthz");
      expect(unavailableRes.status).toBe(503);
      expect(unavailableRes.body.sandbox).toBe("unavailable");

      // Non-production Playwright boots with RUNNER_ENABLED=true and no runner must remain 200
      (config as { NODE_ENV: string }).NODE_ENV = "test";
      const nonProdRes = await request(app).get("/healthz");
      expect(nonProdRes.status).toBe(200);
      expect(nonProdRes.body.sandbox).toBe("unavailable");
    } finally {
      (config as { NODE_ENV: string }).NODE_ENV = prevEnv;
      config.RUNNER_ENABLED = prevRunnerEnabled;
    }
  });

  it("attaches unique X-Request-Id header to incoming requests", async () => {
    const res1 = await request(app).get("/healthz");
    const res2 = await request(app).get("/healthz");

    expect(res1.headers["x-request-id"]).toBeDefined();
    expect(res2.headers["x-request-id"]).toBeDefined();
    expect(res1.headers["x-request-id"]).not.toBe(res2.headers["x-request-id"]);
  });

  it("preserves incoming X-Request-Id header if provided as a valid UUID", async () => {
    const validUuid = "a1b2c3d4-e5f6-4a1b-8c2d-3e4f5a6b7c8d";
    const res = await request(app).get("/healthz").set("X-Request-Id", validUuid);

    expect(res.headers["x-request-id"]).toBe(validUuid);
  });
});
