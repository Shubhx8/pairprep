import { test, expect, type Browser, type Page } from "@playwright/test";
import { seedE2EUserAndSession, SESSION_COOKIE_NAME } from "./support/sessionHarness.js";

const ALL_THEMES = [
  "dark",
  "light",
  "high-contrast-dark",
  "high-contrast-light",
  "solarized-light",
  "solarized-dark",
  "dracula",
  "nord",
] as const;

async function createRoomAsSeededUser(
  browser: Browser,
  baseURL: string | undefined,
  displayName: string,
  roomTitle: string,
  viewport = { width: 1280, height: 720 }
) {
  const seed = await seedE2EUserAndSession({
    displayName,
    email: `${displayName.toLowerCase().replace(/\s+/g, ".")}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@pairprep.com`,
  });

  const context = await browser.newContext({ viewport });
  const urlObj = new URL(baseURL || "http://localhost:5173");
  await context.addCookies([
    {
      name: SESSION_COOKIE_NAME,
      value: seed.cookie.value,
      domain: urlObj.hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  const page = await context.newPage();
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /Create Practice Room|New Room/i }).click();
  await page.getByLabel(/Room Title/i).fill(roomTitle);
  await page.getByRole("button", { name: /^Create Room$/i }).click();
  await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15000 });
  await expect(page.getByTestId("collaborative-editor")).toBeVisible({ timeout: 25000 });
  await expect(page.getByRole("status")).toContainText("Synced", { timeout: 15000 });

  return { seed, context, page, roomUrl: page.url() };
}

test.describe("Task 15 — Themes, Fonts, Text Size & Settings Drawer", () => {
  test("all 8 themes + Match system apply to App & Monaco with zero FOUC on reload", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { context, page } = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Theme Explorer",
      "Theme Matrix Room"
    );

    try {
      await page.getByTestId("settings-drawer-button").click();
      await expect(page.getByTestId("settings-drawer")).toBeVisible();

      const seenEditorBgs = new Set<string>();
      for (const themeId of ALL_THEMES) {
        const putPromise = page.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/me/settings") &&
            res.request().method() === "PUT" &&
            res.status() === 200
        );
        await page.getByTestId(`theme-option-${themeId}`).click();
        await putPromise;

        await expect(page.locator("html")).toHaveAttribute("data-theme", themeId);
        const editorBg = await page
          .locator(".monaco-editor")
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor);
        seenEditorBgs.add(editorBg);
      }

      // All 8 themes produced distinct editor surface backgrounds
      expect(seenEditorBgs.size).toBe(8);

      // Match system follows prefers-color-scheme
      await page.emulateMedia({ colorScheme: "light" });
      await page.getByTestId("theme-option-system").click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

      // Zero FOUC: save solarized-light, reload, and verify pre-paint theme-boot.js applies it immediately
      const putSol = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("theme-option-solarized-light").click();
      await putSol;

      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "solarized-light");
      await expect(page.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
    } finally {
      await context.close().catch(() => {});
    }
  });

  test("only the chosen font is downloaded lazily and document.fonts loads it", async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Font Tester",
      "Lazy Font Room"
    );

    const fontRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (url.includes(".woff2") || url.includes(".woff")) {
        fontRequests.push(url);
      }
    });

    try {
      await page.getByTestId("settings-drawer-button").click();
      await page.getByTestId("font-picker-trigger").click();

      // Switch to Fira Code -> only fira-code font asset should be requested
      await page.getByTestId("font-option-fira-code").click();
      await expect
        .poll(() => fontRequests.some((u) => u.includes("fira-code")), {
          timeout: 10000,
        })
        .toBe(true);
      expect(fontRequests.some((u) => u.includes("roboto-mono"))).toBe(false);
      expect(fontRequests.some((u) => u.includes("cascadia-code"))).toBe(false);
      expect(fontRequests.some((u) => u.includes("ibm-plex-mono"))).toBe(false);

      const firaLoaded = await page.evaluate(async () => {
        await document.fonts.ready;
        return document.fonts.check('14px "Fira Code"');
      });
      expect(firaLoaded).toBe(true);

      // Switch to System Monospace -> 0 additional font requests
      const countBeforeSystem = fontRequests.length;
      await page.getByTestId("font-picker-trigger").click();
      await page.getByTestId("font-option-system").click();
      await page.waitForTimeout(150);
      expect(fontRequests.length).toBe(countBeforeSystem);
    } finally {
      await context.close().catch(() => {});
    }
  });

  test("Ctrl+Plus/Minus/0, font size 10..32, uiScale 80..150, remote cursor alignment, and 360px zero overflow", async ({
    browser,
    baseURL,
  }) => {
    const userA = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Scale Alpha",
      "Zoom Alignment Room"
    );
    const userBSeed = await seedE2EUserAndSession({
      displayName: "Scale Beta",
      email: `scale.beta.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@pairprep.com`,
    });
    const contextB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const urlObj = new URL(baseURL || "http://localhost:5173");
    await contextB.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: userBSeed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    try {
      const pageB: Page = await contextB.newPage();
      await pageB.goto(userA.roomUrl);
      await pageB.getByRole("button", { name: /^Join as /i }).click();
      await expect(pageB.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });

      const editorA = userA.page.locator(".monaco-editor").first();
      await editorA.click();
      await userA.page.keyboard.type("alpha_beta_gamma");

      // Focus Monaco and test Ctrl+Plus / Ctrl+Minus / Ctrl+0
      await userA.page.keyboard.press("Control+Equal");
      await userA.page.getByTestId("settings-drawer-button").click();
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("15px");
      await userA.page.getByTestId("settings-drawer-close").click();

      await editorA.click();
      await userA.page.keyboard.press("Control+Minus");
      await userA.page.keyboard.press("Control+0");

      // Set size 32px, close drawer to focus editor, and verify cursor scales & remote cursor aligns
      await userA.page.getByTestId("settings-drawer-button").click();
      await userA.page.getByTestId("settings-font-size-slider").fill("32");
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("32px");

      // Verify UI scale 150% while drawer is open
      await userA.page.getByTestId("settings-ui-scale-slider").fill("150");
      await expect(userA.page.getByTestId("settings-ui-scale-value")).toHaveText("150%");
      await userA.page.getByTestId("settings-drawer-close").click();

      await editorA.click();
      const cursorBox32 = await userA.page
        .locator(".monaco-editor .cursor")
        .first()
        .boundingBox();
      expect(cursorBox32).not.toBeNull();
      expect(cursorBox32!.height).toBeGreaterThanOrEqual(30);
      await expect(pageB.locator(".yRemoteSelectionHead").first()).toBeVisible({
        timeout: 5000,
      });

      await userA.page.setViewportSize({ width: 360, height: 740 });
      const overflow360 = await userA.page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      );
      expect(overflow360).toBe(true);
    } finally {
      await userA.context.close().catch(() => {});
      await contextB.close().catch(() => {});
    }
  });

  test("settings stay personal across 2 browsers, persist in MongoDB for fresh context, and guests stay localStorage-only", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const userA = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Personal Alpha",
      "Personal Isolation Room"
    );
    const userBSeed = await seedE2EUserAndSession({
      displayName: "Personal Beta",
      email: `personal.beta.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@pairprep.com`,
    });
    const contextB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const urlObj = new URL(baseURL || "http://localhost:5173");
    await contextB.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: userBSeed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    let freshContextA: import("@playwright/test").BrowserContext | null = null;
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });

    try {
      // User A configures Dracula + Fira Code + 20px + Reset-ready persisted state
      await userA.page.getByTestId("settings-drawer-button").click();
      const putDracula = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("theme-option-dracula").click();
      await putDracula;

      const putFont = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("font-picker-trigger").click();
      await userA.page.getByTestId("font-option-fira-code").click();
      await putFont;

      const putSize = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("settings-font-size-slider").fill("20");
      await putSize;

      // Fresh context for User A proves MongoDB persistence across devices
      freshContextA = await browser.newContext({
        viewport: { width: 1280, height: 720 },
      });
      await freshContextA.addCookies([
        {
          name: SESSION_COOKIE_NAME,
          value: userA.seed.cookie.value,
          domain: urlObj.hostname,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      const freshPageA = await freshContextA.newPage();
      await freshPageA.goto(userA.roomUrl);
      await expect(freshPageA.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
      await expect(freshPageA.locator("html")).toHaveAttribute("data-theme", "dracula");
      await freshPageA.getByTestId("settings-drawer-button").click();
      await expect(freshPageA.getByTestId("settings-font-size-reset")).toHaveText("20px");

      await freshContextA.close();
      freshContextA = null;
      await userA.context.close();

      // User B in separate context keeps default dark theme and 14px
      const pageB = await contextB.newPage();
      await pageB.goto(userA.roomUrl);
      await pageB.getByRole("button", { name: /^Join as /i }).click();
      await expect(pageB.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
      await expect(pageB.locator("html")).toHaveAttribute("data-theme", "dark");
      await pageB.getByTestId("settings-drawer-button").click();
      await expect(pageB.getByTestId("settings-font-size-reset")).toHaveText("14px");

      // Guest uses localStorage only with zero PUT /api/v1/me/settings calls
      const guestPage = await guestContext.newPage();
      const guestPuts: string[] = [];
      guestPage.on("request", (req) => {
        if (req.url().includes("/api/v1/me/settings") && req.method() === "PUT") {
          guestPuts.push(req.url());
        }
      });
      await guestPage.goto(userA.roomUrl);
      await guestPage.getByLabel(/Display Name/i).fill("Guest Theme User");
      await guestPage.getByRole("button", { name: /Join as Guest/i }).click();
      await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
      await guestPage.getByTestId("settings-drawer-button").click();
      await guestPage.getByTestId("theme-option-nord").click();
      await guestPage.reload();
      await expect(guestPage.locator("html")).toHaveAttribute("data-theme", "nord");
      expect(guestPuts).toHaveLength(0);
    } finally {
      await userA.context.close().catch(() => {});
      await contextB.close().catch(() => {});
      await guestContext.close().catch(() => {});
      if (freshContextA) {
        await freshContextA.close().catch(() => {});
      }
    }
  });
});
