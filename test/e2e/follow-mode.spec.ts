import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

async function ensureMembersPanelOpen(page: Page) {
  const panel = page.getByTestId("members-panel");
  if (!(await panel.isVisible().catch(() => false))) {
    const toggle = page.getByTestId("members-toggle-button");
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
    } else {
      const tab = page.getByRole("tab", { name: /members|participants/i });
      if (await tab.isVisible().catch(() => false)) {
        await tab.click();
      }
    }
    await expect(panel).toBeVisible({ timeout: 10_000 });
  }
}

async function assertZeroOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(0);
}

test.describe("T22 Follow Mode (FM-1, FM-2, FM-3)", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("tracks viewport without snap-back, preserves follow on Ctrl+K, re-hydrates Tab 2, exits on wheel/Escape/offline, passes axe/CSP/360px", async ({
    browser,
    baseURL,
  }) => {
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const ownerSeed = await seedE2EUserAndSession({
      displayName: "Alice Follow",
      email: `alice.fm.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 800 } });
    await ownerCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: ownerSeed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const guestCtx = await browser.newContext({ viewport: { width: 1440, height: 800 } });

    const ownerPage = await ownerCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const cspViolations: string[] = [];

    ownerPage.on("console", (msg) => {
      if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
    });
    guestPage.on("console", (msg) => {
      if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
    });

    let roomSlug = "";
    try {
      // Create practice room via API
      const createRes = await ownerCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: { title: "T22 Follow Test", language: "python" },
      });
      expect(createRes.status()).toBe(201);
      const createBody = (await createRes.json()) as { room: { slug: string } };
      roomSlug = createBody.room.slug;

      await ownerPage.goto(`${appBase}/r/${roomSlug}`);
      await expect(ownerPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15_000,
      });

      // Seed 120 lines into Yjs doc so editors are scrollable
      const code120 = Array.from(
        { length: 120 },
        (_, i) => `# line ${i + 1}\nvalue_${i + 1} = ${i + 1}`
      ).join("\n");
      await ownerPage.waitForFunction(
        () =>
          Boolean(
            (window as unknown as { __pairprep_sync?: { doc?: unknown } }).__pairprep_sync
              ?.doc
          ),
        { timeout: 10_000 }
      );
      await ownerPage.evaluate((text) => {
        const sync = (
          window as unknown as {
            __pairprep_sync?: {
              doc?: {
                getText: (k: string) => {
                  delete: (a: number, b: number) => void;
                  length: number;
                  insert: (i: number, t: string) => void;
                };
              };
            };
          }
        ).__pairprep_sync;
        const field =
          document
            .querySelector('[data-testid="collaborative-editor"]')
            ?.getAttribute("data-active-field") ?? "code";
        const ytext = sync?.doc?.getText(field);
        if (ytext) {
          if (ytext.length > 0) ytext.delete(0, ytext.length);
          ytext.insert(0, text);
        }
      }, code120);

      // Guest joins
      await guestPage.goto(`${appBase}/r/${roomSlug}`);
      await guestPage.locator("#guest-name").fill("Bob Follower");
      await guestPage.getByRole("button", { name: /join/i }).click();
      await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 15_000,
      });

      // Open MembersPanel on both & confirm 2 online
      await ensureMembersPanelOpen(ownerPage);
      await ensureMembersPanelOpen(guestPage);
      await expect(ownerPage.getByTestId("participant-counts")).toContainText(
        /2 online/i,
        {
          timeout: 10_000,
        }
      );

      // User B clicks User A's name button to start following (FM-1)
      const followBtn = guestPage.locator('[data-testid^="follow-member-"]').first();
      await expect(followBtn).toBeVisible();
      await followBtn.click();

      await expect(guestPage.getByTestId("floating-follow-pill")).toContainText(
        "Following Alice Follow"
      );
      await expect(ownerPage.getByTestId("status-bar-followers")).toContainText(
        "Bob Follower is following you",
        { timeout: 10_000 }
      );

      // FM-3 multi-tab re-hydration: open Tab 2 for Alice while Tab 1 stays open
      const ownerTab2 = await ownerCtx.newPage();
      await ownerTab2.goto(`${appBase}/r/${roomSlug}`);
      await expect(ownerTab2.getByTestId("status-bar-followers")).toContainText(
        "Bob Follower is following you",
        { timeout: 10_000 }
      );

      // Alice scrolls down using real mouse wheel without moving cursor -> Bob tracks scroll (FM-1)
      const getMinVisibleLine = (page: Page) =>
        page.evaluate(() => {
          const nums = Array.from(document.querySelectorAll(".line-numbers"))
            .map((el) => Number.parseInt(el.textContent?.trim() ?? "", 10))
            .filter((n) => Number.isFinite(n) && n > 0);
          return nums.length > 0 ? Math.min(...nums) : 0;
        });

      // Bring Alice's Tab 1 back to front, verify code is rendered, and scroll with wheel ticks
      await ownerPage.bringToFront();
      await ownerPage.waitForFunction(
        () => document.querySelectorAll(".line-numbers").length >= 10,
        { timeout: 5000 }
      );
      const ownerBox = await ownerPage.locator(".monaco-editor").first().boundingBox();
      expect(ownerBox).not.toBeNull();
      await ownerPage.mouse.move(
        ownerBox!.x + ownerBox!.width / 2,
        ownerBox!.y + ownerBox!.height / 2
      );
      for (let step = 0; step < 12; step++) {
        await ownerPage.mouse.wheel(0, 400);
        await ownerPage.waitForTimeout(30);
      }
      await expect
        .poll(() => getMinVisibleLine(ownerPage), { timeout: 3000 })
        .toBeGreaterThan(25);
      const ownerTopLine = await getMinVisibleLine(ownerPage);

      await expect
        .poll(() => getMinVisibleLine(guestPage), { timeout: 3000 })
        .toBeGreaterThanOrEqual(ownerTopLine - 5);

      // Ctrl+K opens Command Palette without cancelling Follow Mode
      await guestPage.bringToFront();
      await guestPage.keyboard.press("Control+k");
      await expect(guestPage.getByTestId("command-palette")).toBeVisible({
        timeout: 5000,
      });
      await expect(guestPage.getByTestId("floating-follow-pill")).toBeVisible();
      await guestPage.keyboard.press("Escape");
      await expect(guestPage.getByTestId("command-palette")).toBeHidden({
        timeout: 3000,
      });
      await expect(guestPage.getByTestId("floating-follow-pill")).toBeVisible();

      // Manual wheel inside Bob's editor stops following & clears Alice's badge (FM-2, FM-3)
      const guestBox = await guestPage.locator(".monaco-editor").first().boundingBox();
      expect(guestBox).not.toBeNull();
      await guestPage.mouse.move(
        guestBox!.x + guestBox!.width / 2,
        guestBox!.y + guestBox!.height / 2
      );
      await guestPage.mouse.wheel(0, -300);
      await expect(guestPage.getByTestId("follow-notice")).toContainText(
        "Stopped following Alice Follow",
        { timeout: 5000 }
      );
      await expect(ownerPage.getByTestId("status-bar-followers")).toBeHidden({
        timeout: 5000,
      });

      // Axe accessibility check on desktop while Follow active
      await followBtn.focus();
      await guestPage.keyboard.press("Enter");
      await expect(guestPage.getByTestId("floating-follow-pill")).toBeVisible();
      await expect(ownerPage.getByTestId("status-bar-followers")).toBeVisible({
        timeout: 10_000,
      });
      const axeRes = await new AxeBuilder({ page: guestPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axeRes.violations, "Axe violations on Follow Mode").toEqual([]);

      // T22d regression: short follower retains target's visible cursor after tiny target scroll
      await ownerTab2.close();
      await ownerPage.bringToFront();
      await ownerPage.mouse.click(
        ownerBox!.x + ownerBox!.width / 2,
        ownerBox!.y + ownerBox!.height / 2
      );
      await ownerPage.keyboard.press("Control+Home");
      await guestPage.setViewportSize({ width: 1440, height: 500 });
      await guestPage.waitForTimeout(300);
      for (let i = 0; i < 18; i++) {
        await ownerPage.keyboard.press("ArrowDown");
      }
      await ownerPage.waitForTimeout(300);
      const ownerCurText = await ownerPage.getByTestId("status-bar-cursor").textContent();
      const ownerLn = Number.parseInt(
        /Ln\s+(\d+)/.exec(ownerCurText || "")?.[1] ?? "0",
        10
      );
      expect(ownerLn).toBeGreaterThan(15);
      // Tiny scroll by owner (cursor stays visible to owner!)
      await ownerPage.mouse.move(
        ownerBox!.x + ownerBox!.width / 2,
        ownerBox!.y + ownerBox!.height / 2
      );
      await ownerPage.mouse.wheel(0, 60);
      await guestPage.waitForTimeout(400);
      const guestShortMax = await guestPage.evaluate(() => {
        const nums = Array.from(document.querySelectorAll(".line-numbers"))
          .map((el) => Number.parseInt(el.textContent?.trim() ?? "", 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        return nums.length > 0 ? Math.max(...nums) : 0;
      });
      expect(
        guestShortMax,
        `Short follower must still display owner's visible cursor Ln ${ownerLn}`
      ).toBeGreaterThanOrEqual(ownerLn);

      // T22d regression: target page reload keeps follower connected & restores FM-3 badge
      await ownerPage.reload({ waitUntil: "domcontentloaded" });
      await expect(ownerPage.getByTestId("status-bar-followers")).toContainText(
        "Bob Follower is following you",
        { timeout: 15_000 }
      );
      await expect(guestPage.getByTestId("floating-follow-pill")).toBeVisible();

      // Target disconnects last tab -> follower exits cleanly after 4s grace window
      await ownerPage.close();
      await expect(guestPage.getByTestId("follow-notice")).toContainText(
        "Alice Follow went offline",
        { timeout: 12_000 }
      );
      await expect(guestPage.getByTestId("floating-follow-pill")).toBeHidden();

      // Mobile 360x800 zero horizontal overflow
      await guestPage.setViewportSize({ width: 360, height: 800 });
      await assertZeroOverflow(guestPage, "follow mode mobile 360x800");

      expect(cspViolations, "CSP violations detected").toEqual([]);
    } finally {
      if (roomSlug) {
        await ownerCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await ownerCtx.close();
      await guestCtx.close();
    }
  });
});
