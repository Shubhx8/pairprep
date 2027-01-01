import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import http from "node:http";
import * as Y from "yjs";
import WebSocket from "ws";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
  E2E_CONFIG,
} from "./support/sessionHarness.js";

const MOD_KEY = process.platform === "darwin" ? "Meta" : "Control";
const E2E_API_PORT = process.env["E2E_PORT"] || "3001";
const E2E_API_BASE = `http://127.0.0.1:${E2E_API_PORT}`;
const E2E_WS_URL = `ws://127.0.0.1:${E2E_API_PORT}/sync`;
const STUB_RUNNER_PORT = 4199;
const STUB_RUNNER_SECRET =
  process.env["RUNNER_SECRET"] || "e2e_stub_runner_secret_at_least_32_chars_long";

function percentile(values: readonly number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1)
  );
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

async function ensureDbAvailable(): Promise<void> {
  const ok = await checkE2EDatabaseAvailable();
  if (!ok) {
    throw new Error(
      `Local MongoDB is not reachable at ${E2E_CONFIG.mongoUri}. Start MongoDB before running T16 perf & a11y E2E tests.`
    );
  }
}

async function createSeededRoom(
  browser: Browser,
  baseURL: string | undefined,
  title: string,
  options?: { viewport?: { width: number; height: number } }
): Promise<{
  context: BrowserContext;
  page: Page;
  slug: string;
  roomId: string;
  roomUrl: string;
  cleanup: () => Promise<void>;
}> {
  const seed = await seedE2EUserAndSession({
    displayName: "T16 Host",
    email: `t16.host.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
  });

  const context = await browser.newContext({
    viewport: options?.viewport ?? { width: 1280, height: 720 },
  });
  const baseOrigin = new URL(baseURL || "http://localhost:5174");

  await context.addCookies([
    {
      name: SESSION_COOKIE_NAME,
      value: seed.cookie.value,
      domain: baseOrigin.hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  const res = await context.request.post(`${baseOrigin.origin}/api/v1/rooms`, {
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "pairprep",
    },
    data: {
      title,
      language: "python",
      type: "practice",
    },
  });
  expect(res.status()).toBe(201);
  const body = (await res.json()) as { room: { id: string; slug: string } };
  const slug = body.room.slug;
  const roomId = body.room.id;
  const roomUrl = `${baseOrigin.origin}/r/${slug}`;
  const page = await context.newPage();

  const cleanup = async () => {
    try {
      await context.request.delete(`${baseOrigin.origin}/api/v1/rooms/${slug}`, {
        headers: { "X-Requested-With": "pairprep" },
      });
    } catch {
      // Ignore delete cleanup errors
    }
    await context.close();
    await seed.cleanup();
  };

  return { context, page, slug, roomId, roomUrl, cleanup };
}

function createPeerWebSocketClass(origin: string, cookie: string): typeof WebSocket {
  return class PeerWebSocket extends WebSocket {
    constructor(
      url: string | URL,
      protocols?: string | string[],
      opts?: WebSocket.ClientOptions
    ) {
      super(url, protocols, {
        ...opts,
        headers: {
          origin,
          cookie,
          ...(opts?.headers ?? {}),
        },
      });
    }
  };
}

async function startStubRunner(): Promise<{ close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          busy: false,
          dockerOk: true,
          memAvailableMb: 512,
          activeRunId: null,
          uptimeSec: 1,
        })
      );
      return;
    }

    if (req.url === "/execute" && req.method === "POST") {
      if (req.headers["x-runner-secret"] !== STUB_RUNNER_SECRET) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bad secret" } })
        );
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          runId: string;
        };
        const stdout = "kb-walk-ok\n";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            runId: parsed.runId,
            verdict: "Completed",
            exitCode: 0,
            signal: null,
            stdout,
            stderr: "",
            truncated: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            oomKilled: false,
            timedOut: false,
            durationMs: 25,
            peakOutputBytes: Buffer.byteLength(stdout, "utf8"),
          })
        );
      });
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_RUNNER_PORT, "127.0.0.1", () => resolve());
  });

  return {
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test.describe("T16 Polish, Command Palette, Vim, WCAG 2.1 AA & Performance", () => {
  test("1. Lazy chunk isolation, Ctrl+Shift+P palette, F1 scope, Vim sync + Read-Only viewer protection, reduced motion & Q6 polish", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await ensureDbAvailable();

    const baseOrigin = new URL(baseURL || "http://localhost:5174").origin;

    // A. Landing & Dashboard must download ZERO monaco-editor / monaco-vim assets
    const anonContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const anonPage = await anonContext.newPage();
    const landingRequests: string[] = [];
    anonPage.on("request", (req) => landingRequests.push(req.url()));

    await anonPage.goto(baseOrigin);
    const anonLandingFrame = anonPage.frameLocator(
      'iframe[src="/landing-page/index.html"]'
    );
    await expect(anonLandingFrame.locator("h1").first()).toBeVisible({ timeout: 15_000 });
    expect(landingRequests.some((u) => /monaco-editor/i.test(u))).toBe(false);
    expect(landingRequests.some((u) => /monaco-vim/i.test(u))).toBe(false);
    await anonContext.close();

    // Seed host + room
    const host = await createSeededRoom(browser, baseURL, "Polish Palette Room");
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });

    try {
      const hostRequests: string[] = [];
      host.page.on("request", (req) => hostRequests.push(req.url()));

      await host.page.goto(`${baseOrigin}/dashboard`);
      await expect(
        host.page.getByRole("heading", { name: /Sessions|Practice Rooms/i })
      ).toBeVisible({
        timeout: 15_000,
      });
      expect(hostRequests.some((u) => /monaco-editor/i.test(u))).toBe(false);
      expect(hostRequests.some((u) => /monaco-vim/i.test(u))).toBe(false);

      // Navigate into Room (default VS Code keymap -> 0 monaco-vim requests)
      hostRequests.length = 0;
      await host.page.goto(host.roomUrl);
      await expect(host.page.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(host.page.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });
      expect(hostRequests.some((u) => /monaco-vim/i.test(u))).toBe(false);

      // Q6(c): Export button label & title reflect <room-name>.py instead of hardcoded main.py
      const exportBtn = host.page.getByTestId("export-code-button");
      await expect(exportBtn).toHaveAttribute(
        "aria-label",
        "Download Polish-Palette-Room.py"
      );
      await expect(exportBtn).toHaveAttribute("title", "Download Polish-Palette-Room.py");

      // Join guest peer first as Editor to verify Q6(b) line-1 cursor flag unclipped
      const guestPage = await guestContext.newPage();
      await guestPage.goto(host.roomUrl);
      await expect(guestPage.getByLabel(/Your Display Name/i)).toBeVisible({
        timeout: 10_000,
      });
      await guestPage.getByLabel(/Your Display Name/i).fill("Viewer Peer");
      await guestPage.getByRole("button", { name: /Join as Guest/i }).click();
      await expect(guestPage.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(guestPage.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });

      const guestInput = guestPage.locator(".monaco-editor textarea.inputarea");
      await guestInput.focus();
      await guestPage.keyboard.type("z");
      await expect(host.page.locator(".monaco-editor")).toContainText("z", {
        timeout: 5_000,
      });
      await expect(host.page.locator(".yRemoteSelectionHead").first()).toBeVisible({
        timeout: 5_000,
      });
      const headOffsets = await host.page.evaluate(() => {
        const ed = document.querySelector(".monaco-editor")?.getBoundingClientRect();
        const head = document
          .querySelector(".yRemoteSelectionHead")
          ?.getBoundingClientRect();
        if (!ed || !head) return null;
        return { deltaTop: head.top - ed.top };
      });
      expect(headOffsets).not.toBeNull();
      // Q6(b): padding.top=22 keeps line 1 far enough below top edge so -1.35em cursor flag never clips
      expect(headOffsets!.deltaTop).toBeGreaterThanOrEqual(18);

      // Demote Guest to Read-Only Viewer via REST API
      const detailsRes = await host.context.request.get(
        `${baseOrigin}/api/v1/rooms/${host.slug}`
      );
      expect(detailsRes.status()).toBe(200);
      const details = (await detailsRes.json()) as {
        members: Array<{ id: string; displayName: string }>;
      };
      const guestMember = details.members.find((m) => m.displayName === "Viewer Peer");
      expect(guestMember).toBeDefined();
      const patchRoleRes = await host.context.request.patch(
        `${baseOrigin}/api/v1/rooms/${host.slug}/members/${guestMember!.id}`,
        {
          headers: { "X-Requested-With": "pairprep" },
          data: { role: "viewer" },
        }
      );
      expect(patchRoleRes.status()).toBe(200);
      await guestPage.reload();
      await expect(guestPage.getByText("Read-Only", { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(guestPage.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 10_000,
      });

      // B. Command Palette: Ctrl+Shift+P inside focused Monaco + theme + minimap + Escape focus restore
      const hostInput = host.page.locator(".monaco-editor textarea.inputarea");
      await hostInput.focus();
      await host.page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      await host.page.getByTestId("command-palette-input").fill("solarized light");
      await expect(
        host.page.getByTestId("palette-cmd-appearance.theme.solarized-light")
      ).toBeVisible();
      await host.page.keyboard.press("Enter");
      await expect(host.page.getByTestId("command-palette")).toBeHidden();
      await expect
        .poll(() => host.page.evaluate(() => document.documentElement.dataset["theme"]))
        .toBe("solarized-light");

      await host.page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      await host.page.getByTestId("command-palette-input").fill("minimap");
      await expect(
        host.page.getByTestId("palette-cmd-editor.minimap.toggle")
      ).toBeVisible();
      await host.page.keyboard.press("Enter");
      await expect(host.page.getByTestId("status-bar-minimap")).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      // Focus returns to Monaco after Escape (and after palette command execution)
      await expect
        .poll(() =>
          host.page.evaluate(() =>
            Boolean(document.activeElement?.closest(".monaco-editor"))
          )
        )
        .toBe(true);
      await host.page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      await host.page.keyboard.press("Escape");
      await expect(host.page.getByTestId("command-palette")).toBeHidden();
      await expect
        .poll(() =>
          host.page.evaluate(() =>
            Boolean(document.activeElement?.closest(".monaco-editor"))
          )
        )
        .toBe(true);

      // C. F1 inside Monaco opens Monaco quick command widget, NOT PairPrep Command Palette
      await host.page.keyboard.press("F1");
      await expect(host.page.locator(".monaco-editor .quick-input-widget")).toBeVisible({
        timeout: 5_000,
      });
      await expect(host.page.getByTestId("command-palette")).toBeHidden();
      await host.page.keyboard.press("Escape");
      await expect(host.page.locator(".monaco-editor .quick-input-widget")).toBeHidden();

      // F1 outside Monaco opens PairPrep Command Palette
      await host.page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur?.();
      });
      await host.page.getByTestId("command-palette-trigger").focus();
      await host.page.keyboard.press("F1");
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      await host.page.keyboard.press("Escape");
      await expect(host.page.getByTestId("command-palette")).toBeHidden();

      // D. Lazy Vim Mode: toggling Vim loads monaco-vim, dd syncs, Viewer stays protected, switch back resets cursor
      await host.page.getByTestId("settings-drawer-button").click();
      await expect(host.page.getByTestId("settings-drawer")).toBeVisible();
      await host.page.getByTestId("drawer-keymap-vim").click();
      await host.page.getByTestId("settings-drawer-close").click();

      await expect(host.page.getByTestId("status-bar-vim-mode")).toContainText("NORMAL", {
        timeout: 15_000,
      });
      expect(hostRequests.some((u) => /monaco-vim/i.test(u))).toBe(true);

      await hostInput.focus();
      await host.page.keyboard.press("i");
      await expect(host.page.getByTestId("status-bar-vim-mode")).toContainText("INSERT");
      await host.page.keyboard.type("VimSyncLine");
      await expect(guestPage.locator(".monaco-editor")).toContainText("VimSyncLine", {
        timeout: 5_000,
      });
      await host.page.keyboard.press("Escape");
      await expect(host.page.getByTestId("status-bar-vim-mode")).toContainText("NORMAL");
      await host.page.keyboard.press("d");
      await host.page.keyboard.press("d");
      await expect(host.page.locator(".monaco-editor")).not.toContainText("VimSyncLine");
      await expect(guestPage.locator(".monaco-editor")).not.toContainText("VimSyncLine", {
        timeout: 5_000,
      });

      // Read-Only Viewer with Vim enabled CANNOT mutate shared code via i / dd / x
      await guestPage.getByTestId("status-bar-keymap").click();
      await expect(guestPage.getByTestId("status-bar-vim-mode")).toBeVisible({
        timeout: 15_000,
      });
      const guestSnapshotBefore = await guestPage.evaluate(
        () => document.querySelector(".monaco-editor .view-lines")?.textContent ?? ""
      );
      await guestInput.focus();
      await guestPage.keyboard.type("iILLEGAL_VIM_EDIT");
      await guestPage.keyboard.press("Escape");
      await guestPage.keyboard.press("d");
      await guestPage.keyboard.press("d");
      await guestPage.keyboard.press("x");
      const guestSnapshotAfter = await guestPage.evaluate(
        () => document.querySelector(".monaco-editor .view-lines")?.textContent ?? ""
      );
      expect(guestSnapshotAfter).toBe(guestSnapshotBefore);
      await expect(host.page.locator(".monaco-editor")).not.toContainText(
        "ILLEGAL_VIM_EDIT"
      );

      // Switch Host back to VS Code -> clean disposal, zero modal trap
      await host.page.getByTestId("status-bar-keymap").click();
      await expect(host.page.getByTestId("status-bar-vim-mode")).toHaveCount(0);
      await hostInput.focus();
      await host.page.keyboard.type("BackToVSCode");
      await expect(host.page.locator(".monaco-editor")).toContainText("BackToVSCode");

      // E. Reduced motion works cleanly on Palette + Settings Drawer
      await host.page.emulateMedia({ reducedMotion: "reduce" });
      await host.page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      await host.page.keyboard.press("Escape");
      await expect(host.page.getByTestId("command-palette")).toBeHidden();

      // Q6(a): 360x740 mobile room header keeps title/badge and right controls cleanly separated with 0 overflow
      await host.page.setViewportSize({ width: 360, height: 740 });
      await expect(host.page.getByTestId("responsive-workspace")).toBeVisible();
      const headerGeometry = await host.page.evaluate(() => {
        const header = document.querySelector('[data-testid="room-header"]');
        const titleEl = header?.querySelector("h1");
        const toggleGroup = header?.querySelector('[aria-label="Panel layout controls"]');
        if (!header || !titleEl || !toggleGroup) return null;
        const hRect = header.getBoundingClientRect();
        const tRect = titleEl.getBoundingClientRect();
        const gRect = toggleGroup.getBoundingClientRect();
        return {
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          headerWidth: hRect.width,
          titleRight: tRect.right,
          groupLeft: gRect.left,
          headerRight: hRect.right,
          groupRight: gRect.right,
        };
      });
      expect(headerGeometry).not.toBeNull();
      expect(headerGeometry!.docScrollWidth).toBeLessThanOrEqual(
        headerGeometry!.innerWidth
      );
      expect(headerGeometry!.titleRight).toBeLessThanOrEqual(
        headerGeometry!.groupLeft + 1
      );
      expect(headerGeometry!.groupRight).toBeLessThanOrEqual(
        headerGeometry!.headerRight + 1
      );
      // T28 CO-3: mobile-replay-link sits adjacent to role="tablist" with 0 overlap and 0 overflow
      const mobileReplayLink = host.page.getByTestId("mobile-replay-link");
      await expect(mobileReplayLink).toBeVisible();
      const tablistLinkCheck = await host.page.evaluate(() => {
        const tablist = document.querySelector(
          '[data-testid="responsive-workspace-tabs"]'
        );
        const link = document.querySelector('[data-testid="mobile-replay-link"]');
        if (!tablist || !link) return null;
        return {
          insideTablist: tablist.contains(link),
          tablistRight: tablist.getBoundingClientRect().right,
          linkLeft: link.getBoundingClientRect().left,
          linkRight: link.getBoundingClientRect().right,
          innerWidth: window.innerWidth,
        };
      });
      expect(tablistLinkCheck).not.toBeNull();
      expect(tablistLinkCheck!.insideTablist).toBe(false);
      expect(tablistLinkCheck!.tablistRight).toBeLessThanOrEqual(
        tablistLinkCheck!.linkLeft + 1
      );
      expect(tablistLinkCheck!.linkRight).toBeLessThanOrEqual(
        tablistLinkCheck!.innerWidth + 1
      );
    } finally {
      await guestContext.close();
      await host.cleanup();
    }
  });

  test("2. WCAG 2.1 AA (@axe-core/playwright) across /, /dashboard, /r/:slug, Drawers & Palette + Skeleton barrier & CLS < 0.1", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await ensureDbAvailable();
    const baseOrigin = new URL(baseURL || "http://localhost:5174").origin;

    const installClsObserver = async (page: Page) => {
      await page.addInitScript(() => {
        const win = window as unknown as { __pairprepCls?: number };
        win.__pairprepCls = 0;
        if (typeof PerformanceObserver !== "undefined") {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as Array<{
              value?: number;
              hadRecentInput?: boolean;
            }>) {
              if (!entry.hadRecentInput) {
                win.__pairprepCls = (win.__pairprepCls ?? 0) + (entry.value ?? 0);
              }
            }
          });
          observer.observe({ type: "layout-shift", buffered: true });
        }
      });
    };

    // 1. Anonymous Landing Page (/) WCAG 2.1 AA + CLS
    const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const anonPage = await anonCtx.newPage();
    await installClsObserver(anonPage);
    await anonPage.goto(baseOrigin);
    const landingFrame = anonPage.frameLocator('iframe[src="/landing-page/index.html"]');
    await expect(landingFrame.locator("h1").first()).toBeVisible({ timeout: 15_000 });
    const heroCta = landingFrame
      .getByRole("link", { name: /Start a practice room/i })
      .first();
    await expect(heroCta).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(() =>
        heroCta.evaluate((node) => {
          let el: Element | null = node;
          while (el) {
            if (parseFloat(getComputedStyle(el).opacity) < 0.999) return false;
            el = el.parentElement;
          }
          return true;
        })
      )
      .toBe(true);

    const landingCls = await anonPage.evaluate(
      () => (window as unknown as { __pairprepCls?: number }).__pairprepCls ?? 0
    );
    expect(landingCls).toBeLessThan(0.1);

    const landingAxe = await new AxeBuilder({ page: anonPage })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(landingAxe.violations).toEqual([]);

    // 1b. NotFoundPage (/this-route-does-not-exist) WCAG 2.1 AA (UI-2 / Q6)
    await anonPage.goto(`${baseOrigin}/this-route-does-not-exist`);
    await expect(anonPage.getByTestId("not-found-page")).toBeVisible({ timeout: 10_000 });
    await expect(
      anonPage.getByRole("heading", { name: /Page not found/i })
    ).toBeVisible();
    const notFoundAxe = await new AxeBuilder({ page: anonPage })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(notFoundAxe.violations).toEqual([]);
    await anonCtx.close();

    // 2. Dashboard (/dashboard) & Room (/r/:slug) + Cold-Cache Editor Skeleton Gate
    const host = await createSeededRoom(browser, baseURL, "Axe Accessibility Audit");
    try {
      await installClsObserver(host.page);

      // Dashboard WCAG 2.1 AA + CLS
      await host.page.goto(`${baseOrigin}/dashboard`);
      await expect(
        host.page.getByRole("heading", { name: /Sessions|Practice Rooms/i })
      ).toBeVisible({
        timeout: 15_000,
      });
      await host.page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => r(null)))
      );
      const dashCls = await host.page.evaluate(
        () => (window as unknown as { __pairprepCls?: number }).__pairprepCls ?? 0
      );
      expect(dashCls).toBeLessThan(0.1);

      const dashAxe = await new AxeBuilder({ page: host.page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(dashAxe.violations).toEqual([]);

      // Room (/r/:slug): hold CollaborativeEditor chunk behind deterministic barrier so Skeleton renders first
      let releaseEditorChunk!: () => void;
      const chunkHeld = new Promise<void>((resolve) => {
        releaseEditorChunk = resolve;
      });
      let sawDelayedChunk = false;
      const chunkIntercepted = new Promise<void>((resolve) => {
        void host.page.route("**/*CollaborativeEditor*", async (route) => {
          sawDelayedChunk = true;
          resolve();
          await chunkHeld;
          await route.continue();
        });
      });

      const navStart = Date.now();
      const gotoPromise = host.page.goto(host.roomUrl);
      await chunkIntercepted;
      expect(sawDelayedChunk).toBe(true);
      await expect(host.page.getByTestId("editor-loading-fallback")).toBeVisible({
        timeout: 10_000,
      });
      releaseEditorChunk();
      await gotoPromise;
      await expect(host.page.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(host.page.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });
      const interactiveMs = Date.now() - navStart;
      console.log(
        `[T16 Cold-Cache Room Interactive incl. Skeleton gate] ${interactiveMs} ms`
      );
      await host.page.unroute("**/*CollaborativeEditor*");

      await host.page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => r(null)))
      );
      const roomCls = await host.page.evaluate(
        () => (window as unknown as { __pairprepCls?: number }).__pairprepCls ?? 0
      );
      console.log(`[T16 Room CLS] ${roomCls.toFixed(4)}`);
      expect(roomCls).toBeLessThan(0.1);

      const roomAxe = await new AxeBuilder({ page: host.page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(roomAxe.violations).toEqual([]);

      // Settings Drawer open axe audit
      await host.page.getByTestId("settings-drawer-button").click();
      await expect(host.page.getByTestId("settings-drawer")).toBeVisible();
      const drawerAxe = await new AxeBuilder({ page: host.page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(drawerAxe.violations).toEqual([]);
      await host.page.getByTestId("settings-drawer-close").click();

      // Command Palette open axe audit
      await host.page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(host.page.getByTestId("command-palette")).toBeVisible();
      const paletteAxe = await new AxeBuilder({ page: host.page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(paletteAxe.violations).toEqual([]);
      await host.page.keyboard.press("Escape");
    } finally {
      await host.cleanup();
    }
  });

  test("3. 6-Participant concurrency keeps keystroke P95 latency < 50ms (modelCommit & rAF paint)", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await ensureDbAvailable();
    const baseOrigin = new URL(baseURL || "http://localhost:5174").origin;
    const host = await createSeededRoom(browser, baseURL, "Six Peer Latency Benchmark");

    const peers: Array<{
      doc: Y.Doc;
      provider: HocuspocusProvider;
      ws: HocuspocusProviderWebsocket;
    }> = [];
    let peerInterval: ReturnType<typeof setInterval> | null = null;

    try {
      await host.page.goto(host.roomUrl);
      await expect(host.page.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(host.page.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });

      // Seed baseline lines so host types on line 1 while 5 concurrent peers edit line 4+
      const hostInput = host.page.locator(".monaco-editor textarea.inputarea");
      await hostInput.focus();
      await host.page.keyboard.type("# host line\n\n\n# peers");
      await expect(host.page.locator(".monaco-editor")).toContainText("# peers");

      // Join 5 real headless HocuspocusProvider peers (1 Playwright + 5 peers = 6 active room members)
      for (let i = 1; i <= 5; i++) {
        const joinRes = await fetch(`${E2E_API_BASE}/api/v1/rooms/${host.slug}/join`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "pairprep",
            Origin: baseOrigin,
          },
          body: JSON.stringify({ displayName: `Headless Peer ${i}` }),
        });
        expect(joinRes.status).toBe(200);
        const rawCookies = joinRes.headers.getSetCookie?.() ?? [];
        const fallbackCookie = joinRes.headers.get("set-cookie");
        const cookiePairs = (
          rawCookies.length > 0 ? rawCookies : fallbackCookie ? [fallbackCookie] : []
        )
          .map((c) => c.split(";")[0]?.trim() || "")
          .filter(Boolean);
        expect(
          cookiePairs.some(
            (c) =>
              c.startsWith("pairprep.guest=") || c.startsWith(`${SESSION_COOKIE_NAME}=`)
          )
        ).toBe(true);
        const peerCookieHeader = cookiePairs.join("; ");

        const doc = new Y.Doc();
        const ws = new HocuspocusProviderWebsocket({
          url: E2E_WS_URL,
          WebSocketPolyfill: createPeerWebSocketClass(baseOrigin, peerCookieHeader),
          connect: true,
        });

        let syncedResolve!: () => void;
        let syncedReject!: (err: Error) => void;
        const syncedPromise = new Promise<void>((res, rej) => {
          syncedResolve = res;
          syncedReject = rej;
        });

        const provider = new HocuspocusProvider({
          websocketProvider: ws,
          name: host.roomId,
          document: doc,
          onSynced: ({ state }) => {
            if (state) syncedResolve();
          },
          onAuthenticationFailed: ({ reason }) => {
            syncedReject(
              new Error(`Peer ${i} Hocuspocus auth failed: ${reason || "unknown"}`)
            );
          },
          onClose: ({ event }) => {
            if (event?.code && event.code >= 4000) {
              syncedReject(
                new Error(`Peer ${i} closed early: ${event.code} ${event.reason}`)
              );
            }
          },
        });
        provider.attach();
        provider.setAwarenessField("user", {
          name: `Peer ${i}`,
          color: "#0072B2",
        });

        peers.push({ doc, provider, ws });
        await syncedPromise;
      }

      // Periodically push remote peer edits ('*' only) + awareness cursor activity during typing benchmark
      let tick = 0;
      peerInterval = setInterval(() => {
        const peer = peers[tick % peers.length];
        tick++;
        if (!peer) return;
        const ytext = peer.doc.getText("code:freeform:python");
        peer.doc.transact(() => {
          ytext.insert(ytext.length, "*");
        });
        peer.provider.setAwarenessField("cursor", {
          anchor: Math.max(0, ytext.length - 1),
          head: Math.max(0, ytext.length - 1),
        });
      }, 250);

      // Position Host caret at end of line 1 and measure keydown -> modelCommit & keydown -> rAF paint
      await hostInput.focus();
      await host.page.keyboard.press(
        process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home"
      );
      await host.page.keyboard.press("End");

      const chars = [
        "a",
        "b",
        "c", // 3 warmup
        ..."abcdefghijklmnopqrstuvwxyz0123", // 30 measured
      ];

      const modelSamples: number[] = [];
      const paintSamples: number[] = [];

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i]!;
        const prevCount = await host.page.evaluate((expectedChar) => {
          const text =
            document.querySelector(".monaco-editor .view-lines")?.textContent ?? "";
          return text.split(expectedChar).length - 1;
        }, ch);

        const samplePromise = host.page.evaluate(
          ({ expectedChar, baselineCount }) => {
            return new Promise<{ modelMs: number; paintMs: number }>(
              (resolve, reject) => {
                const viewLines = document.querySelector(".monaco-editor .view-lines");
                const textarea = document.querySelector(
                  ".monaco-editor textarea.inputarea"
                );
                if (!viewLines || !textarea) {
                  reject(new Error("Missing Monaco view-lines or textarea"));
                  return;
                }
                let tDown = 0;
                const timer = window.setTimeout(() => {
                  cleanup();
                  reject(new Error(`Timed out waiting for keystroke '${expectedChar}'`));
                }, 3000);

                const onKeyDown = (ev: Event) => {
                  const ke = ev as KeyboardEvent;
                  if (ke.key === expectedChar) {
                    tDown = performance.now();
                  }
                };
                textarea.addEventListener("keydown", onKeyDown, { capture: true });

                const observer = new MutationObserver(() => {
                  const txt = viewLines.textContent ?? "";
                  const count = txt.split(expectedChar).length - 1;
                  if (count <= baselineCount) return;
                  const tModel = performance.now();
                  const start = tDown || tModel;
                  const modelMs = tModel - start;
                  requestAnimationFrame(() => {
                    const paintMs = performance.now() - start;
                    cleanup();
                    resolve({ modelMs, paintMs });
                  });
                });
                observer.observe(viewLines, {
                  childList: true,
                  subtree: true,
                  characterData: true,
                });

                function cleanup() {
                  window.clearTimeout(timer);
                  textarea?.removeEventListener("keydown", onKeyDown, { capture: true });
                  observer.disconnect();
                }
              }
            );
          },
          { expectedChar: ch, baselineCount: prevCount }
        );

        await host.page.keyboard.press(ch);
        const { modelMs, paintMs } = await samplePromise;
        if (i >= 3) {
          modelSamples.push(modelMs);
          paintSamples.push(paintMs);
        }
      }

      const p50Model = percentile(modelSamples, 50);
      const p95Model = percentile(modelSamples, 95);
      const maxModel = Math.max(...modelSamples).toFixed(2);
      const p50Paint = percentile(paintSamples, 50);
      const p95Paint = percentile(paintSamples, 95);
      const maxPaint = Math.max(...paintSamples).toFixed(2);

      console.log(
        `[T16 6-Peer Latency (n=${modelSamples.length})] modelCommit P50=${p50Model}ms P95=${p95Model}ms Max=${maxModel}ms | rAF Paint P50=${p50Paint}ms P95=${p95Paint}ms Max=${maxPaint}ms`
      );

      expect(p95Model).toBeLessThan(50);
      expect(p95Paint).toBeLessThan(50);
    } finally {
      if (peerInterval) clearInterval(peerInterval);
      for (const p of peers) {
        try {
          p.provider.destroy();
          p.ws.destroy();
          p.doc.destroy();
        } catch {
          // ignore
        }
      }
      await host.cleanup();
    }
  });

  test("4. Full keyboard-only core flow walk (/dashboard -> create -> palette -> edit -> Ctrl+M Tab escape -> Ctrl+Enter Run -> Ctrl+J Chat -> Ctrl+B Members)", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await ensureDbAvailable();
    const runner = await startStubRunner();

    const seed = await seedE2EUserAndSession({
      displayName: "Keyboard Navigator",
      email: `kb.walk.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const baseOrigin = new URL(baseURL || "http://localhost:5174");
    await context.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: seed.cookie.value,
        domain: baseOrigin.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    let createdSlug: string | null = null;

    try {
      // 1. Dashboard: Tab to "New Room" button, press Enter, fill title via keyboard, Enter to create
      await page.goto(`${baseOrigin.origin}/dashboard`);
      await expect(
        page.getByRole("heading", { name: /Sessions|Practice Rooms/i })
      ).toBeVisible({
        timeout: 15_000,
      });

      const newRoomBtn = page.getByRole("button", { name: "New Room" });
      await newRoomBtn.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#room-title")).toBeVisible({ timeout: 5_000 });
      await page.locator("#room-title").focus();
      await page.keyboard.type("Keyboard Walk Room");
      await page.keyboard.press("Enter");

      await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15_000 });
      createdSlug = page.url().split("/r/")[1] ?? null;

      await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });

      // 2. Command Palette via Ctrl+Shift+P -> theme switch
      await page.keyboard.press(`${MOD_KEY}+Shift+P`);
      await expect(page.getByTestId("command-palette")).toBeVisible();
      await page.getByTestId("command-palette-input").fill("solarized dark");
      await expect(
        page.getByTestId("palette-cmd-appearance.theme.solarized-dark")
      ).toBeVisible();
      await page.keyboard.press("Enter");
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset["theme"]))
        .toBe("solarized-dark");

      // 3. Tab into Monaco with pure keyboard navigation (zero mouse)
      let reachedEditor = false;
      for (let i = 0; i < 45; i++) {
        await page.keyboard.press("Tab");
        reachedEditor = await page.evaluate(() =>
          Boolean(document.activeElement?.closest(".monaco-editor"))
        );
        if (reachedEditor) break;
      }
      expect(reachedEditor).toBe(true);

      // Type Python code & run via Ctrl+Enter against stub runner
      await page.keyboard.type('print("kb-walk-ok")');
      await page.keyboard.press(`${MOD_KEY}+Enter`);
      await expect(page.getByTestId("terminal-verdict-badge")).toContainText(
        "Completed",
        {
          timeout: 15_000,
        }
      );
      await expect(page.getByTestId("terminal-stdout-pre")).toContainText("kb-walk-ok");

      // 4. Exit Monaco via Ctrl+M (Toggle Tab Key Moves Focus) + Tab without inserting a tab char
      await page.keyboard.press("Control+m");
      await page.keyboard.press("Tab");
      const escapedEditor = await page.evaluate(() => ({
        inEditor: Boolean(document.activeElement?.closest(".monaco-editor")),
        value: document.querySelector(".monaco-editor .view-lines")?.textContent ?? "",
      }));
      expect(escapedEditor.inEditor).toBe(false);
      expect(escapedEditor.value).not.toContain("\t");

      // 5. Open Chat via Ctrl+J, type message & Enter
      await page.keyboard.press(`${MOD_KEY}+j`);
      await expect(page.getByTestId("chat-panel")).toBeVisible();
      const chatInput = page.getByTestId("chat-composer-textarea");
      await chatInput.focus();
      await page.keyboard.type("keyboard chat message");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("chat-messages-log")).toContainText(
        "keyboard chat message",
        { timeout: 10_000 }
      );

      // 6. Tab out of textarea & switch to Members panel via Ctrl+B
      await page.keyboard.press("Tab");
      await page.keyboard.press(`${MOD_KEY}+b`);
      await expect(page.getByTestId("members-panel")).toBeVisible();
    } finally {
      if (createdSlug) {
        try {
          await context.request.delete(
            `${baseOrigin.origin}/api/v1/rooms/${createdSlug}`,
            {
              headers: { "X-Requested-With": "pairprep" },
            }
          );
        } catch {
          // ignore
        }
      }
      await context.close();
      await seed.cleanup();
      await runner.close();
    }
  });

  test("5. Legal pages (/privacy & /terms) pass WCAG 2.1 AA (dark & light) and 360x800 0px overflow", async ({
    browser,
    baseURL,
  }) => {
    const baseOrigin = new URL(baseURL || "http://localhost:5174");
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    try {
      for (const route of ["/privacy", "/terms"] as const) {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`${baseOrigin.origin}${route}`);
        await expect(page.locator("h1")).toBeVisible({ timeout: 10_000 });

        for (const theme of ["dark", "light"] as const) {
          await page.evaluate((t) => {
            document.documentElement.setAttribute("data-theme", t);
          }, theme);
          await page.waitForTimeout(100);
          const scan = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
            .analyze();
          expect(scan.violations, `${route} (${theme}) axe violations`).toEqual([]);
        }

        await page.setViewportSize({ width: 360, height: 800 });
        await page.waitForTimeout(100);
        const overflowPx = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        expect(overflowPx, `${route} 360x800 horizontal overflow`).toBeLessThanOrEqual(0);
      }
    } finally {
      await context.close();
    }
  });
});
