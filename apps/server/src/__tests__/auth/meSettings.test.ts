import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import type { Request, Response } from "express";
import { DEFAULT_USER_SETTINGS, USER_SETTINGS_MAX_BYTES } from "@pairprep/shared";
import app from "../../index.js";
import { setupTestDb, teardownTestDb, clearTestDb } from "../db/testDb.js";
import { userRepo } from "../../repos/userRepo.js";
import { passport } from "../../auth/passport.js";
import { authRateLimiter } from "../../middleware/authRateLimiter.js";

describe("User Settings Endpoints (/api/v1/me/settings)", () => {
  beforeAll(async () => {
    await setupTestDb("auth_me_settings");
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    vi.restoreAllMocks();
    authRateLimiter.resetKey("127.0.0.1");
    authRateLimiter.resetKey("::ffff:127.0.0.1");
    authRateLimiter.resetKey("::1");
  });

  async function getAuthenticatedAgent(name = "Settings User") {
    const user = await userRepo.upsertUser({
      provider: "google",
      providerId: `sub_settings_${Date.now()}_${Math.random()}`,
      displayName: name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}@pairprep.test`,
    });

    vi.spyOn(passport, "authenticate").mockImplementation(
      (_strategy: unknown, optionsOrCallback?: unknown, callback?: unknown) => {
        const cb =
          typeof optionsOrCallback === "function"
            ? (optionsOrCallback as (err: unknown, user?: unknown) => void)
            : (callback as ((err: unknown, user?: unknown) => void) | undefined);
        return ((_req: Request, res: Response) => {
          if (cb) {
            cb(null, user);
          } else {
            res.redirect("https://accounts.google.com/o/oauth2/v2/auth?state=mock_state");
          }
        }) as unknown as ReturnType<typeof passport.authenticate>;
      }
    );

    const agent = request.agent(app);
    await agent.get("/api/v1/auth/google");
    await agent.get("/api/v1/auth/callback/google?code=mock_code&state=mock_state");
    return agent;
  }

  it("returns 401 UNAUTHORIZED for unauthenticated GET and PUT", async () => {
    const getRes = await request(app).get("/api/v1/me/settings");
    expect(getRes.status).toBe(401);
    expect(getRes.body.error.code).toBe("UNAUTHORIZED");

    const putRes = await request(app)
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send(DEFAULT_USER_SETTINGS);
    expect(putRes.status).toBe(401);
    expect(putRes.body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns DEFAULT_USER_SETTINGS on first GET and persists updates across requests without affecting GET /me", async () => {
    const agent = await getAuthenticatedAgent("Alice Settings");

    const initialGet = await agent.get("/api/v1/me/settings");
    expect(initialGet.status).toBe(200);
    expect(initialGet.headers["cache-control"]).toContain("no-store");
    expect(initialGet.body).toEqual(DEFAULT_USER_SETTINGS);

    const updatedPayload = {
      ...DEFAULT_USER_SETTINGS,
      layout: {
        ...DEFAULT_USER_SETTINGS.layout,
        problemCollapsed: false,
        problemWidthPct: 28,
        rightActiveTab: "chat",
      },
      editor: {
        ...DEFAULT_USER_SETTINGS.editor,
        minimap: true,
        tabSize: 4,
        wordWrap: "on",
      },
    };

    const putRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send(updatedPayload);
    expect(putRes.status).toBe(200);
    expect(putRes.body).toEqual(updatedPayload);

    const secondGet = await agent.get("/api/v1/me/settings");
    expect(secondGet.status).toBe(200);
    expect(secondGet.body).toEqual(updatedPayload);

    // Ensure GET /api/v1/me exact DTO keys are unaffected
    const meRes = await agent.get("/api/v1/me");
    expect(meRes.status).toBe(200);
    expect(Object.keys(meRes.body).sort()).toEqual([
      "createdAt",
      "displayName",
      "email",
      "id",
      "provider",
      "role",
    ]);
  });

  it("isolates settings independently per user", async () => {
    const agentA = await getAuthenticatedAgent("User Alpha");
    const agentB = await getAuthenticatedAgent("User Beta");

    await agentA
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        editor: { ...DEFAULT_USER_SETTINGS.editor, minimap: true, tabSize: 8 },
      });

    const resB = await agentB.get("/api/v1/me/settings");
    expect(resB.status).toBe(200);
    expect(resB.body.editor.minimap).toBe(false);
    expect(resB.body.editor.tabSize).toBe(2);
    expect(resB.body.appearance.theme).toBe("dark");

    const putAppearanceRes = await agentA
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        editor: {
          ...DEFAULT_USER_SETTINGS.editor,
          bracketPairColorization: false,
          keymap: "vim",
        },
        appearance: {
          theme: "dracula",
          fontFamily: "fira-code",
          fontSize: 18,
          fontLigatures: false,
          lineSpacing: "relaxed",
          uiScale: 115,
        },
      });
    expect(putAppearanceRes.status).toBe(200);
    expect(putAppearanceRes.body.appearance.theme).toBe("dracula");
    expect(putAppearanceRes.body.appearance.fontFamily).toBe("fira-code");
    expect(putAppearanceRes.body.appearance.fontSize).toBe(18);
    expect(putAppearanceRes.body.editor.bracketPairColorization).toBe(false);
    expect(putAppearanceRes.body.editor.keymap).toBe("vim");

    const putCatppuccin = await agentA
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        appearance: {
          ...DEFAULT_USER_SETTINGS.appearance,
          theme: "catppuccin-mocha",
        },
      });
    expect(putCatppuccin.status).toBe(200);
    expect(putCatppuccin.body.appearance.theme).toBe("catppuccin-mocha");

    const putGithubLight = await agentB
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        appearance: {
          ...DEFAULT_USER_SETTINGS.appearance,
          theme: "github-light",
        },
      });
    expect(putGithubLight.status).toBe(200);
    expect(putGithubLight.body.appearance.theme).toBe("github-light");
  });

  it("rejects payloads exceeding 16 KB with 413 PAYLOAD_TOO_LARGE", async () => {
    const agent = await getAuthenticatedAgent("Oversize User");
    const bigString = "x".repeat(USER_SETTINGS_MAX_BYTES + 256);

    const res = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        oversizeBlob: bigString,
      });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("rejects unknown top-level keys (including appearance), unknown nested keys, non-object bodies, and invalid field values with 400 VALIDATION_ERROR", async () => {
    const agent = await getAuthenticatedAgent("Strict User");

    const unknownRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        unexpectedTopLevel: true,
      });
    expect(unknownRes.status).toBe(400);
    expect(unknownRes.body.error.code).toBe("VALIDATION_ERROR");

    const appearanceRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, theme: "midnight" },
      });
    expect(appearanceRes.status).toBe(400);
    expect(appearanceRes.body.error.code).toBe("VALIDATION_ERROR");

    const appearanceExtraRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, unknownKey: 123 },
      });
    expect(appearanceExtraRes.status).toBe(400);
    expect(appearanceExtraRes.body.error.code).toBe("VALIDATION_ERROR");

    const nestedLayoutRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        layout: { ...DEFAULT_USER_SETTINGS.layout, unknownPane: 20 },
      });
    expect(nestedLayoutRes.status).toBe(400);
    expect(nestedLayoutRes.body.error.code).toBe("VALIDATION_ERROR");

    const nestedEditorRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        editor: { ...DEFAULT_USER_SETTINGS.editor, unknownFlag: true },
      });
    expect(nestedEditorRes.status).toBe(400);
    expect(nestedEditorRes.body.error.code).toBe("VALIDATION_ERROR");

    const arrayBodyRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send(["not-an-object"]);
    expect(arrayBodyRes.status).toBe(400);
    expect(arrayBodyRes.body.error.code).toBe("VALIDATION_ERROR");

    const badTabRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        editor: { ...DEFAULT_USER_SETTINGS.editor, tabSize: 5 },
      });
    expect(badTabRes.status).toBe(400);
    expect(badTabRes.body.error.code).toBe("VALIDATION_ERROR");

    const badKeymapRes = await agent
      .put("/api/v1/me/settings")
      .set("X-Requested-With", "pairprep")
      .send({
        ...DEFAULT_USER_SETTINGS,
        editor: { ...DEFAULT_USER_SETTINGS.editor, keymap: "emacs" },
      });
    expect(badKeymapRes.status).toBe(400);
    expect(badKeymapRes.body.error.code).toBe("VALIDATION_ERROR");
  });
});
