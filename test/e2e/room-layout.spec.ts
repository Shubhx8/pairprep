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
  await expect(
    page.getByRole("heading", { name: /Sessions|Practice Rooms/i })
  ).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: /Create Practice Room|New Room/i }).click();
  await page.getByLabel(/Room Title/i).fill(roomTitle);
  await page.getByRole("button", { name: /^Create Room$/i }).click();
  await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15000 });
  await expect(page.getByTestId("collaborative-editor")).toBeVisible({ timeout: 25000 });
  await expect(page.getByRole("status")).toContainText("Synced", { timeout: 15000 });

  return { seed, context, page, roomUrl: page.url() };
}

test.describe("Task 14 — Resizable Layout, Editor Options, Export & Responsive", () => {
  test.beforeAll(async () => {
    const dbUp = await checkE2EDatabaseAvailable();
    test.skip(!dbUp, "MongoDB not available for E2E room-layout tests");
  });

  test("resize horizontal & vertical panes, collapse/restore, console auto-expand on run, reset layout, status bar, and .py/.cpp/.js export", async ({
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
      await expect(page.getByText("No problem attached")).toBeVisible();

      // 2. Drag right resize handle and persist width
      const rightPanel = page.getByTestId("right-dock-panel");
      await expect(rightPanel).toBeVisible();
      const boxBefore = await rightPanel.boundingBox();
      expect(boxBefore).not.toBeNull();

      const handle = page.getByTestId("right-resize-handle");
      const handleBox = await handle.boundingBox();
      expect(handleBox).not.toBeNull();

      const resizeRightPut = page.waitForResponse(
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
      await resizeRightPut;

      const boxAfter = await rightPanel.boundingBox();
      expect(boxAfter!.width).toBeGreaterThan(boxBefore!.width + 30);

      // 3. Drag vertical console resize handle upward and verify status bar stays unclipped
      const consoleEl = page.getByTestId("terminal-console");
      const consoleBefore = await consoleEl.boundingBox();
      expect(consoleBefore).not.toBeNull();

      const consoleHandle = page.getByTestId("console-resize-handle");
      const consoleHandleBox = await consoleHandle.boundingBox();
      expect(consoleHandleBox).not.toBeNull();

      const resizeConsolePut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.mouse.move(
        consoleHandleBox!.x + consoleHandleBox!.width / 2,
        consoleHandleBox!.y + consoleHandleBox!.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        consoleHandleBox!.x + consoleHandleBox!.width / 2,
        consoleHandleBox!.y - 80,
        { steps: 6 }
      );
      await page.mouse.up();
      await resizeConsolePut;

      const consoleAfter = await consoleEl.boundingBox();
      expect(consoleAfter!.height).toBeGreaterThan(consoleBefore!.height + 30);
      await expect(page.getByTestId("editor-status-bar")).toBeVisible();

      // 4. Collapse Console -> type code -> Ctrl+Enter auto-expands Console
      const collapseConsolePut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("console-toggle-button").click();
      await collapseConsolePut;
      await expect(page.getByTestId("terminal-console")).toHaveCount(0);

      await page.locator(".monaco-editor").first().click();
      await page.keyboard.type('print("export_ok")');
      await page.keyboard.press("Control+Enter");
      await expect(page.getByTestId("terminal-console")).toBeVisible({ timeout: 5000 });

      // 5. Toggle status bar options (minimap + tabSize) & collapse right panel, then reload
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

      const collapseRightPut = page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.getByTestId("right-collapse-button").click();
      await collapseRightPut;
      await expect(page.getByTestId("right-dock-panel")).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByRole("status")).toContainText("Synced", { timeout: 15000 });

      await expect(page.getByText("No problem attached")).toBeVisible();
      await expect(page.getByTestId("right-dock-panel")).toHaveCount(0);
      await expect(page.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(page.getByTestId("status-bar-tabsize")).toContainText("Tab: 4");

      // 6. Status bar info & unique role="status"
      await expect(page.getByTestId("status-bar-cursor")).toContainText("Ln 1, Col 1");
      await expect(page.getByTestId("status-bar-language")).toContainText("Python");
      await expect(page.getByTestId("status-bar-connection")).toContainText("Connected");
      await expect(page.getByTestId("status-bar-present")).toContainText(
        "1 person present"
      );
      await expect(page.getByRole("status")).toHaveCount(1);

      // 7. Reset layout restores default collapsed problem + open right dock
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

      // 8. Export Python, C++, and JavaScript code files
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
      expect(await readDownloadText(cppDownload)).toBe("");

      await page.locator("#language-select").selectOption("javascript");
      const [jsDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("export-code-button").click(),
      ]);
      expect(jsDownload.suggestedFilename()).toBe("Layout-Export-Test.js");
      expect(await readDownloadText(jsDownload)).toBe("");

      // Switching back to Python restores the preserved Python draft
      await page.locator("#language-select").selectOption("python");
      const [pyRestoreDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("export-code-button").click(),
      ]);
      expect(pyRestoreDownload.suggestedFilename()).toBe("Layout-Export-Test.py");
      expect(await readDownloadText(pyRestoreDownload)).toContain('print("export_ok")');
    } finally {
      await context.close();
    }
  });

  test("persists dragged pane widths/heights per user in MongoDB (fresh context) and keeps two users independent", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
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
      // User A expands Problem, drags right & console dividers, toggles minimap, and saves to MongoDB
      const putProblem = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("problem-toggle-button").click();
      await putProblem;

      const rightBefore = await userA.page.getByTestId("right-dock-panel").boundingBox();
      const rightHandle = await userA.page
        .getByTestId("right-resize-handle")
        .boundingBox();
      const putRightResize = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.mouse.move(
        rightHandle!.x + rightHandle!.width / 2,
        rightHandle!.y + rightHandle!.height / 2
      );
      await userA.page.mouse.down();
      await userA.page.mouse.move(
        rightHandle!.x - 90,
        rightHandle!.y + rightHandle!.height / 2,
        { steps: 6 }
      );
      await userA.page.mouse.up();
      await putRightResize;
      const draggedRight = await userA.page.getByTestId("right-dock-panel").boundingBox();
      expect(draggedRight!.width).toBeGreaterThan(rightBefore!.width + 40);

      const consoleBefore = await userA.page
        .getByTestId("terminal-console")
        .boundingBox();
      const consoleHandle = await userA.page
        .getByTestId("console-resize-handle")
        .boundingBox();
      const putConsoleResize = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.mouse.move(
        consoleHandle!.x + consoleHandle!.width / 2,
        consoleHandle!.y + consoleHandle!.height / 2
      );
      await userA.page.mouse.down();
      await userA.page.mouse.move(
        consoleHandle!.x + consoleHandle!.width / 2,
        consoleHandle!.y - 90,
        { steps: 6 }
      );
      await userA.page.mouse.up();
      await putConsoleResize;
      const draggedConsole = await userA.page
        .getByTestId("terminal-console")
        .boundingBox();
      expect(draggedConsole!.height).toBeGreaterThan(consoleBefore!.height + 40);

      const putMinimap = userA.page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/me/settings") &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await userA.page.getByTestId("status-bar-minimap").click();
      await putMinimap;

      // Fresh browser context for User A (empty localStorage) proves MongoDB round-trip of sizes & toggles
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
      await expect(freshPageA.getByText("No problem attached")).toBeVisible({
        timeout: 10000,
      });
      await expect(freshPageA.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      const hydratedRight = await freshPageA
        .getByTestId("right-dock-panel")
        .boundingBox();
      const hydratedConsole = await freshPageA
        .getByTestId("terminal-console")
        .boundingBox();
      expect(Math.abs(hydratedRight!.width - draggedRight!.width)).toBeLessThan(25);
      expect(Math.abs(hydratedConsole!.height - draggedConsole!.height)).toBeLessThan(25);

      await freshContextA.close();
      freshContextA = null;
      await userA.context.close();

      // User B in separate context joins same room and keeps default layout & sizes
      const pageB: Page = await contextB.newPage();
      await pageB.goto(userA.roomUrl);
      await pageB.getByRole("button", { name: /^Join as /i }).click();
      await expect(pageB.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 25000,
      });
      await expect(pageB.getByTestId("problem-panel")).toHaveCount(0);
      await expect(pageB.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "false"
      );
      const defaultRightB = await pageB.getByTestId("right-dock-panel").boundingBox();
      expect(defaultRightB!.width).toBeLessThan(draggedRight!.width - 40);
    } finally {
      await userA.context.close().catch(() => {});
      await contextB.close().catch(() => {});
      if (freshContextA) {
        await freshContextA.close().catch(() => {});
      }
    }
  });

  test("guest persists layout in localStorage across reload with zero PUT /me/settings calls", async ({
    browser,
    baseURL,
  }) => {
    const host = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Guest Room Host",
      "Guest Layout Room"
    );

    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const guestPage = await guestContext.newPage();
    const settingsPuts: string[] = [];
    guestPage.on("request", (req) => {
      if (req.url().includes("/api/v1/me/settings") && req.method() === "PUT") {
        settingsPuts.push(req.url());
      }
    });

    try {
      await guestPage.goto(host.roomUrl);
      await guestPage.getByLabel(/Display Name/i).fill("Guest Layout User");
      await guestPage.getByRole("button", { name: /Join as Guest/i }).click();
      await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15000,
      });

      await guestPage.getByTestId("problem-toggle-button").click();
      await expect(guestPage.getByText("No problem attached")).toBeVisible();
      await guestPage.getByTestId("status-bar-minimap").click();
      await expect(guestPage.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      await guestPage.reload();
      await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15000,
      });
      await expect(guestPage.getByText("No problem attached")).toBeVisible();
      await expect(guestPage.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      expect(settingsPuts).toHaveLength(0);
    } finally {
      await guestContext.close();
      await host.context.close();
    }
  });

  test("all 15 Monaco editor shortcuts work in Chromium (Find, Replace, Undo/Redo, Ctrl+D, Alt+Click, Comment, Move/Copy/Delete line, Indent/Outdent, Go to Line, Fold, Suggest, Select All, F1)", async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await createRoomAsSeededUser(
      browser,
      baseURL,
      "Shortcut Tester",
      "Shortcuts Room"
    );

    try {
      const editor = page.locator(".monaco-editor").first();
      await editor.click();

      // Seed a multi-line Python function via Y.Doc so indentation & folding are exact
      await page.evaluate(() => {
        const sync = (
          window as unknown as {
            __pairprep_sync?: {
              doc: { getText: (k: string) => { insert: (i: number, s: string) => void } };
            };
          }
        ).__pairprep_sync;
        if (!sync) throw new Error("Missing __pairprep_sync");
        const field =
          document
            .querySelector('[data-testid="collaborative-editor"]')
            ?.getAttribute("data-active-field") ?? "code";
        sync.doc.getText(field).insert(0, "def solve():\n  val = 1\n  return val\n");
      });
      await expect(editor).toContainText("return val");

      const getDocText = () =>
        page.evaluate(() => {
          const sync = (
            window as unknown as {
              __pairprep_sync?: {
                doc: { getText: (k: string) => { toString: () => string } };
              };
            }
          ).__pairprep_sync;
          const field =
            document
              .querySelector('[data-testid="collaborative-editor"]')
              ?.getAttribute("data-active-field") ?? "code";
          return sync?.doc.getText(field).toString() ?? "";
        });

      // Place caret on line 2 (`  val = 1`)
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("ArrowDown");

      // 1. Ctrl+]: indent line 2; Ctrl+[: outdent back
      await page.keyboard.press("Control+]");
      await expect.poll(getDocText).toContain("    val = 1");
      await page.keyboard.press("Control+[");
      await expect.poll(getDocText).toContain("\n  val = 1\n");

      // 2. Ctrl+/: toggle line comment on/off
      await page.keyboard.press("Control+/");
      await expect.poll(getDocText).toContain("# val = 1");
      await page.keyboard.press("Control+/");
      await expect.poll(getDocText).toContain("\n  val = 1\n");

      // 3. Alt+Down / Alt+Up: move line 2 down and back up
      await page.keyboard.press("Alt+ArrowDown");
      await expect.poll(getDocText).toContain("  return val\n  val = 1");
      await page.keyboard.press("Alt+ArrowUp");
      await expect.poll(getDocText).toContain("  val = 1\n  return val");

      // 4. Shift+Alt+Down: copy (duplicate) line down, then Ctrl+Shift+K deletes duplicate
      await page.keyboard.press("Shift+Alt+ArrowDown");
      await expect.poll(getDocText).toContain("  val = 1\n  val = 1\n");
      await page.keyboard.press("Control+Shift+K");
      await expect.poll(getDocText).not.toContain("  val = 1\n  val = 1");

      // 5. Ctrl+Z / Ctrl+Y: undo deletion and redo deletion
      await page.keyboard.press("Control+z");
      await expect.poll(getDocText).toContain("  val = 1\n  val = 1");
      await page.keyboard.press("Control+y");
      await expect.poll(getDocText).not.toContain("  val = 1\n  val = 1");

      // 6. Ctrl+D: select `val` on line 2 and next occurrence, verify both cursors edit together
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight"); // inside `val`
      await page.keyboard.press("Control+d"); // selects first `val`
      await page.keyboard.press("Control+d"); // selects second `val`
      await page.keyboard.type("num");
      await expect.poll(getDocText).toContain("num = 1\n  return num");
      await page.keyboard.press("Control+z"); // restore `val`
      await expect.poll(getDocText).toContain("val = 1\n  return val");

      // 7. Alt+Click: add extra multi-cursor on line 1 and line 2
      const viewLinesBox = await page.locator(".monaco-editor .view-lines").boundingBox();
      expect(viewLinesBox).not.toBeNull();
      await page.mouse.click(viewLinesBox!.x + 10, viewLinesBox!.y + 8);
      await page.keyboard.down("Alt");
      await page.mouse.click(viewLinesBox!.x + 10, viewLinesBox!.y + 32);
      await page.keyboard.up("Alt");
      await expect(page.locator(".monaco-editor .cursor")).toHaveCount(2);

      // 8. Ctrl+Shift+[: fold `def solve():` on line 1
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("Control+Shift+[");
      await expect(
        page.locator(".monaco-editor .cldr.codicon-folding-collapsed")
      ).toBeVisible();

      // 9. Ctrl+Space: trigger suggestions popup
      await page.keyboard.press("Control+End");
      await page.keyboard.type("va");
      await page.keyboard.press("Control+Space");
      await expect(page.locator(".monaco-editor .suggest-widget")).toBeVisible({
        timeout: 5000,
      });
      await page.keyboard.press("Escape");

      // 10. Ctrl+F / Ctrl+H: Find and Replace
      await page.keyboard.press("Control+f");
      await expect(page.locator(".monaco-editor .find-widget.visible")).toBeVisible();
      await page.keyboard.press("Control+h");
      await expect(
        page.locator(".monaco-editor .find-widget .replace-part")
      ).toBeVisible();
      await page.keyboard.press("Escape");

      // 11. Ctrl+G: Go to Line
      await page.keyboard.press("Control+g");
      await expect(page.locator(".quick-input-widget")).toBeVisible();
      await page.keyboard.press("Escape");

      // 12. F1: Command Palette
      await page.keyboard.press("F1");
      await expect(page.locator(".quick-input-widget")).toBeVisible();
      await page.keyboard.press("Escape");

      // 13. Ctrl+A: Select all
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await expect.poll(getDocText).toBe("");
    } finally {
      await context.close();
    }
  });

  test("responsive tabbed layout at 800px preserves editor state and 360px is usable with zero horizontal overflow", async ({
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
      await expect(page.getByText("No problem attached")).toBeVisible();

      await page.getByTestId("mobile-tab-console").click();
      await expect(page.getByTestId("terminal-console")).toBeVisible();

      await page.getByTestId("mobile-tab-editor").click();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible();
      await expect(page.locator(".monaco-editor").first()).toContainText("42");

      // Shrink viewport to 360x740 and verify zero horizontal overflow, usable editor height, and clickable tabs
      await page.setViewportSize({ width: 360, height: 740 });
      await expect(page.getByTestId("responsive-workspace-tabs")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow).toBe(false);

      const editorBox = await page.locator(".monaco-editor").first().boundingBox();
      expect(editorBox).not.toBeNull();
      expect(editorBox!.height).toBeGreaterThanOrEqual(150);
      await expect(page.locator(".monaco-editor").first()).toContainText("42");

      await page.getByTestId("mobile-tab-problem").click();
      await expect(page.getByText("No problem attached")).toBeVisible();
      await page.getByTestId("mobile-tab-editor").click();
      await expect(page.getByTestId("collaborative-editor")).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
