import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { UserModel } from "../../models/users.js";
import { userRepo } from "../../repos/userRepo.js";
import { requireOwnerAdmin } from "../../middleware/requireOwnerAdmin.js";
import { adminRouter, resetAdminRateLimitForTests } from "../../routes/admin.js";
import * as socketServer from "../../events/socketServer.js";
import { syncRegistry } from "../../sync/syncRegistry.js";
import { rootLogger } from "../../middleware/logger.js";
import type {
  GuestPrincipal,
  Principal,
  UserPrincipal,
} from "../../middleware/identity.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../../");
const BACKUP_CRYPTO_URL = pathToFileURL(
  path.join(REPO_ROOT, "scripts/ops/backup-crypto.mjs")
).href;

const OWNER_ID = "600000000000000000000001";
const USER_ID_A = "600000000000000000000002";
const USER_ID_B = "600000000000000000000003";

function makeUserPrincipal(overrides: Partial<UserPrincipal> = {}): UserPrincipal {
  return {
    type: "user",
    id: OWNER_ID,
    role: "owner-admin",
    displayName: "Owner Admin",
    user: { disabled: false } as UserPrincipal["user"],
    ...overrides,
  };
}

function makeGuestPrincipal(): GuestPrincipal {
  return {
    type: "guest",
    id: "700000000000000000000001",
    displayName: "Guest User",
    roomId: "800000000000000000000001",
    guest: {} as GuestPrincipal["guest"],
  };
}

function createAdminTestApp(principal: Principal | null) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.setHeader("X-Request-Id", "req-admin-test");
    if (principal) {
      req.principal = principal;
    }
    next();
  });
  app.use("/api/v1/admin", adminRouter);
  return app;
}

describe("SEC-7 requireOwnerAdmin & /api/v1/admin", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetAdminRateLimitForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requireOwnerAdmin: rejects anonymous, guest, and disabled with 401; standard user with 403; allows owner-admin", () => {
    const cases: Array<{ principal: Principal | null; expectedStatus: number }> = [
      { principal: null, expectedStatus: 401 },
      {
        principal: makeGuestPrincipal(),
        expectedStatus: 401,
      },
      {
        principal: makeUserPrincipal({
          role: "owner-admin",
          user: { disabled: true } as UserPrincipal["user"],
        }),
        expectedStatus: 401,
      },
      {
        principal: makeUserPrincipal({ role: "user" }),
        expectedStatus: 403,
      },
      {
        principal: makeUserPrincipal({ role: "owner-admin" }),
        expectedStatus: 200,
      },
    ];

    for (const c of cases) {
      const req = { principal: c.principal ?? undefined } as express.Request;
      const headers = new Map<string, string>();
      const res = {
        setHeader: (k: string, v: string) => headers.set(k, v),
        getHeader: (k: string) => headers.get(k),
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as express.Response;
      const next = vi.fn();

      requireOwnerAdmin(req, res, next);
      expect(headers.get("Cache-Control")).toBe("no-store");
      if (c.expectedStatus === 200) {
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.status).not.toHaveBeenCalled();
      } else {
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(c.expectedStatus);
      }
    }
  });

  it("GET /api/v1/admin/users: supports cursor pagination, literal q escaping, and strips email/providerId", async () => {
    const capturedFilters: unknown[] = [];
    const execMock = vi.fn().mockResolvedValue([
      {
        _id: new mongoose.Types.ObjectId(USER_ID_B),
        provider: "github",
        displayName: "Alice (Test)+1",
        email: "alice@secret.example",
        providerId: "gh-secret-999",
        role: "user",
        disabled: false,
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        lastLoginAt: new Date("2026-12-30T00:00:00.000Z"),
      },
      {
        _id: new mongoose.Types.ObjectId(USER_ID_A),
        provider: "google",
        displayName: "Bob",
        email: "bob@secret.example",
        providerId: "gg-secret-888",
        role: "user",
        disabled: true,
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
      },
    ]);

    const chain = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: execMock,
    };

    vi.spyOn(UserModel, "find").mockImplementation((filter: unknown) => {
      capturedFilters.push(filter);
      return chain as unknown as ReturnType<typeof UserModel.find>;
    });

    const app = createAdminTestApp(makeUserPrincipal());
    const res = await request(app).get(
      `/api/v1/admin/users?q=${encodeURIComponent("(Test)+.*")}&disabled=false&limit=1&cursor=${OWNER_ID}`
    );

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.items).toHaveLength(1);
    expect(res.body.nextCursor).toBe(USER_ID_B);
    expect(res.body.items[0]).toMatchObject({
      id: USER_ID_B,
      provider: "github",
      displayName: "Alice (Test)+1",
      role: "user",
      disabled: false,
    });
    expect(res.text).not.toContain("alice@secret.example");
    expect(res.text).not.toContain("gh-secret-999");

    // Verify literal regex escaping (ReDoS-safe) and cursor filter
    const f = capturedFilters[0] as {
      disabled: boolean;
      _id: { $lt: mongoose.Types.ObjectId };
      $or: Array<{ displayName: RegExp }>;
    };
    expect(f.disabled).toBe(false);
    expect(String(f._id.$lt)).toBe(OWNER_ID);
    const rx = f.$or[0]!.displayName;
    expect(rx.source).toContain("\\(Test\\)\\+\\.\\*");
    expect(chain.select).toHaveBeenCalledWith(
      "provider displayName role disabled createdAt lastLoginAt"
    );

    // Reject unknown query param via .strict()
    const badRes = await request(app).get("/api/v1/admin/users?extra=nope");
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("PATCH /api/v1/admin/users/:userId/status: enforces self-disable guard, 404 on invalid/missing ObjectId, and Zod .strict()", async () => {
    const app = createAdminTestApp(makeUserPrincipal());

    const invalidId = await request(app)
      .patch("/api/v1/admin/users/not-an-object-id/status")
      .send({ disabled: true });
    expect(invalidId.status).toBe(404);
    expect(invalidId.body.error.code).toBe("USER_NOT_FOUND");

    const extraField = await request(app)
      .patch(`/api/v1/admin/users/${USER_ID_A}/status`)
      .send({ disabled: true, role: "owner-admin" });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe("VALIDATION_ERROR");

    const selfDisable = await request(app)
      .patch(`/api/v1/admin/users/${OWNER_ID}/status`)
      .send({ disabled: true });
    expect(selfDisable.status).toBe(400);
    expect(selfDisable.body.error.code).toBe("CANNOT_DISABLE_SELF");

    vi.spyOn(UserModel, "findByIdAndUpdate").mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(null),
    } as unknown as ReturnType<typeof UserModel.findByIdAndUpdate>);

    const missing = await request(app)
      .patch(`/api/v1/admin/users/${USER_ID_A}/status`)
      .send({ disabled: true });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("USER_NOT_FOUND");
  });

  it("PATCH /api/v1/admin/users/:userId/status: idempotently executes 3-layer revocation and logs hashes + hasReason only", async () => {
    const updatedDoc = {
      _id: new mongoose.Types.ObjectId(USER_ID_A),
      displayName: "Bad Actor",
      role: "user",
      disabled: true,
    };
    vi.spyOn(UserModel, "findByIdAndUpdate").mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(updatedDoc),
    } as unknown as ReturnType<typeof UserModel.findByIdAndUpdate>);

    const purgeSpy = vi.spyOn(userRepo, "purgeSessionsForUser").mockResolvedValue(2);
    const socketSpy = vi
      .spyOn(socketServer, "disconnectSocketsForUser")
      .mockReturnValue(1);
    const syncSpy = vi
      .spyOn(syncRegistry, "closeConnectionsForPrincipal")
      .mockReturnValue(3);
    const logSpy = vi.spyOn(rootLogger, "info").mockImplementation(() => {});

    const app = createAdminTestApp(makeUserPrincipal());
    const reasonCanary = "CANARY_FREE_TEXT_REASON_EMAIL_alice@example.com";

    const res = await request(app)
      .patch(`/api/v1/admin/users/${USER_ID_A}/status`)
      .send({ disabled: true, reason: reasonCanary });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: {
        id: USER_ID_A,
        displayName: "Bad Actor",
        role: "user",
        disabled: true,
      },
      revoked: {
        sessionsPurged: 2,
        socketsDisconnected: 1,
        syncConnectionsClosed: 3,
      },
    });
    expect(purgeSpy).toHaveBeenCalledWith(USER_ID_A);
    expect(socketSpy).toHaveBeenCalledWith(USER_ID_A);
    expect(syncSpy).toHaveBeenCalledWith(USER_ID_A, 4003, "account_disabled");

    // Verify OBS-1 audit log contains hashed IDs and boolean hasReason — never raw reason/IDs
    const auditCall = logSpy.mock.calls.find(
      (c) => (c[0] as { event?: string })?.event === "admin_user_status_changed"
    );
    expect(auditCall).toBeDefined();
    const auditPayload = auditCall![0] as Record<string, unknown>;
    expect(auditPayload["actorUserIdHash"]).toMatch(/^u_[0-9a-f]{16}$/);
    expect(auditPayload["targetUserIdHash"]).toMatch(/^u_[0-9a-f]{16}$/);
    expect(auditPayload["hasReason"]).toBe(true);
    const serialized = JSON.stringify(auditPayload);
    expect(serialized).not.toContain(reasonCanary);
    expect(serialized).not.toContain(OWNER_ID);
    expect(serialized).not.toContain(USER_ID_A);

    // Re-enabling does NOT trigger revocation
    purgeSpy.mockClear();
    socketSpy.mockClear();
    syncSpy.mockClear();
    vi.spyOn(UserModel, "findByIdAndUpdate").mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({ ...updatedDoc, disabled: false }),
    } as unknown as ReturnType<typeof UserModel.findByIdAndUpdate>);

    const enableRes = await request(app)
      .patch(`/api/v1/admin/users/${USER_ID_A}/status`)
      .send({ disabled: false });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.revoked).toEqual({
      sessionsPurged: 0,
      socketsDisconnected: 0,
      syncConnectionsClosed: 0,
    });
    expect(purgeSpy).not.toHaveBeenCalled();
    expect(socketSpy).not.toHaveBeenCalled();
    expect(syncSpy).not.toHaveBeenCalled();
  });

  it("adminRateLimiter: returns 429 on 31st request within 60s for same owner-admin", async () => {
    vi.spyOn(UserModel, "find").mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue([]),
    } as unknown as ReturnType<typeof UserModel.find>);

    const app = createAdminTestApp(makeUserPrincipal());
    for (let i = 0; i < 30; i += 1) {
      const ok = await request(app).get("/api/v1/admin/users");
      expect(ok.status).toBe(200);
    }
    const limited = await request(app).get("/api/v1/admin/users");
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});

describe("OPS-1 scripts/ops/backup-crypto.mjs", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-crypto-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("round-trips AES-256-GCM encryption/decryption and fails atomically on wrong key, tamper, short key, and truncation", async () => {
    const mod = (await import(BACKUP_CRYPTO_URL)) as {
      encryptFile: (inPath: string, outPath: string, key: string) => Promise<void>;
      decryptFile: (inPath: string, outPath: string, key: string) => Promise<void>;
    };

    const plainPath = path.join(tmpDir, "input.bin");
    const encPath = path.join(tmpDir, "backup.enc");
    const decPath = path.join(tmpDir, "restored.bin");
    const wrongOut = path.join(tmpDir, "wrong.bin");
    const tamperedPath = path.join(tmpDir, "tampered.enc");
    const tamperedOut = path.join(tmpDir, "tampered.bin");
    const truncPath = path.join(tmpDir, "trunc.enc");
    const truncOut = path.join(tmpDir, "trunc.bin");

    const payload = Buffer.from("pairprep-backup-test-payload-" + "x".repeat(4096));
    const key = "correct-horse-battery-staple-key";
    fs.writeFileSync(plainPath, payload);

    // 1. Round-trip
    await mod.encryptFile(plainPath, encPath, key);
    await mod.decryptFile(encPath, decPath, key);
    expect(fs.readFileSync(decPath).equals(payload)).toBe(true);

    // 2. Short key (< 16 chars)
    await expect(
      mod.encryptFile(plainPath, path.join(tmpDir, "short.enc"), "short-key")
    ).rejects.toThrow();

    // 3. Wrong passphrase leaves no output file
    await expect(
      mod.decryptFile(encPath, wrongOut, "wrong-passphrase-1234567890")
    ).rejects.toThrow();
    expect(fs.existsSync(wrongOut)).toBe(false);

    // 4. 1-bit tamper rejects & leaves no output file (nor tmp leftovers)
    const encBytes = Buffer.from(fs.readFileSync(encPath));
    encBytes[40] = encBytes[40]! ^ 0x01;
    fs.writeFileSync(tamperedPath, encBytes);
    await expect(mod.decryptFile(tamperedPath, tamperedOut, key)).rejects.toThrow();
    expect(fs.existsSync(tamperedOut)).toBe(false);
    expect(fs.readdirSync(tmpDir).filter((f) => f.includes(".tmp."))).toEqual([]);

    // 5. Truncated (< 50 bytes) rejects & leaves no output file
    fs.writeFileSync(truncPath, encBytes.subarray(0, 20));
    await expect(mod.decryptFile(truncPath, truncOut, key)).rejects.toThrow();
    expect(fs.existsSync(truncOut)).toBe(false);
  });
});
