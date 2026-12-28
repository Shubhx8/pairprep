import { test, expect, type Browser, type Page } from "@playwright/test";
import { seedE2EUserAndSession, SESSION_COOKIE_NAME } from "./support/sessionHarness.js";

const ALL_THEMES = [
  "dark",
  "high-contrast-dark",
  "one-dark-pro",
  "dracula",
  "github-dark",
  "tokyo-night",
  "catppuccin-mocha",
  "nord",
  "solarized-dark",
  "light",
  "high-contrast-light",
  "github-light",
  "catppuccin-latte",
  "solarized-light",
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

test.describe("Task 15 — Real Dark Mode, 14 Themes, Fonts, Size, Quick Toggle & Settings Drawer", () => {
  test("quick toggle switches Real Dark (#050507) <-> Light across Landing, Dashboard, and Room + StatusBar chip", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    try {
      // 1. Landing page (same-origin /landing-page/index.html iframe): toggle dark <-> light and sync to parent html
      await page.goto("/");
      const landingFrame = page.frameLocator('iframe[src="/landing-page/index.html"]');
      await expect(landingFrame.locator("[data-theme-toggle]")).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await landingFrame.locator("[data-theme-toggle]").click();
      await expect(landingFrame.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).toHaveAttribute("data-theme-polarity", "light");
      await landingFrame.locator("[data-theme-toggle]").click();
      await expect(landingFrame.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme-polarity", "dark");

      // Confirm Real Pitch-Black Obsidian canvas (#050507 -> rgb(5, 5, 7))
      const canvasBg = await page.evaluate(
        () => getComputedStyle(document.body).backgroundColor
      );
      expect(canvasBg).toBe("rgb(5, 5, 7)");

      // 2. Signed-in Dashboard + Room + StatusBar chip + Monaco Real Dark background
      const roomSession = await createRoomAsSeededUser(
        browser,
        baseURL,
        "Toggle User",
        "Real Dark Toggle Room"
      );
      try {
        await roomSession.page.goto("/dashboard");
        await expect(roomSession.page.getByTestId("theme-quick-toggle")).toBeVisible();
        await roomSession.page.getByTestId("theme-quick-toggle").click();
        await expect(roomSession.page.locator("html")).toHaveAttribute(
          "data-theme",
          "light"
        );

        await roomSession.page.goto(roomSession.roomUrl);
        await expect(roomSession.page.getByTestId("collaborative-editor")).toBeVisible({
          timeout: 25000,
        });
        await expect(roomSession.page.getByTestId("status-bar-theme")).toContainText(
          "Light"
        );

        // Quick toggle back to Real Dark inside room
        const putDark = roomSession.page.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/me/settings") &&
            res.request().method() === "PUT" &&
            res.status() === 200
        );
        await roomSession.page.getByTestId("theme-quick-toggle").click();
        await putDark;
        await expect(roomSession.page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark"
        );
        await expect(roomSession.page.getByTestId("status-bar-theme")).toContainText(
          "Real Dark"
        );
        const editorBg = await roomSession.page
          .locator(".monaco-editor")
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(editorBg).toBe("rgb(5, 5, 7)");

        // Clicking StatusBar theme chip opens SettingsDrawer
        await roomSession.page.getByTestId("status-bar-theme").click();
        await expect(roomSession.page.getByTestId("settings-drawer")).toBeVisible();
      } finally {
        await roomSession.context.close().catch(() => {});
      }
    } finally {
      await context.close().catch(() => {});
    }
  });

  test("all 14 themes + Match system apply to App & Monaco with zero FOUC on reload", async ({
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

      const seenCanvasBgs = new Set<string>();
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
        const pairBg = await page.evaluate(() => ({
          bodyBg: getComputedStyle(document.body).backgroundColor,
          monacoBg: getComputedStyle(document.querySelector(".monaco-editor")!)
            .backgroundColor,
        }));
        seenCanvasBgs.add(`${pairBg.bodyBg}|${pairBg.monacoBg}`);
      }

      // All 14 themes produced distinct App/Monaco surface pairs
      expect(seenCanvasBgs.size).toBe(14);

      // Match system follows prefers-color-scheme on BOTH App (html[data-theme]) and Monaco
      await page.emulateMedia({ colorScheme: "light" });
      const putSystem = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("theme-option-system").click();
      await putSystem;
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect
        .poll(() =>
          page
            .locator(".monaco-editor")
            .first()
            .evaluate((el) => getComputedStyle(el).backgroundColor)
        )
        .toBe("rgb(255, 255, 255)");

      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect
        .poll(() =>
          page
            .locator(".monaco-editor")
            .first()
            .evaluate((el) => getComputedStyle(el).backgroundColor)
        )
        .toBe("rgb(5, 5, 7)");

      // Zero FOUC: save solarized-light, reload, and verify pre-paint theme-boot.js applies it immediately
      const putSol = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("theme-option-solarized-light").click();
      await putSol;

      await page.addInitScript(() => {
        const win = window as unknown as { __observedDataThemes?: Array<string | null> };
        const recorded: Array<string | null> = [];
        win.__observedDataThemes = recorded;
        const recordCurrent = () => {
          const val = document.documentElement?.getAttribute("data-theme") ?? null;
          if (val !== null) {
            recorded.push(val);
          }
        };
        recordCurrent();
        const observer = new MutationObserver(() => {
          recordCurrent();
        });
        observer.observe(document, {
          attributes: true,
          attributeFilter: ["data-theme"],
          childList: true,
          subtree: true,
        });
      });

      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "solarized-light");
      await expect(page.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });

      const observedThemes = await page.evaluate(() => {
        const win = window as unknown as { __observedDataThemes?: Array<string | null> };
        return win.__observedDataThemes ?? [];
      });
      expect(observedThemes.length).toBeGreaterThan(0);
      expect(observedThemes).not.toContain("dark");
      expect(observedThemes.every((theme) => theme === "solarized-light")).toBe(true);
    } finally {
      await context.close().catch(() => {});
    }
  });

  test("only the chosen font is downloaded lazily, all 6 load in document.fonts, and reload avoids unselected leaks", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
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
      // Default JetBrains Mono loads first
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              await document.fonts.ready;
              return document.fonts.check('14px "JetBrains Mono"');
            }),
          { timeout: 10000 }
        )
        .toBe(true);

      await page.getByTestId("settings-drawer-button").click();

      const otherFonts = [
        { id: "source-code-pro", label: "Source Code Pro" },
        { id: "cascadia-code", label: "Cascadia Code" },
        { id: "roboto-mono", label: "Roboto Mono" },
        { id: "ibm-plex-mono", label: "IBM Plex Mono" },
        { id: "fira-code", label: "Fira Code" },
      ] as const;

      for (let i = 0; i < otherFonts.length; i += 1) {
        const current = otherFonts[i]!;
        const putFont = page.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/me/settings") &&
            res.request().method() === "PUT" &&
            res.status() === 200
        );
        await page.getByTestId("font-picker-trigger").click();
        await page.getByTestId(`font-option-${current.id}`).click();
        await putFont;

        await expect
          .poll(() => fontRequests.some((u) => u.includes(current.id)), {
            timeout: 10000,
          })
          .toBe(true);

        // Unselected fonts later in the list have NOT been downloaded yet
        for (let j = i + 1; j < otherFonts.length; j += 1) {
          expect(fontRequests.some((u) => u.includes(otherFonts[j]!.id))).toBe(false);
        }

        const loaded = await page.evaluate(async (family) => {
          await document.fonts.ready;
          return document.fonts.check(`14px "${family}"`);
        }, current.label);
        expect(loaded, `${current.label} should load in document.fonts`).toBe(true);
      }

      // Switching to system downloads 0 additional font files
      const countBeforeSystem = fontRequests.length;
      const putSystem = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("font-picker-trigger").click();
      await page.getByTestId("font-option-system").click();
      await putSystem;
      await page.waitForTimeout(150);
      expect(fontRequests.length).toBe(countBeforeSystem);

      // Save fira-code again, then reload while recording .woff2 requests from before reload()
      const putFira = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("font-picker-trigger").click();
      await page.getByTestId("font-option-fira-code").click();
      await putFira;

      const reloadWoff2Requests: string[] = [];
      page.on("request", (req) => {
        const url = req.url();
        if (url.includes(".woff2")) {
          reloadWoff2Requests.push(url);
        }
      });

      await page.reload();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });

      await expect
        .poll(() => reloadWoff2Requests.some((u) => u.includes("fira-code")), {
          timeout: 10000,
        })
        .toBe(true);
      for (const unselected of [
        "jetbrains-mono",
        "source-code-pro",
        "cascadia-code",
        "roboto-mono",
        "ibm-plex-mono",
      ]) {
        expect(
          reloadWoff2Requests.some((u) => u.includes(unselected)),
          `Reload should not request ${unselected}.woff2`
        ).toBe(false);
      }
    } finally {
      await context.close().catch(() => {});
    }
  });

  test("Ctrl+Plus/Minus/0, font size 10..32, distinct line spacings, uiScale 80..150, remote cursor alignment, and 360px zero overflow", async ({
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

      // Focus Monaco and test Ctrl+Plus (14->15->16), Ctrl+Minus (16->15), Ctrl+0 (15->14)
      await userA.page.keyboard.press("Control+Equal");
      await userA.page.keyboard.press("Control+Equal");
      await userA.page.getByTestId("settings-drawer-button").click();
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("16px");
      await userA.page.getByTestId("settings-drawer-close").click();

      await editorA.click();
      await userA.page.keyboard.press("Control+Minus");
      await userA.page.getByTestId("settings-drawer-button").click();
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("15px");
      await userA.page.getByTestId("settings-drawer-close").click();

      await editorA.click();
      await userA.page.keyboard.press("Control+0");
      await userA.page.getByTestId("settings-drawer-button").click();
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("14px");

      // Verify compact < normal < relaxed line-height strictly on Monaco view-lines
      const getViewLineHeight = () =>
        userA.page
          .locator(".monaco-editor .view-line")
          .first()
          .evaluate((el) => parseFloat(getComputedStyle(el).height));

      await userA.page.getByTestId("line-spacing-compact").click();
      const compactH = await getViewLineHeight();
      await userA.page.getByTestId("line-spacing-normal").click();
      const normalH = await getViewLineHeight();
      await userA.page.getByTestId("line-spacing-relaxed").click();
      const relaxedH = await getViewLineHeight();
      expect(compactH).toBe(16);
      expect(normalH).toBe(19);
      expect(relaxedH).toBe(24);
      await userA.page.getByTestId("line-spacing-normal").click();

      // Set size 32px, close drawer, and verify cursor & userA's remote cursor alignment on line 1
      await userA.page.getByTestId("settings-font-size-slider").fill("32");
      await expect(userA.page.getByTestId("settings-font-size-reset")).toHaveText("32px");

      // Verify UI scale 150% while drawer is open
      await userA.page.getByTestId("settings-ui-scale-slider").fill("150");
      await expect(userA.page.getByTestId("settings-ui-scale-value")).toHaveText("150%");
      await userA.page.getByTestId("settings-drawer-close").click();

      // Place User B's cursor explicitly on line 1
      const editorB = pageB.locator(".monaco-editor").first();
      await editorB.click();
      await pageB.keyboard.press("Home");
      await pageB.keyboard.press("ArrowRight");

      await editorA.click();
      const cursorBox32 = await userA.page
        .locator(".monaco-editor .cursor")
        .first()
        .boundingBox();
      expect(cursorBox32).not.toBeNull();
      expect(cursorBox32!.height).toBeGreaterThanOrEqual(30);

      const remoteHeadOnA = userA.page
        .locator(".monaco-editor .yRemoteSelectionHead")
        .first();
      await expect(remoteHeadOnA).toBeVisible({ timeout: 5000 });
      await expect
        .poll(
          async () => {
            const headBox = await remoteHeadOnA.boundingBox();
            const lineBox = await userA.page
              .locator(".monaco-editor .view-line")
              .first()
              .boundingBox();
            if (!headBox || !lineBox) return false;
            return headBox.height >= 28 && Math.abs(headBox.y - lineBox.y) <= 4;
          },
          { timeout: 5000 }
        )
        .toBe(true);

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
      await userA.page.getByTestId("settings-drawer-button").click();
      const putTokyo = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("theme-option-tokyo-night").click();
      await putTokyo;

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
      await expect(freshPageA.locator("html")).toHaveAttribute(
        "data-theme",
        "tokyo-night"
      );
      await freshPageA.getByTestId("settings-drawer-button").click();
      await expect(freshPageA.getByTestId("settings-font-size-reset")).toHaveText("20px");

      // Reset to defaults persists dark / JetBrains Mono / 14px to MongoDB
      const putReset = freshPageA.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await freshPageA.getByTestId("settings-reset-defaults").click();
      await putReset;
      await expect(freshPageA.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(freshPageA.getByTestId("font-picker-trigger")).toContainText(
        "JetBrains Mono"
      );
      await expect(freshPageA.getByTestId("settings-font-size-reset")).toHaveText("14px");

      await freshPageA.reload();
      await expect(freshPageA.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(freshPageA.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
      await freshPageA.getByTestId("settings-drawer-button").click();
      await expect(freshPageA.getByTestId("font-picker-trigger")).toContainText(
        "JetBrains Mono"
      );
      await expect(freshPageA.getByTestId("settings-font-size-reset")).toHaveText("14px");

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
