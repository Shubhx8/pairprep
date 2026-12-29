import { test, expect, type Page } from "@playwright/test";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
  E2E_CONFIG,
} from "./support/sessionHarness.js";

/**
 * Task 13 — Live Change Indicators E2E Suite (PRD LIVE-1..8).
 *
 * Uses two real Chromium contexts against the full dev stack + MongoDB:
 * - LIVE-1: Remote edit highlight P95 <= 200ms after warm-up, clears <= 3s, no local highlight
 * - LIVE-2: Cursor name flag active, shrinks to idle via stylesheet after 3s
 * - LIVE-3: Typing indicator in both Members panel and Chat footer, clears after 2s
 * - LIVE-4: Gutter marker bar + initial appears and clears after 3s
 * - LIVE-5: Off-screen cue appears when editing outside viewport; click jumps; no auto-scroll
 * - LIVE-6: Caret stays on exact same text when peer inserts 10 lines above it
 * - LIVE-7: Reduced-motion static marker, highlights toggle off, aria-live announcements
 * - LIVE-8: >20-line remote paste shows single notice with Jump button and no range flash
 */

async function setupTwoParticipants(
  browser: import("@playwright/test").Browser,
  baseURL: string | undefined,
  roomTitle: string
) {
  const hostSeed = await seedE2EUserAndSession({
    displayName: "Meera Host",
    email: `meera.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@pairprep.com`,
  });

  const hostContext = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const guestContext = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });

  const urlObj = new URL(baseURL || "http://localhost:5173");
  await hostContext.addCookies([
    {
      name: SESSION_COOKIE_NAME,
      value: hostSeed.cookie.value,
      domain: urlObj.hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  const hostPage = await hostContext.newPage();
  await hostPage.goto("/dashboard");
  await expect(
    hostPage.getByRole("heading", { name: /Sessions|Practice Rooms/i })
  ).toBeVisible({
    timeout: 15000,
  });
  await hostPage.getByRole("button", { name: /Create Practice Room|New Room/i }).click();
  await hostPage.getByLabel(/Room Title/i).fill(roomTitle);
  await hostPage.getByRole("button", { name: /^Create Room$/i }).click();
  await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 10000 });
  const roomUrl = hostPage.url();

  await expect(hostPage.getByTestId("collaborative-editor")).toBeVisible({
    timeout: 10000,
  });
  await expect(hostPage.locator(".monaco-editor")).toBeVisible({ timeout: 10000 });
  await expect(hostPage.getByRole("status").first()).toHaveText(/Synced/i, {
    timeout: 10000,
  });

  const guestPage = await guestContext.newPage();
  await guestPage.goto(roomUrl);
  await expect(guestPage.getByLabel(/Your Display Name/i)).toBeVisible({
    timeout: 10000,
  });
  await guestPage.getByLabel(/Your Display Name/i).fill("Rohan Peer");
  await guestPage.getByRole("button", { name: /Join as Guest/i }).click();

  await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
    timeout: 10000,
  });
  await expect(guestPage.locator(".monaco-editor")).toBeVisible({ timeout: 10000 });
  await expect(guestPage.getByRole("status").first()).toHaveText(/Synced/i, {
    timeout: 10000,
  });

  const cleanup = async () => {
    await hostContext.close();
    await guestContext.close();
    await hostSeed.cleanup();
  };

  return { hostContext, guestContext, hostPage, guestPage, roomUrl, cleanup };
}

async function ensureDbAvailable() {
  const isCI = Boolean(process.env["CI"]);
  const dbAvailable = await checkE2EDatabaseAvailable();
  if (!dbAvailable) {
    if (isCI) {
      throw new Error(
        `CI Failure: E2E database '${E2E_CONFIG.database}' is unreachable at ${E2E_CONFIG.mongoUri}.`
      );
    }
    test.skip(
      true,
      `Real-stack E2E test requires active database '${E2E_CONFIG.database}'.`
    );
  }
}

async function waitForHighlightAppearance(
  page: Page,
  action: () => Promise<void>
): Promise<number> {
  const armPromise = page.evaluate(() => {
    return new Promise<number>((resolve, reject) => {
      const root = document.querySelector(".monaco-editor");
      if (!root) {
        reject(new Error("Missing .monaco-editor"));
        return;
      }
      const start = performance.now();
      const timeout = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error("Timed out waiting for remote highlight decoration"));
      }, 2500);
      const observer = new MutationObserver(() => {
        const nodes = root.querySelectorAll(".pairprep-remote-edit");
        if (nodes.length > 0) {
          window.clearTimeout(timeout);
          observer.disconnect();
          resolve(performance.now() - start);
        }
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true });
    });
  });

  await action();
  return armPromise;
}

test.describe("Live Change Indicators (T13 / LIVE-1..8)", () => {
  test("highlight appears <= 200ms P95, clears <= 3s, never flashes own edits, gutter & typing indicators work, cursor flag shrinks to idle", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    await ensureDbAvailable();
    const { hostPage, guestPage, cleanup } = await setupTwoParticipants(
      browser,
      baseURL,
      "Live Indicators Timing"
    );

    try {
      const guestInput = guestPage.locator(".monaco-editor textarea.inputarea");
      const hostInput = hostPage.locator(".monaco-editor textarea.inputarea");

      // 1. Local edits on Host MUST NOT produce remote highlights on Host
      await hostInput.focus();
      await hostPage.keyboard.type("local");
      await expect(hostPage.locator(".monaco-editor")).toContainText("local");
      await expect(hostPage.locator(".monaco-editor .pairprep-remote-edit")).toHaveCount(
        0
      );

      // 2. Warm up with 2 synced keystrokes before measuring P95 latency (Refinement 7)
      await guestInput.focus();
      await guestPage.keyboard.type("xy");
      await expect(hostPage.locator(".monaco-editor")).toContainText("xy", {
        timeout: 5000,
      });

      // Wait for warmup decorations to clear
      await expect(hostPage.locator(".monaco-editor .pairprep-remote-edit")).toHaveCount(
        0,
        { timeout: 3500 }
      );

      // Read Rohan's exact Okabe-Ito color from awareness CSS to verify LIVE-1 highlight color
      const rohanColorRgb = await hostPage.evaluate(() => {
        const css =
          document.querySelector('style[data-pairprep-awareness="true"]')?.textContent ??
          "";
        const match = css.match(/border-left:\s*2px solid (#[0-9a-fA-F]{6})/);
        if (!match) return null;
        const hex = match[1]!.slice(1);
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return `rgb(${r}, ${g}, ${b})`;
      });
      expect(rohanColorRgb).not.toBeNull();

      // 3. Measure 6 keystrokes for LIVE-1 P95 <= 200ms
      const samples: number[] = [];
      for (const ch of ["a", "b", "c", "d", "e", "f"]) {
        const latency = await waitForHighlightAppearance(hostPage, async () => {
          await guestPage.keyboard.type(ch);
        });
        samples.push(latency);
        // Verify highlight decoration carries Rohan's exact author color
        const highlightBorderColor = await hostPage
          .locator(".monaco-editor .pairprep-remote-edit")
          .first()
          .evaluate((el) => getComputedStyle(el).borderBottomColor);
        expect(highlightBorderColor).toBe(rohanColorRgb);
        // Confirm typing indicators appeared in Members panel immediately
        await expect(hostPage.getByTestId("members-typing-indicator")).toContainText(
          "Rohan Peer is typing",
          { timeout: 1000 }
        );
        // Verify gutter marker bar appears (LIVE-4)
        await expect(
          hostPage.locator(".monaco-editor .pairprep-remote-gutter").first()
        ).toBeAttached({ timeout: 1000 });
        await expect(
          hostPage.locator(".monaco-editor .pairprep-remote-edit")
        ).toHaveCount(0, { timeout: 3000 });
      }

      samples.sort((a, b) => a - b);
      const p95 =
        samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))]!;
      expect(p95).toBeLessThanOrEqual(200);

      // 4. Open Chat panel explicitly and verify LIVE-3 typing indicator in Chat footer
      await hostPage.getByTestId("chat-trigger-button").click();
      await expect(hostPage.getByTestId("chat-panel")).toBeVisible();
      await guestInput.focus();
      await guestPage.keyboard.type("z");
      await expect(hostPage.getByTestId("chat-typing-indicator")).toContainText(
        "Rohan Peer is typing",
        { timeout: 1000 }
      );

      // Verify typing indicator clears after ~2s
      await expect(hostPage.getByTestId("chat-typing-indicator")).toHaveCount(0, {
        timeout: 3500,
      });

      // Verify LIVE-2 cursor flag transitions to idle via stylesheet after 3s
      await expect
        .poll(
          async () =>
            hostPage
              .locator('style[data-pairprep-awareness="true"]')
              .textContent()
              .then((t) => t ?? ""),
          { timeout: 4500 }
        )
        .toContain("flag-state: idle");

      // Verify LIVE-4 gutter clears after 3s
      await expect(
        hostPage.locator(".monaco-editor .pairprep-remote-gutter")
      ).toHaveCount(0, { timeout: 4000 });
    } finally {
      await cleanup();
    }
  });

  test("LIVE-6 caret stays on same text when peer inserts 10 lines above; LIVE-5 off-screen cue jumps without auto-scroll", async ({
    browser,
    baseURL,
  }) => {
    await ensureDbAvailable();
    const { hostPage, guestPage, cleanup } = await setupTwoParticipants(
      browser,
      baseURL,
      "Live Caret & Offscreen"
    );

    try {
      // Seed 35 lines via Y.Doc on host so editor scrolls cleanly
      await hostPage.evaluate(() => {
        const sync = (
          window as unknown as {
            __pairprep_sync?: {
              doc: { getText: (k: string) => { insert: (i: number, s: string) => void } };
            };
          }
        ).__pairprep_sync;
        if (!sync) throw new Error("Missing __pairprep_sync");
        const lines = Array.from({ length: 35 }, (_, i) =>
          i === 19 ? "const TARGET_SENTINEL = 42;" : `const line_${i + 1} = ${i + 1};`
        ).join("\n");
        const field =
          document
            .querySelector('[data-testid="collaborative-editor"]')
            ?.getAttribute("data-active-field") ?? "code";
        sync.doc.getText(field).insert(0, lines);
      });

      await guestPage.waitForFunction(
        () => {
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
          return Boolean(sync?.doc.getText(field).toString().includes("TARGET_SENTINEL"));
        },
        undefined,
        { timeout: 8000 }
      );

      // Place Host caret right on TARGET_SENTINEL on line 20 using Find or keyboard nav
      const hostInput = hostPage.locator(".monaco-editor textarea.inputarea");
      await hostInput.focus();
      await hostPage.keyboard.press("Control+Home");
      for (let i = 0; i < 19; i++) {
        await hostPage.keyboard.press("ArrowDown");
      }
      for (let i = 0; i < 6; i++) {
        await hostPage.keyboard.press("ArrowRight");
      }

      // Capture text right after Host's caret via clipboard/model using __pairprep_sync
      const beforeOffset = await hostPage.evaluate(() => {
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
        return sync?.doc.getText(field).toString().indexOf("TARGET_SENTINEL") ?? -1;
      });
      expect(beforeOffset).toBeGreaterThan(0);

      // Capture TARGET_SENTINEL viewport position, line number, and vertical scrollbar offset
      const beforeViewport = await hostPage.evaluate(() => {
        const lines = Array.from(document.querySelectorAll(".monaco-editor .view-line"));
        const sentinelLine = lines.find((el) =>
          el.textContent?.includes("TARGET_SENTINEL")
        );
        const sentinelTop = sentinelLine?.getBoundingClientRect().top ?? -1;
        const lineNumEls = Array.from(
          document.querySelectorAll(".monaco-editor .margin-view-overlays .line-numbers")
        );
        const matchingNum = lineNumEls.find(
          (el) => Math.abs(el.getBoundingClientRect().top - sentinelTop) <= 4
        );
        const slider = document.querySelector(
          ".monaco-editor .scrollbar.vertical .slider"
        );
        return {
          sentinelTop,
          lineNumber: matchingNum ? parseInt(matchingNum.textContent || "0", 10) : -1,
          sliderTop: slider?.getBoundingClientRect().top ?? -1,
        };
      });
      expect(beforeViewport.sentinelTop).toBeGreaterThanOrEqual(0);
      expect(beforeViewport.lineNumber).toBe(20);

      // Peer inserts 10 lines at the very top (line 1)
      await guestPage.evaluate(() => {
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
        sync.doc.getText(field).insert(0, "// top\n".repeat(10));
      });

      // Wait on Y.Doc (not virtualized DOM) so we don't confuse viewport stability with missing sync
      await expect
        .poll(async () =>
          hostPage.evaluate(() => {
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
          })
        )
        .toContain("// top");

      // Viewport must NOT have jumped: TARGET_SENTINEL stays anchored (<= 2px)
      // while its line number shifts 20 -> 30 and the vertical scroll thumb moves down to compensate
      await expect(hostPage.locator(".monaco-editor")).toContainText("TARGET_SENTINEL");
      await expect
        .poll(async () =>
          hostPage.evaluate(() => {
            const lines = Array.from(
              document.querySelectorAll(".monaco-editor .view-line")
            );
            const sentinelLine = lines.find((el) =>
              el.textContent?.includes("TARGET_SENTINEL")
            );
            return sentinelLine?.getBoundingClientRect().top ?? -1;
          })
        )
        .toBeGreaterThanOrEqual(0);
      const afterViewport = await hostPage.evaluate(() => {
        const lines = Array.from(document.querySelectorAll(".monaco-editor .view-line"));
        const sentinelLine = lines.find((el) =>
          el.textContent?.includes("TARGET_SENTINEL")
        );
        const sentinelTop = sentinelLine?.getBoundingClientRect().top ?? -1;
        const lineNumEls = Array.from(
          document.querySelectorAll(".monaco-editor .margin-view-overlays .line-numbers")
        );
        const matchingNum = lineNumEls.find(
          (el) => Math.abs(el.getBoundingClientRect().top - sentinelTop) <= 4
        );
        const slider = document.querySelector(
          ".monaco-editor .scrollbar.vertical .slider"
        );
        return {
          sentinelTop,
          lineNumber: matchingNum ? parseInt(matchingNum.textContent || "0", 10) : -1,
          sliderTop: slider?.getBoundingClientRect().top ?? -1,
        };
      });
      expect(
        Math.abs(afterViewport.sentinelTop - beforeViewport.sentinelTop)
      ).toBeLessThanOrEqual(2);
      expect(afterViewport.lineNumber).toBe(30);
      expect(afterViewport.sliderTop).toBeGreaterThan(beforeViewport.sliderTop);

      // Type "X" on Host — must land right inside TARGET_SENTINEL (same text position!)
      await hostPage.keyboard.type("X");
      await expect(hostPage.locator(".monaco-editor")).toContainText("XTARGET_SENTINEL", {
        timeout: 5000,
      });

      // LIVE-5: Scroll Host to bottom, peer edits line 1 -> top cue appears; click jumps
      await hostPage.keyboard.press("Control+End");
      const line1VisibleBefore = await hostPage
        .locator(".monaco-editor")
        .getByText("// top")
        .first()
        .isVisible()
        .catch(() => false);
      expect(line1VisibleBefore).toBe(false);

      await guestPage.evaluate(() => {
        const sync = (
          window as unknown as {
            __pairprep_sync?: {
              doc: { getText: (k: string) => { insert: (i: number, s: string) => void } };
            };
          }
        ).__pairprep_sync;
        const field =
          document
            .querySelector('[data-testid="collaborative-editor"]')
            ?.getAttribute("data-active-field") ?? "code";
        sync?.doc.getText(field).insert(0, "// offscreen-ping ");
      });

      const cue = hostPage.getByTestId("offscreen-cue-above");
      await expect(cue).toBeVisible({ timeout: 5000 });
      await expect(cue).toContainText("Rohan Peer");
      await expect(cue).toContainText("L1");

      // Clicking cue jumps to line 1
      await cue.click();
      await expect(hostPage.locator(".monaco-editor")).toContainText("offscreen-ping", {
        timeout: 5000,
      });
    } finally {
      await cleanup();
    }
  });

  test("LIVE-7 reduced-motion static marker + highlights toggle; LIVE-8 bulk paste notice", async ({
    browser,
    baseURL,
  }) => {
    await ensureDbAvailable();
    const { hostPage, guestPage, cleanup } = await setupTwoParticipants(
      browser,
      baseURL,
      "Live Reduced Motion & Bulk"
    );

    try {
      await hostPage.emulateMedia({ reducedMotion: "reduce" });
      await guestPage.locator(".monaco-editor textarea.inputarea").focus();
      await guestPage.keyboard.type("hello");

      // Reduced motion uses static marker class with no fade animation
      const staticMarker = hostPage
        .locator(".monaco-editor .pairprep-remote-edit--static")
        .first();
      await expect(staticMarker).toBeAttached({ timeout: 5000 });
      await expect(staticMarker).toHaveCSS("animation-name", "none");
      await expect(staticMarker).toHaveCSS("opacity", "1");
      await expect(hostPage.getByTestId("live-edit-announcer")).toContainText(
        "Rohan Peer edited line 1",
        { timeout: 5000 }
      );

      // Clear before bulk paste test
      await expect(
        hostPage.locator(".monaco-editor .pairprep-remote-edit--static")
      ).toHaveCount(0, { timeout: 3000 });

      // LIVE-8: Paste 40 lines -> single bulk notice, zero range flash decorations
      await guestPage.evaluate(() => {
        const sync = (
          window as unknown as {
            __pairprep_sync?: {
              doc: { getText: (k: string) => { insert: (i: number, s: string) => void } };
            };
          }
        ).__pairprep_sync;
        const field =
          document
            .querySelector('[data-testid="collaborative-editor"]')
            ?.getAttribute("data-active-field") ?? "code";
        sync?.doc.getText(field).insert(0, "print('bulk')\n".repeat(40));
      });

      const notice = hostPage.getByTestId("bulk-edit-notice");
      await expect(notice).toBeVisible({ timeout: 5000 });
      await expect(notice).toContainText("Rohan Peer pasted 40 lines");
      await expect(
        hostPage.locator(".monaco-editor .pairprep-remote-edit--static")
      ).toHaveCount(0);
      const jumpBtn = hostPage.getByTestId("bulk-edit-jump-button");
      await expect(jumpBtn).toBeVisible();

      // Scroll Host away to the bottom (wait for Monaco to actually scroll), then click Jump
      const sliderAtTop = await hostPage.evaluate(() => {
        const slider = document.querySelector(
          ".monaco-editor .scrollbar.vertical .slider"
        );
        return slider?.getBoundingClientRect().top ?? -1;
      });
      await hostPage.locator(".monaco-editor textarea.inputarea").focus();
      await hostPage.keyboard.press("Control+End");
      await expect
        .poll(async () =>
          hostPage.evaluate(() => {
            const slider = document.querySelector(
              ".monaco-editor .scrollbar.vertical .slider"
            );
            return slider?.getBoundingClientRect().top ?? -1;
          })
        )
        .toBeGreaterThan(sliderAtTop);
      const sliderAfterEnd = await hostPage.evaluate(() => {
        const slider = document.querySelector(
          ".monaco-editor .scrollbar.vertical .slider"
        );
        return slider?.getBoundingClientRect().top ?? -1;
      });
      await jumpBtn.click();
      await expect
        .poll(async () =>
          hostPage.evaluate(() => {
            const slider = document.querySelector(
              ".monaco-editor .scrollbar.vertical .slider"
            );
            return slider?.getBoundingClientRect().top ?? -1;
          })
        )
        .toBeLessThan(sliderAfterEnd);
      await expect(hostPage.locator(".monaco-editor")).toContainText("print('bulk')", {
        timeout: 5000,
      });

      // LIVE-7: Toggle highlights off -> subsequent peer edits do not flash
      const toggle = hostPage.getByTestId("toggle-live-highlights");
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "false");

      await guestPage.keyboard.type("quiet");
      // Check Y.Doc because Guest's caret is below Host's virtualized viewport after 40-line paste
      await expect
        .poll(async () =>
          hostPage.evaluate(() => {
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
          })
        )
        .toContain("quiet");
      await expect(
        hostPage.locator(".monaco-editor .pairprep-remote-edit--static")
      ).toHaveCount(0);
      await expect(hostPage.locator(".monaco-editor .pairprep-remote-edit")).toHaveCount(
        0
      );
    } finally {
      await cleanup();
    }
  });
});
