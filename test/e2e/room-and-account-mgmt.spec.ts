import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

test.describe("T26 Room Management & Account Deletion", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("rename, zero-flicker link rotation, ownership transfer, axe & 360px", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const appBase = baseURL || "http://localhost:5174";
    const hostname = new URL(appBase).hostname;

    const ownerSeed = await seedE2EUserAndSession({
      displayName: "Owner T26",
      email: `owner.t26.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });
    const peerSeed = await seedE2EUserAndSession({
      displayName: "Peer T26",
      email: `peer.t26.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const peerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ownerCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: ownerSeed.cookie.value,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await peerCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: peerSeed.cookie.value,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const ownerPage = await ownerCtx.newPage();
    const peerPage = await peerCtx.newPage();

    try {
      await ownerPage.goto(`${appBase}/dashboard`);
      await ownerPage
        .getByRole("button", { name: /new room|create room/i })
        .first()
        .click();
      await ownerPage.locator("#room-title").fill("T26 Practice Room");
      await ownerPage.getByTestId("create-room-submit").click();
      await ownerPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/);
      const oldSlug = ownerPage.url().split("/r/")[1]!.split("?")[0]!;

      await peerPage.goto(`${appBase}/r/${oldSlug}`);
      await peerPage.getByRole("button", { name: /join as peer t26/i }).click();
      await expect(ownerPage.locator(".monaco-editor textarea.inputarea")).toBeVisible({
        timeout: 15_000,
      });
      await expect(peerPage.locator(".monaco-editor textarea.inputarea")).toBeVisible({
        timeout: 15_000,
      });

      // Type a marker in Monaco to prove zero reload / keystroke loss across link rotation
      await ownerPage.locator(".monaco-editor textarea.inputarea").focus();
      await ownerPage.keyboard.insertText("# T26_ROTATE_KEEP\n");
      await expect(peerPage.locator(".monaco-editor .view-lines")).toContainText(
        "T26_ROTATE_KEEP",
        { timeout: 10_000 }
      );

      // Open RoomSettingsModal (dark desktop axe check)
      await ownerPage.getByTestId("room-settings-button").click();
      const modal = ownerPage.getByTestId("room-settings-modal");
      await expect(modal).toBeVisible();

      const darkAxe = await new AxeBuilder({ page: ownerPage })
        .include('[data-testid="room-settings-modal"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(darkAxe.violations).toEqual([]);

      // Rename room -> survive 2.5s of live RoomPage timer ticks without losing focus or typed text
      const titleInput = ownerPage.getByTestId("room-settings-title-input");
      await titleInput.fill("T26 Renamed Room");
      await expect(titleInput).toBeFocused();
      await ownerPage.waitForTimeout(2500);
      await expect(titleInput).toBeFocused();
      await expect(titleInput).toHaveValue("T26 Renamed Room");
      await ownerPage.getByTestId("room-settings-save-title").click();
      await expect(ownerPage.getByText("T26 Renamed Room")).toBeVisible({
        timeout: 10_000,
      });
      await expect(peerPage.getByText("T26 Renamed Room")).toBeVisible({
        timeout: 10_000,
      });

      // Rotate invite link -> BOTH tabs move to new URL without losing editor text
      const beforeLoadingGone = ownerPage.locator(".monaco-editor .view-lines");
      await ownerPage.getByTestId("room-settings-rotate-button").click();
      await ownerPage.getByTestId("room-settings-confirm-rotate").click();
      await expect
        .poll(() => ownerPage.url().split("/r/")[1]?.split("?")[0] ?? "", {
          timeout: 10_000,
        })
        .not.toBe(oldSlug);
      const newSlug = ownerPage.url().split("/r/")[1]!.split("?")[0]!;
      await expect
        .poll(() => peerPage.url().split("/r/")[1]?.split("?")[0] ?? "", {
          timeout: 10_000,
        })
        .toBe(newSlug);

      await expect(beforeLoadingGone).toContainText("T26_ROTATE_KEEP");
      await expect(peerPage.locator(".monaco-editor .view-lines")).toContainText(
        "T26_ROTATE_KEEP"
      );

      // Confirm old slug returns 404 immediately
      const oldResp = await ownerPage.request.get(`${appBase}/api/v1/rooms/${oldSlug}`);
      expect(oldResp.status()).toBe(404);

      // Light mode + mobile 360px check on RoomSettingsModal
      await ownerPage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "light");
      });
      await expect(ownerPage.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(modal).toHaveCSS("background-color", "rgb(255, 255, 255)");

      const lightAxe = await new AxeBuilder({ page: ownerPage })
        .include('[data-testid="room-settings-modal"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(lightAxe.violations).toEqual([]);

      await ownerPage.setViewportSize({ width: 360, height: 800 });
      await expect
        .poll(() =>
          ownerPage.evaluate(
            () =>
              document
                .querySelector('[data-testid="room-settings-modal"]')
                ?.getBoundingClientRect().width ?? 999
          )
        )
        .toBeLessThanOrEqual(360);
      const overflow = await ownerPage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      await ownerPage.setViewportSize({ width: 1280, height: 800 });
      await ownerPage.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "dark");
      });

      // Transfer ownership -> owner loses button, peer gains it live
      const select = ownerPage.getByTestId("room-settings-transfer-select");
      await expect(select.locator("option")).toHaveCount(2, { timeout: 10_000 });
      await select.selectOption({ index: 1 });
      await ownerPage.getByTestId("room-settings-transfer-button").click();
      await ownerPage.getByTestId("room-settings-confirm-transfer").click();

      await expect(modal).toBeHidden({ timeout: 10_000 });
      await expect(ownerPage.getByTestId("room-settings-button")).toBeHidden({
        timeout: 10_000,
      });
      await expect(peerPage.getByTestId("room-settings-button")).toBeVisible({
        timeout: 10_000,
      });
    } finally {
      await ownerCtx.close();
      await peerCtx.close();
    }
  });

  test("interview RoomSettingsModal note + ProfileModal Danger Zone delete gate, axe & 360px", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const appBase = baseURL || "http://localhost:5174";
    const hostname = new URL(appBase).hostname;

    const userSeed = await seedE2EUserAndSession({
      displayName: "DeleteMe T26",
      email: `del.t26.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: userSeed.cookie.value,
        domain: hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await ctx.newPage();

    try {
      // 1. Interview room settings modal note check
      await page.goto(`${appBase}/dashboard`);
      await page
        .getByRole("button", { name: /new room|create room/i })
        .first()
        .click();
      await page.getByTestId("room-mode-interview").click();
      await page.locator("#room-title").fill("T26 Interview Room");
      await page.getByTestId("create-room-submit").click();
      await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/);

      await page.getByTestId("room-settings-button").click();
      await expect(
        page.getByTestId("room-settings-interview-transfer-note")
      ).toBeVisible();
      await page.getByRole("button", { name: "Close room settings" }).click();

      // 2. ProfileModal Danger Zone (collapsed + expanded)
      await page.goto(`${appBase}/dashboard`);
      await page
        .getByRole("button", { name: /profile|deleteme t26/i })
        .first()
        .click();
      await expect(page.getByTestId("profile-danger-zone")).toBeVisible();

      await page.getByTestId("profile-delete-account-trigger").click();
      await expect(page.getByTestId("profile-delete-confirm-panel")).toBeVisible();
      const confirmBtn = page.getByTestId("profile-confirm-delete-account");
      await expect(confirmBtn).toBeDisabled();

      const dzDarkAxe = await new AxeBuilder({ page })
        .include('[data-testid="profile-danger-zone"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(dzDarkAxe.violations).toEqual([]);

      await page.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "light");
      });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      const profileDialog = page.getByRole("dialog");
      await expect(profileDialog).toHaveCSS("background-color", "rgb(255, 255, 255)");

      const dzLightAxe = await new AxeBuilder({ page })
        .include('[data-testid="profile-danger-zone"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(dzLightAxe.violations).toEqual([]);

      await page.setViewportSize({ width: 360, height: 800 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const dlg = document.querySelector('[role="dialog"]');
            if (!dlg) return false;
            const r = dlg.getBoundingClientRect();
            return r.x >= 0 && r.right <= 360 && r.width <= 360;
          })
        )
        .toBe(true);
      const profileBox = await profileDialog.boundingBox();
      expect(profileBox).not.toBeNull();
      expect(profileBox!.x).toBeGreaterThanOrEqual(0);
      expect(profileBox!.x + profileBox!.width).toBeLessThanOrEqual(360);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // Type wrong value -> still disabled; type DELETE -> enabled -> redirects to /
      await page.getByTestId("delete-account-confirm-input").fill("delete");
      await expect(confirmBtn).toBeDisabled();
      await page.getByTestId("delete-account-confirm-input").fill("DELETE");
      await expect(confirmBtn).toBeEnabled();
      await confirmBtn.click();
      await page.waitForURL(
        new RegExp(`^${appBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?$`),
        {
          timeout: 15_000,
        }
      );

      const meResp = await page.request.get(`${appBase}/api/v1/me`);
      expect(meResp.status()).toBe(401);
    } finally {
      await ctx.close();
    }
  });
});
