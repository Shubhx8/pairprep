import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import mongoose from "mongoose";
import {
  E2E_MONGODB_URI,
  seedE2EUserAndSession,
  validateE2EDatabaseUri,
} from "./support/sessionHarness.js";

async function setThemePolarity(page: Page, theme: "dark" | "light") {
  await page.evaluate((t) => {
    document.documentElement.setAttribute("data-theme", t);
  }, theme);
  await page.waitForTimeout(100);
}

test.describe("T31 Owner Metrics Page (MET-1) & SEC-7 User Status UI", () => {
  test("non-owner gets 403 & hidden nav; owner sees 7d/30d/refresh, SEC-7 disable/enable, 0 axe violations (dark & light) & 0px 360px overflow", async ({
    browser,
  }) => {
    validateE2EDatabaseUri(E2E_MONGODB_URI);

    const owner = await seedE2EUserAndSession({
      displayName: "E2E Owner Admin",
      role: "owner-admin",
    });
    const standardUser = await seedE2EUserAndSession({
      displayName: "E2E Regular User",
      role: "user",
    });
    const targetUser = await seedE2EUserAndSession({
      displayName: "E2E Target Member",
      role: "user",
    });

    const conn = await mongoose
      .createConnection(E2E_MONGODB_URI, { serverSelectionTimeoutMS: 3000 })
      .asPromise();

    const practiceRoomId = new mongoose.Types.ObjectId();
    const interviewRoomId = new mongoose.Types.ObjectId();
    const scorecardId = new mongoose.Types.ObjectId();
    const submissionId = new mongoose.Types.ObjectId();
    const seededEventIds: mongoose.Types.ObjectId[] = [];
    const now = new Date();

    // Surgical Fix #4: seed ALL rooms, scorecards, submissions, and events BEFORE owner visits /admin/metrics
    try {
      await conn.collection("rooms").insertMany([
        {
          _id: practiceRoomId,
          slug: `e2e-met-prac-${Date.now()}`,
          title: "E2E Metrics Practice Room",
          type: "practice",
          ownerId: owner.userId,
          language: "python",
          status: "open",
          memberCount: 1,
          memberCountUpdatedAt: now,
          lastActivityAt: now,
          createdAt: now,
        },
        {
          _id: interviewRoomId,
          slug: `e2e-met-int-${Date.now()}`,
          title: "E2E Metrics Interview Room",
          type: "interview",
          ownerId: owner.userId,
          language: "python",
          status: "ended",
          memberCount: 2,
          memberCountUpdatedAt: now,
          lastActivityAt: now,
          startedAt: new Date(now.getTime() - 30 * 60_000),
          endedAt: now,
          createdAt: new Date(now.getTime() - 40 * 60_000),
        },
      ]);

      await conn.collection("scorecards").insertOne({
        _id: scorecardId,
        roomId: String(interviewRoomId),
        interviewerId: owner.userId,
        candidateId: standardUser.userId,
        scores: { problemSolving: 4, codeQuality: 4, communication: 5, edgeCases: 4 },
        comments: "Strong E2E session",
        version: 1,
        updatedAt: now,
      });

      await conn.collection("submissions").insertOne({
        _id: submissionId,
        roomId: String(interviewRoomId),
        problemId: String(new mongoose.Types.ObjectId()),
        userId: standardUser.userId,
        submittedBy: {
          id: standardUser.userId,
          displayName: "E2E Regular User",
          type: "user",
        },
        language: "python",
        codeHash: "a".repeat(64),
        status: "finished",
        totalTests: 2,
        passedTests: 2,
        verdictSummary: "Accepted",
        totalDurationMs: 420,
        perTest: [],
        judgedBy: "runner-per-test-v1",
        ts: now,
        finishedAt: now,
      });

      const evtDocs = [
        {
          _id: new mongoose.Types.ObjectId(),
          roomId: String(practiceRoomId),
          userId: standardUser.userId,
          type: "join",
          payload: {},
          ts: now,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          roomId: String(practiceRoomId),
          userId: standardUser.userId,
          type: "run",
          payload: {},
          ts: now,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          roomId: String(interviewRoomId),
          userId: standardUser.userId,
          type: "submit",
          payload: {},
          ts: now,
        },
      ];
      for (const e of evtDocs) seededEventIds.push(e._id);
      await conn.collection("events").insertMany(evtDocs);

      // 1. Standard user: hidden nav link + direct /admin/metrics shows 403 Access Restricted
      const userCtx = await browser.newContext();
      await userCtx.addCookies([
        {
          name: standardUser.cookie.name,
          value: standardUser.cookie.value,
          domain: "localhost",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      const userPage = await userCtx.newPage();
      const adminCallsByNonOwner: string[] = [];
      userPage.on("request", (req) => {
        if (req.url().includes("/api/v1/admin/")) adminCallsByNonOwner.push(req.url());
      });
      await userPage.goto("/dashboard");
      await expect(userPage.getByTestId("nav-admin-metrics")).toHaveCount(0);
      await userPage.goto("/admin/metrics");
      await expect(userPage.getByTestId("admin-metrics-forbidden")).toBeVisible();
      expect(adminCallsByNonOwner).toEqual([]);
      await userCtx.close();

      // 2. Owner-admin: nav link visible -> /admin/metrics -> 7d/30d/Refresh -> SEC-7 disable/enable
      const ownerCtx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      await ownerCtx.addCookies([
        {
          name: owner.cookie.name,
          value: owner.cookie.value,
          domain: "localhost",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      const page = await ownerCtx.newPage();
      await page.goto("/dashboard");
      await expect(page.getByTestId("nav-admin-metrics")).toBeVisible();
      await page.getByTestId("nav-admin-metrics").click();
      await expect(page.getByTestId("owner-metrics-page")).toBeVisible();

      // Wait for metrics & users to finish rendering
      await expect(page.getByTestId("live-snapshot-badge")).toHaveText(
        /Live since last restart/
      );
      await expect(page.getByText("Not tracked yet").first()).toBeVisible();
      await expect(page.getByTestId("metrics-window-7d")).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      // Toggle 30d and verify 7d-TTL guest note
      await page.getByTestId("metrics-window-30d").click();
      await expect(page.getByTestId("metrics-window-30d")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(page.getByTestId("guest-retention-note")).toContainText(
        "7 days via TTL"
      );

      // Refresh triggers ?refresh=true
      const refreshReq = page.waitForRequest((req) =>
        req.url().includes("/api/v1/admin/metrics?window=30d&refresh=true")
      );
      await page.getByTestId("metrics-refresh-button").click();
      await refreshReq;
      await expect(page.getByTestId("owner-metrics-page")).toBeVisible();

      // SEC-7: owner's own row disable button must be disabled
      await expect(page.getByTestId(`admin-user-toggle-${owner.userId}`)).toBeDisabled();

      // Search target user, disable -> confirm modal -> badge flips -> re-enable
      await page.getByTestId("admin-users-search").fill("E2E Target Member");
      const targetRow = page.getByTestId(`admin-user-row-${targetUser.userId}`);
      await expect(targetRow).toBeVisible();
      await page.getByTestId(`admin-user-toggle-${targetUser.userId}`).click();
      await page.getByTestId("admin-user-confirm-button").click();
      await expect(targetRow).toContainText("Disabled");

      await page.getByTestId(`admin-user-toggle-${targetUser.userId}`).click();
      await page.getByTestId("admin-user-confirm-button").click();
      await expect(targetRow).toContainText("Active");

      // Dark & Light WCAG 2.1 AA axe scan (0 violations)
      await setThemePolarity(page, "dark");
      const darkAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(darkAxe.violations).toEqual([]);

      await setThemePolarity(page, "light");
      const lightAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(lightAxe.violations).toEqual([]);

      // 360x800 mobile horizontal overflow === 0px
      await page.setViewportSize({ width: 360, height: 800 });
      await page.waitForTimeout(150);
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(0);

      await ownerCtx.close();
    } finally {
      await conn
        .collection("events")
        .deleteMany({ _id: { $in: seededEventIds } })
        .catch(() => {});
      await conn
        .collection("submissions")
        .deleteOne({ _id: submissionId })
        .catch(() => {});
      await conn
        .collection("scorecards")
        .deleteOne({ _id: scorecardId })
        .catch(() => {});
      await conn
        .collection("rooms")
        .deleteMany({ _id: { $in: [practiceRoomId, interviewRoomId] } })
        .catch(() => {});
      await conn.close().catch(() => {});
      await owner.cleanup();
      await standardUser.cleanup();
      await targetUser.cleanup();
    }
  });
});
