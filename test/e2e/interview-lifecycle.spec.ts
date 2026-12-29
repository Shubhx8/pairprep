import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

async function parseDisplayedSeconds(page: Page): Promise<number> {
  const text =
    (await page.getByTestId("interview-timer-text").textContent())?.trim() ?? "";
  const parts = text.split(":").map(Number);
  if (parts.length === 3) {
    return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  }
  if (parts.length === 2) {
    return parts[0]! * 60 + parts[1]!;
  }
  throw new Error(`Unexpected timer text: "${text}"`);
}

test.describe("T20 Interview Mode Lifecycle, Timer Skew, UIX-9 & Mobile", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("runs full 1:1 interview flow with <=1s clock-skew agreement, Pause/Extend, Autocomplete Off, End lock, 0 axe violations, and 360px layout", async ({
    browser,
    baseURL,
  }) => {
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const seed = await seedE2EUserAndSession({
      displayName: "Interviewer T20",
      email: `int.t20.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });
    const interviewerCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    await interviewerCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: seed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const candidateCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    // Inject +10 minute client clock skew on Candidate browser before navigation (INT-3)
    await candidateCtx.addInitScript(() => {
      const SKEW_MS = 10 * 60 * 1000;
      const origNow = Date.now.bind(Date);
      Date.now = () => origNow() + SKEW_MS;
    });

    const interviewerPage = await interviewerCtx.newPage();
    const candidatePage = await candidateCtx.newPage();
    let roomSlug = "";

    try {
      // 1. Interviewer creates a 60-minute Interview room via CreateRoomDialog (verifies HH:MM:SS)
      await interviewerPage.goto(`${appBase}/dashboard`);
      await interviewerPage
        .getByRole("button", { name: /new room|create room/i })
        .first()
        .click();
      await interviewerPage.getByTestId("room-mode-interview").click();
      await interviewerPage.getByTestId("time-preset-60").click();
      await interviewerPage.locator("#room-title").fill("T20 E2E Mock Interview");
      await interviewerPage.getByTestId("create-room-submit").click();

      await interviewerPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/);
      roomSlug = interviewerPage.url().split("/r/")[1]!.split("?")[0]!;

      await expect(interviewerPage.getByTestId("interview-lobby")).toBeVisible();
      await expect(interviewerPage.getByTestId("interview-timer-text")).toHaveText(
        "01:00:00"
      );
      await expect(interviewerPage.getByTestId("start-interview-button")).toBeDisabled();

      // 2. Candidate joins via share link as guest
      await candidatePage.goto(`${appBase}/r/${roomSlug}`);
      await candidatePage.locator("#guest-name").fill("Candidate T20");
      await candidatePage.getByRole("button", { name: /join/i }).click();

      await expect(candidatePage.getByTestId("interview-lobby")).toBeVisible();
      await expect(candidatePage.getByTestId("candidate-ready-toggle")).toBeVisible();

      // Candidate clicks Ready -> Interviewer Start button enables
      await candidatePage.getByTestId("candidate-ready-toggle").click();
      await expect(interviewerPage.getByTestId("start-interview-button")).toBeEnabled({
        timeout: 10_000,
      });

      // 3. Interviewer starts interview -> lobby closes, timer counts down on both
      await interviewerPage.getByTestId("start-interview-button").click();
      await expect(interviewerPage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });
      await expect(candidatePage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });

      // 4. INT-3 clock skew proof: despite +10 min Date.now() skew on Candidate, timers match within <= 1s
      await interviewerPage.waitForTimeout(1200);
      const [intSec, candSec] = await Promise.all([
        parseDisplayedSeconds(interviewerPage),
        parseDisplayedSeconds(candidatePage),
      ]);
      expect(Math.abs(intSec - candSec)).toBeLessThanOrEqual(1);

      // 5. Pause, Extend +5m & Resume
      await interviewerPage.getByTestId("interview-timer-pill").click();
      await interviewerPage.getByTestId("timer-pause-button").click();
      await expect(interviewerPage.getByTestId("interview-timer-pill")).toContainText(
        "Paused"
      );
      const pausedBefore = await parseDisplayedSeconds(interviewerPage);

      await interviewerPage.getByTestId("interview-timer-pill").click();
      await interviewerPage.getByTestId("timer-extend-5m-button").click();
      await expect
        .poll(async () => await parseDisplayedSeconds(interviewerPage))
        .toBeGreaterThanOrEqual(pausedBefore + 298);

      await interviewerPage.getByTestId("interview-timer-pill").click();
      await interviewerPage.getByTestId("timer-resume-button").click();
      await expect(interviewerPage.getByTestId("interview-timer-pill")).not.toContainText(
        "Paused",
        { timeout: 10_000 }
      );
      const resumedStart = await parseDisplayedSeconds(interviewerPage);
      await expect
        .poll(async () => await parseDisplayedSeconds(interviewerPage), {
          timeout: 5_000,
        })
        .toBeLessThan(resumedStart);

      // 5b. INT-7: Toggle Candidate Can Edit -> Locked -> Can Edit (live browser lock/unlock)
      const candInput = candidatePage.locator(".monaco-editor textarea.inputarea");
      await interviewerPage.getByTestId("toggle-candidate-edit").click();
      await expect(interviewerPage.getByTestId("toggle-candidate-edit")).toContainText(
        "Locked"
      );
      await expect(candidatePage.getByText("Read-Only", { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await candInput.focus();
      await candidatePage.keyboard.type("LOCKED_BLOCKED");
      await candidatePage.waitForTimeout(200);
      await expect(candidatePage.locator(".monaco-editor .view-lines")).not.toContainText(
        "LOCKED_BLOCKED"
      );

      await interviewerPage.getByTestId("toggle-candidate-edit").click();
      await expect(interviewerPage.getByTestId("toggle-candidate-edit")).toContainText(
        "Can Edit"
      );
      await expect(candidatePage.getByText("Read-Only", { exact: true })).toBeHidden({
        timeout: 10_000,
      });
      await candInput.focus();
      await candidatePage.keyboard.type("# unlocked_ok");
      await expect(candidatePage.locator(".monaco-editor .view-lines")).toContainText(
        "unlocked_ok",
        { timeout: 10_000 }
      );

      // 6. UIX-9: Toggle Autocomplete Off -> badge visible to both & Ctrl+Space suppressed for candidate
      await interviewerPage.getByTestId("toggle-autocomplete").click();
      await expect(interviewerPage.getByTestId("status-bar-autocomplete")).toContainText(
        "Autocomplete: Off"
      );
      await expect(candidatePage.getByTestId("status-bar-autocomplete")).toContainText(
        "Autocomplete: Off",
        { timeout: 10_000 }
      );

      await candInput.focus();
      await candidatePage.keyboard.press("Control+Space");
      await candidatePage.waitForTimeout(300);
      await expect(candidatePage.locator(".suggest-widget.visible")).toHaveCount(0);

      // 7. Accessibility check (WCAG 2.1 AA, 0 violations)
      // Wait for transient T13 remote-edit highlight fade (HIGHLIGHT_DURATION_MS = 2000ms) to clear before Axe
      await expect(interviewerPage.locator(".pairprep-remote-edit")).toHaveCount(0, {
        timeout: 6_000,
      });
      const axeResults = await new AxeBuilder({ page: interviewerPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axeResults.violations).toEqual([]);

      // 8. 360px mobile overflow check on BOTH candidate and interviewer viewports
      await candidatePage.setViewportSize({ width: 360, height: 740 });
      await interviewerPage.setViewportSize({ width: 360, height: 740 });
      await candidatePage.waitForTimeout(300);
      await expect(
        interviewerPage.getByTestId("toggle-candidate-edit-mobile")
      ).toBeVisible();
      await expect(
        interviewerPage.getByTestId("toggle-autocomplete-mobile")
      ).toBeVisible();
      const [candOverflow, intOverflow] = await Promise.all([
        candidatePage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        ),
        interviewerPage.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        ),
      ]);
      expect(candOverflow).toBeLessThanOrEqual(0);
      expect(intOverflow).toBeLessThanOrEqual(0);
      await interviewerPage.setViewportSize({ width: 1280, height: 800 });
      await candidatePage.setViewportSize({ width: 1280, height: 800 });

      // 9. End session -> both auto-navigate to Summary (INT-8) and room remains read-only
      await interviewerPage.getByTestId("end-session-button").click();
      await interviewerPage
        .getByRole("button", { name: /^End Session$/i })
        .last()
        .click();
      await interviewerPage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 10_000,
      });
      await candidatePage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 10_000,
      });
      await expect(interviewerPage.getByTestId("summary-page")).toBeVisible();
      await expect(candidatePage.getByTestId("summary-page")).toBeVisible();

      await interviewerPage.getByTestId("summary-back-to-room").click();
      await candidatePage.getByTestId("summary-back-to-room").click();
      await expect(interviewerPage.getByTestId("room-ended-banner")).toBeVisible({
        timeout: 10_000,
      });
      await expect(candidatePage.getByTestId("room-ended-banner")).toBeVisible({
        timeout: 10_000,
      });
    } finally {
      if (roomSlug) {
        await interviewerPage
          .evaluate(async (s) => {
            await fetch(`/api/v1/rooms/${s}`, {
              method: "DELETE",
              headers: { "X-Requested-With": "pairprep" },
            });
          }, roomSlug)
          .catch(() => {});
      }
      await interviewerCtx.close();
      await candidateCtx.close();
      await seed.cleanup();
    }
  });
});
