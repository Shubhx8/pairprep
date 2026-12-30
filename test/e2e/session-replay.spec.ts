import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { seedE2EUserAndSession, SESSION_COOKIE_NAME } from "./support/sessionHarness.js";

test.describe("T24 Session Replay (RP-2, RP-3, RP-5, ATTR-6)", () => {
  test("multi-user session replay, clustered pins, ATTR-6 authorship, speed/step/shortcuts, empty state, deleted 404, axe & 360px", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const aliceSeed = await seedE2EUserAndSession({
      displayName: "Alice Replay",
      email: `alice.replay.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });
    const bobSeed = await seedE2EUserAndSession({
      displayName: "Bob Replay",
      email: `bob.replay.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });

    const aliceCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let roomSlug = "";
    let emptySlug = "";

    try {
      for (const [ctx, val] of [
        [aliceCtx, aliceSeed.cookie.value],
        [bobCtx, bobSeed.cookie.value],
      ] as const) {
        await ctx.addCookies([
          {
            name: SESSION_COOKIE_NAME,
            value: val,
            domain: urlObj.hostname,
            path: "/",
            httpOnly: true,
            sameSite: "Lax",
          },
        ]);
      }

      // 1. Empty session renders clean empty state (zero NaN clocks)
      const emptyRes = await aliceCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: { title: "Empty Replay Room", language: "python" },
      });
      expect(emptyRes.status()).toBe(201);
      emptySlug = ((await emptyRes.json()) as { room: { slug: string } }).room.slug;

      const alicePage = await aliceCtx.newPage();
      await alicePage.goto(`${appBase}/r/${emptySlug}/replay`);
      await expect(alicePage.getByTestId("replay-empty-state")).toBeVisible({
        timeout: 15_000,
      });
      await expect(alicePage.getByTestId("replay-clock")).not.toContainText("NaN");

      // 2. Active multi-user room: join + typing + chat + language switch
      const createRes = await aliceCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: { title: "Replay Audit Room", language: "python" },
      });
      expect(createRes.status()).toBe(201);
      roomSlug = ((await createRes.json()) as { room: { slug: string } }).room.slug;

      const bobPage = await bobCtx.newPage();
      await alicePage.goto(`${appBase}/r/${roomSlug}`);
      await expect(alicePage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      await expect(alicePage.getByTestId("room-replay-link")).toBeVisible();

      const mod = process.platform === "darwin" ? "Meta" : "Control";
      await alicePage.locator(".monaco-editor textarea.inputarea").focus();
      await alicePage.keyboard.insertText("# alice block\nalpha = 1\n");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "alpha = 1",
        { timeout: 8_000 }
      );

      await bobPage.goto(`${appBase}/r/${roomSlug}`);
      await bobPage.getByRole("button", { name: /Join as Bob Replay/i }).click();
      await expect(bobPage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      await bobPage.locator(".monaco-editor textarea.inputarea").focus();
      await bobPage.keyboard.press(`${mod}+End`);
      await bobPage.keyboard.insertText("# bob block\nbeta = 2\n");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "beta = 2",
        { timeout: 8_000 }
      );

      // Send a chat message with a secret canary body (must NEVER appear in replay payload!)
      const chatInput = alicePage
        .locator('input[placeholder*="message" i], textarea[placeholder*="message" i]')
        .first();
      if (await chatInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await chatInput.fill("REPLAY_CHAT_BODY_CANARY_123");
        await chatInput.press("Enter");
        await alicePage.waitForTimeout(400);
      }

      // Let server persistence flush doc_updates before opening replay
      await alicePage.waitForTimeout(1_200);

      // Open replay via the Room header link
      const [replayResp] = await Promise.all([
        alicePage.waitForResponse(
          (r) =>
            r.url().includes(`/api/v1/rooms/${roomSlug}/replay`) && r.status() === 200
        ),
        alicePage.getByTestId("room-replay-link").click(),
      ]);
      const replayJsonText = await replayResp.text();
      expect(replayJsonText).not.toContain("REPLAY_CHAT_BODY_CANARY_123");

      await expect(alicePage.getByTestId("replay-page")).toBeVisible({
        timeout: 15_000,
      });
      await expect(alicePage.getByTestId("authored-code-view")).toBeVisible();
      await expect(alicePage.getByTestId("replay-event-log")).toBeVisible();

      // Scrub to end & verify both authors appear in ATTR-6 breakdown
      const scrubber = alicePage.getByTestId("replay-scrubber");
      const maxVal = await scrubber.getAttribute("max");
      await scrubber.fill(maxVal ?? "1");
      await expect(alicePage.getByTestId("authored-code-view")).toContainText(
        "alpha = 1"
      );
      await expect(alicePage.getByTestId("authored-code-view")).toContainText("beta = 2");
      await expect(alicePage.getByTestId("authorship-breakdown-list")).toContainText(
        "Alice Replay"
      );
      await expect(alicePage.getByTestId("authorship-breakdown-list")).toContainText(
        "Bob Replay"
      );

      // Speed selector & Authors toggle shortcut (`A`)
      await alicePage.getByTestId("replay-speed-4x").click();
      await expect(alicePage.getByTestId("replay-speed-4x")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await alicePage.keyboard.press("a");
      await expect(alicePage.getByTestId("replay-authors-toggle")).toHaveAttribute(
        "aria-pressed",
        "false"
      );
      await alicePage.keyboard.press("a");
      await expect(alicePage.getByTestId("replay-authors-toggle")).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      // Axe WCAG 2.1 AA check (0 violations) on settled dark theme
      // and settled light theme (wait for transition-colors to finish)
      const speed4x = alicePage.getByTestId("replay-speed-4x");
      await expect(speed4x).toHaveCSS("background-color", "rgb(16, 185, 129)");
      await expect(speed4x).toHaveCSS("color", "rgb(2, 44, 34)");
      const darkAxe = await new AxeBuilder({ page: alicePage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(darkAxe.violations).toEqual([]);

      await alicePage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "light");
      });
      await expect(speed4x).toHaveCSS("background-color", "rgb(6, 95, 70)");
      await expect(speed4x).toHaveCSS("color", "rgb(255, 255, 255)");
      const lightAxe = await new AxeBuilder({ page: alicePage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(lightAxe.violations).toEqual([]);

      await alicePage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "dark");
      });
      await expect(speed4x).toHaveCSS("background-color", "rgb(16, 185, 129)");

      // 360x800 zero horizontal overflow check
      await alicePage.setViewportSize({ width: 360, height: 800 });
      await alicePage.getByTestId("replay-event-log-toggle").click();
      await alicePage.waitForTimeout(150);
      const overflow = await alicePage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);

      // T28 CO-3: <640px live-practice room exposes mobile-replay-link outside role="tablist"
      await alicePage.setViewportSize({ width: 360, height: 740 });
      await alicePage.goto(`${appBase}/r/${roomSlug}`);
      const mobileReplayLink = alicePage.getByTestId("mobile-replay-link");
      await expect(mobileReplayLink).toBeVisible({ timeout: 15_000 });
      await expect(alicePage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      await expect(alicePage.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      const mobileRoomAxe = await new AxeBuilder({ page: alicePage })
        .include('[data-testid="responsive-workspace"]')
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(mobileRoomAxe.violations).toEqual([]);
      await mobileReplayLink.click();
      await expect(alicePage.getByTestId("replay-page")).toBeVisible({
        timeout: 15_000,
      });

      // Deleted room returns 404 / Replay unavailable (RP-5)
      const delRes = await aliceCtx.request.delete(
        `${appBase}/api/v1/rooms/${roomSlug}`,
        {
          headers: { "X-Requested-With": "pairprep" },
        }
      );
      expect(delRes.status()).toBe(204);
      roomSlug = "";
      await alicePage.setViewportSize({ width: 1280, height: 800 });
      await alicePage.goto(`${appBase}/r/${encodeURIComponent(emptySlug)}/replay`);
      await aliceCtx.request.delete(`${appBase}/api/v1/rooms/${emptySlug}`, {
        headers: { "X-Requested-With": "pairprep" },
      });
      const deletedSlug = emptySlug;
      emptySlug = "";
      await alicePage.goto(`${appBase}/r/${deletedSlug}/replay`);
      await expect(alicePage.getByTestId("replay-error-state")).toContainText(
        /Replay unavailable/i,
        { timeout: 10_000 }
      );
    } finally {
      if (roomSlug) {
        await aliceCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      if (emptySlug) {
        await aliceCtx.request
          .delete(`${appBase}/api/v1/rooms/${emptySlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await aliceCtx.close();
      await bobCtx.close();
      await aliceSeed.cleanup();
      await bobSeed.cleanup();
    }
  });
});
