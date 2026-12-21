import { test, expect, type Page } from "@playwright/test";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

async function readDownloadText(
  download: import("@playwright/test").Download
): Promise<string> {
  const stream = await download.createReadStream();
  if (!stream) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function createRoomAsSeededUser(
  browser: import("@playwright/test").Browser,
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
  await expect(page.getByRole("heading", { name: /Practice Rooms/i })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: /Create Practice Room|New Room/i }).click();
  await page.getByLabel(/Room Title/i).fill(roomTitle);
  await page.getByRole("button", { name: /^Create Room$/i }).click();
  await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 10000 });
  await expect(page.getByTestId("collaborative-editor")).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("status")).toContainText("Synced", { timeout: 15000 });

  return { seed, context, page, roomUrl: page.url() };
}

test.describe("Task 14 — Resizable Layout, Editor Options, Export & Responsive", () => {
  test.beforeAll(async () => {
    const dbUp = await checkE2EDatabaseAvailable();
    test.skip(!dbUp, "MongoDB not available for E2E room-layout tests");
  });

  test("resize, collapse/restore, reset layout, status bar, and code export (.py/.cpp)", async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Layout Owner",
      "Layout Export Test"
    );

    try {
      // 1. Problem panel starts collapsed; toggle expands it
      await expect(page.getByTestId("problem-panel")).toHaveCount(0);
      const expandProblemPut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("problem-toggle-button").click();
      await expandProblemPut;
      await expect(page.getByText("Problem panel, coming in Phase 2")).toBeVisible();

      // 2. Drag right resize handle and persist width
      const rightPanel = page.getByTestId("right-dock-panel");
      await expect(rightPanel).toBeVisible();
      const boxBefore = await rightPanel.boundingBox();
      expect(boxBefore).not.toBeNull();

      const handle = page.getByTestId("right-resize-handle");
      const handleBox = await handle.boundingBox();
      expect(handleBox).not.toBeNull();

      const resizePut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.mouse.move(
        handleBox!.x + handleBox!.width / 2,
        handleBox!.y + handleBox!.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(handleBox!.x - 80, handleBox!.y + handleBox!.height / 2, {
        steps: 6,
      });
      await page.mouse.up();
      await resizePut;

      const boxAfter = await rightPanel.boundingBox();
      expect(boxAfter!.width).toBeGreaterThan(boxBefore!.width + 30);

      // 3. Toggle status bar options (minimap + tabSize) & collapse right panel, then reload
      const minimapPut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("status-bar-minimap").click();
      await minimapPut;

      const tabPut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("status-bar-tabsize").click();
      await tabPut;

      const collapsePut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("right-collapse-button").click();
      await collapsePut;
      await expect(page.getByTestId("right-dock-panel")).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByRole("status")).toContainText("Synced", { timeout: 15000 });

      await expect(page.getByText("Problem panel, coming in Phase 2")).toBeVisible();
      await expect(page.getByTestId("right-dock-panel")).toHaveCount(0);
      await expect(page.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(page.getByTestId("status-bar-tabsize")).toContainText("Tab: 4");

      // 4. Status bar info & unique role="status"
      await expect(page.getByTestId("status-bar-cursor")).toContainText("Ln 1, Col 1");
      await expect(page.getByTestId("status-bar-language")).toContainText("Python");
      await expect(page.getByTestId("status-bar-connection")).toContainText("Connected");
      await expect(page.getByTestId("status-bar-present")).toContainText(
        "1 person present"
      );
      await expect(page.getByRole("status")).toHaveCount(1);

      // 5. Reset layout restores default collapsed problem + open right dock
      const resetPut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("reset-layout-button").click();
      await resetPut;
      await expect(page.getByTestId("problem-panel")).toHaveCount(0);
      await expect(page.getByTestId("right-dock-panel")).toBeVisible();

      // 6. Export Python & C++ code files
      await page.locator(".monaco-editor").first().click();
      await page.keyboard.type('print("export_ok")');

      const [pyDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("export-code-button").click(),
      ]);
      expect(pyDownload.suggestedFilename()).toBe("Layout-Export-Test.py");
      expect(await readDownloadText(pyDownload)).toContain('print("export_ok")');

      await page.locator("#language-select").selectOption("cpp");
      const [cppDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("export-code-button").click(),
      ]);
      expect(cppDownload.suggestedFilename()).toBe("Layout-Export-Test.cpp");
    } finally {
      await context.close();
    }
  });

  test("persists layout per user in MongoDB and keeps two users independent", async ({
    browser,
    baseURL,
  }) => {
    const userA = await createRoomAsSeededUser(
      browser,
      baseURL,
      "User Alpha",
      "Independent Layout Room"
    );

    const userBSeed = await seedE2EUserAndSession({
      displayName: "User Beta",
      email: `user.beta.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@pairprep.com`,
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

    try {
      // User A customizes layout + minimap and saves to MongoDB
      const putProblem = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("problem-toggle-button").click();
      await putProblem;

      const putMinimap = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("status-bar-minimap").click();
      await putMinimap;

      // Fresh browser context for User A (empty localStorage) proves MongoDB round-trip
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
        timeout: 15000,
      });
      await expect(freshPageA.getByText("Problem panel, coming in Phase 2")).toBeVisible({
        timeout: 10000,
      });
      await expect(freshPageA.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      // User B in separate context joins same room and keeps default layout
      const pageB: Page = await contextB.newPage();
      await pageB.goto(userA.roomUrl);
      await pageB.getByRole("button", { name: /Join/i }).click();
      await expect(pageB.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15000,
      });
      await expect(pageB.getByTestId("problem-panel")).toHaveCount(0);
      await expect(pageB.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "false"
      );
    } finally {
      await userA.context.close();
      await contextB.close();
      if (freshContextA) {
        await freshContextA.close();
      }
    }
  });

  test("responsive tabbed layout at 800px preserves editor state and 360px has zero horizontal overflow", async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Responsive User",
      "Responsive Room",
      { width: 800, height: 720 }
    );

    try {
      await expect(page.getByTestId("responsive-workspace-tabs")).toBeVisible();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible();

      // Type in Monaco, switch to Problem & Console tabs, then return without losing editor text
      await page.locator(".monaco-editor").first().click();
      await page.keyboard.type("x = 42");

      await page.getByTestId("mobile-tab-problem").click();
      await expect(page.getByText("Problem panel, coming in Phase 2")).toBeVisible();

      await page.getByTestId("mobile-tab-console").click();
      await expect(page.getByTestId("terminal-console")).toBeVisible();

      await page.getByTestId("mobile-tab-editor").click();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible();
      await expect(page.locator(".monaco-editor").first()).toContainText("42");

      // Shrink viewport to 360x740 and verify zero horizontal overflow
      await page.setViewportSize({ width: 360, height: 740 });
      await expect(page.getByTestId("responsive-workspace-tabs")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow).toBe(false);
    } finally {
      await context.close();
    }
  });
});
