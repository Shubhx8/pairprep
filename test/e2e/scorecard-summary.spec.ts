import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

test.describe("T25 Scorecard, Summary Page, Share Links, Export & Self-Reflection", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("interviewer rates & autosaves, End auto-opens Summary, candidate reflection private, share+replay work & revoke 404s, axe & 360px", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);
    const PRIVATE_NOTE = "T25_CANDIDATE_PRIVATE_NOTE_CANARY";

    const seed = await seedE2EUserAndSession({
      displayName: "Interviewer T25",
      email: `int.t25.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });
    const intCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const candCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const shareCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    await intCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: seed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const intPage = await intCtx.newPage();
    const candPage = await candCtx.newPage();
    const sharePage = await shareCtx.newPage();
    let roomSlug = "";

    try {
      await intPage.goto(`${appBase}/dashboard`);
      await intPage
        .getByRole("button", { name: /new room|create room/i })
        .first()
        .click();
      await intPage.getByTestId("room-mode-interview").click();
      await intPage.locator("#room-title").fill("T25 Summary E2E");
      await intPage.getByTestId("create-room-submit").click();
      await intPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/);
      roomSlug = intPage.url().split("/r/")[1]!.split("?")[0]!;

      await candPage.goto(`${appBase}/r/${roomSlug}`);
      await candPage.locator("#guest-name").fill("Candidate T25");
      await candPage.getByRole("button", { name: /join/i }).click();
      await candPage.getByTestId("candidate-ready-toggle").click();
      await expect(intPage.getByTestId("start-interview-button")).toBeEnabled({
        timeout: 10_000,
      });
      await intPage.getByTestId("start-interview-button").click();
      await expect(intPage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });

      // Candidate writes code
      await candPage.locator(".monaco-editor textarea.inputarea").focus();
      await candPage.keyboard.insertText("def answer():\n    return 42\n");
      await expect(intPage.locator(".monaco-editor .view-lines")).toContainText(
        "return 42",
        { timeout: 10_000 }
      );

      // Interviewer opens Scorecard panel, rates, enters comment & closes before End (flush test)
      await intPage.getByTestId("room-scorecard-button").click();
      await expect(intPage.getByTestId("scorecard-panel")).toBeVisible();
      await intPage.getByTestId("scorecard-rate-problemSolving-4").click();
      await intPage.getByTestId("scorecard-rate-codeQuality-5").click();
      await intPage
        .getByTestId("scorecard-comments-input")
        .fill("Clear solution and fast pass.");
      await intPage.getByRole("button", { name: "Close scorecard" }).click();

      // End session -> BOTH auto-navigate to /r/:slug/summary (INT-8)
      await intPage.getByTestId("end-session-button").click();
      await intPage
        .getByRole("button", { name: /^End Session$/i })
        .last()
        .click();
      await intPage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 10_000,
      });
      await candPage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 10_000,
      });

      await expect(intPage.getByTestId("summary-page")).toBeVisible();
      await expect(intPage.getByTestId("summary-average-score")).toContainText(
        "4.5 / 5.0"
      );
      await expect(candPage.getByTestId("summary-average-score")).toContainText(
        "4.5 / 5.0"
      );
      await expect(intPage.getByTestId("authored-code-view")).toContainText("return 42");

      // Candidate saves private self-reflection (SC-5)
      await candPage.getByTestId("candidate-reflection-input").fill(PRIVATE_NOTE);
      await expect(candPage.getByTestId("reflection-save-status")).toContainText(
        /Saved/i,
        { timeout: 10_000 }
      );

      // Markdown export triggers download with clean filename (SC-4)
      const [dl] = await Promise.all([
        intPage.waitForEvent("download"),
        intPage.getByTestId("summary-export-md-button").click(),
      ]);
      expect(dl.suggestedFilename()).toBe("t25-summary-e2e-summary.md");

      // Axe checks on settled dark & light Summary page
      const darkSummaryAxe = await new AxeBuilder({ page: intPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(darkSummaryAxe.violations).toEqual([]);

      await intPage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "light");
      });
      await expect(intPage.getByTestId("summary-share-button")).toHaveCSS(
        "background-color",
        "rgb(6, 95, 70)"
      );
      const lightSummaryAxe = await new AxeBuilder({ page: intPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(lightSummaryAxe.violations).toEqual([]);

      await intPage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "dark");
      });
      await expect(intPage.getByTestId("summary-share-button")).toHaveCSS(
        "background-color",
        "rgb(16, 185, 129)"
      );

      // Share link creation -> incognito opens /s/:token -> Replay pass-through -> back to Summary
      await intPage.getByTestId("summary-share-button").click();
      await expect(intPage.getByTestId("share-summary-modal")).toBeVisible();
      await intPage.getByTestId("share-link-create-button").click();
      const shareUrl = await intPage
        .getByTestId("share-link-url-input")
        .inputValue({ timeout: 10_000 });
      const tokenPath = new URL(shareUrl).pathname;

      await sharePage.goto(`${appBase}${tokenPath}`);
      await expect(sharePage.getByTestId("summary-shared-badge")).toBeVisible();
      await expect(sharePage.getByTestId("summary-page")).not.toContainText(PRIVATE_NOTE);
      await sharePage.getByTestId("summary-replay-link").click();
      await expect(sharePage.getByTestId("replay-page")).toBeVisible({
        timeout: 15_000,
      });

      // Axe check on open ShareSummaryModal (dark)
      const darkAxe = await new AxeBuilder({ page: intPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(darkAxe.violations).toEqual([]);

      // Mobile 360x800 zero horizontal overflow check
      await sharePage.goto(`${appBase}${tokenPath}`);
      await sharePage.setViewportSize({ width: 360, height: 800 });
      await expect(sharePage.getByTestId("summary-page")).toBeVisible();
      const overflow = await sharePage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);

      // Revoke -> instant 404 / Summary unavailable
      await intPage.getByTestId("share-link-revoke-button").click();
      await sharePage.reload();
      await expect(sharePage.getByTestId("summary-error-state")).toContainText(
        "Summary unavailable",
        { timeout: 10_000 }
      );
    } finally {
      if (roomSlug) {
        await intPage
          .evaluate(async (s) => {
            await fetch(`/api/v1/rooms/${s}`, {
              method: "DELETE",
              headers: { "X-Requested-With": "pairprep" },
            });
          }, roomSlug)
          .catch(() => {});
      }
      await intCtx.close();
      await candCtx.close();
      await shareCtx.close();
      await seed.cleanup();
    }
  });
});
