import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
  E2E_CONFIG,
} from "./support/sessionHarness.js";

/**
 * Task 17 — Full Phase 1 Gate End-to-End Test Suite.
 *
 * Modes:
 * 1. Local / CI (default): connects to local pairprep_e2e MongoDB, seeds Owner session,
 *    and runs a deterministic local stub runner on 127.0.0.1:4199 matching Playwright's
 *    RUNNER_URL config (covering Python stdin echo and C++ Compile Error with line numbers).
 * 2. Deployed / Staging (PAIRPREP_BASE_URL + PAIRPREP_STORAGE_STATE): runs against the
 *    real deployed URL with real Docker sandbox execution and deletes the throwaway room
 *    in finally. Zero test-only production routes are used.
 */

const REMOTE_BASE_URL =
  process.env["PAIRPREP_BASE_URL"] || process.env["PLAYWRIGHT_BASE_URL"] || "";
const REMOTE_STORAGE_STATE =
  process.env["PAIRPREP_STORAGE_STATE"] || process.env["STORAGE_STATE"] || "";
const IS_REMOTE_TARGET = Boolean(REMOTE_BASE_URL);

const STUB_RUNNER_PORT = 4199;
const STUB_RUNNER_SECRET =
  process.env["RUNNER_SECRET"] || "e2e_stub_runner_secret_at_least_32_chars_long";
const RUN_SHORTCUT = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";

function startGateStubRunner(): Promise<{ close: () => Promise<void> }> {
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
          language: string;
          source: string;
          stdin?: string;
        };

        if (parsed.language === "cpp" && parsed.source.includes("unknown_symbol")) {
          const stderr =
            "/work/main.cpp: In function 'int main()':\n/work/main.cpp:1:21: error: 'unknown_symbol' was not declared in this scope\n";
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              runId: parsed.runId,
              verdict: "Compile Error",
              exitCode: 1,
              signal: null,
              stdout: "",
              stderr,
              truncated: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              oomKilled: false,
              timedOut: false,
              durationMs: 38,
              compileDurationMs: 38,
              peakOutputBytes: Buffer.byteLength(stderr, "utf8"),
            })
          );
          return;
        }

        const stdout = `${(parsed.stdin ?? "").trim()}\n`;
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
            durationMs: 24,
            peakOutputBytes: Buffer.byteLength(stdout, "utf8"),
          })
        );
      });
      return;
    }

    res.writeHead(404).end();
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_RUNNER_PORT, "127.0.0.1", () => {
      resolve({
        close: async () => {
          server.closeAllConnections?.();
          await new Promise<void>((r) => server.close(() => r()));
        },
      });
    });
  });
}

async function createOwnerContext(
  browser: Browser,
  baseURL: string | undefined,
  displayName: string
): Promise<{
  context: BrowserContext;
  cleanup: () => Promise<void>;
}> {
  if (IS_REMOTE_TARGET) {
    if (!REMOTE_STORAGE_STATE || !fs.existsSync(REMOTE_STORAGE_STATE)) {
      throw new Error(
        `PAIRPREP_STORAGE_STATE is required for remote mode (got '${REMOTE_STORAGE_STATE}')`
      );
    }
    const context = await browser.newContext({
      baseURL: REMOTE_BASE_URL,
      storageState: REMOTE_STORAGE_STATE,
      viewport: { width: 1280, height: 720 },
    });
    return { context, cleanup: async () => {} };
  }

  const seed = await seedE2EUserAndSession({
    displayName,
    email: `gate.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const urlObj = new URL(baseURL || "http://localhost:5174");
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
  return { context, cleanup: seed.cleanup };
}

async function setMonacoText(page: Page, text: string): Promise<void> {
  const inputArea = page.locator(".monaco-editor textarea.inputarea");
  await inputArea.focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Backspace");
  // Dispatch a real paste event so multi-line Python/C++ preserves exact column-0
  // indentation without relying on window.monaco (absent in prod builds) or autoIndent.
  await page.evaluate((value) => {
    const target = document.querySelector(".monaco-editor textarea.inputarea");
    if (!target) {
      throw new Error("Monaco inputarea unavailable for setMonacoText");
    }
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", value);
    target.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: dataTransfer,
        bubbles: true,
        cancelable: true,
      })
    );
  }, text);
}

test.describe("Task 17 — Full Phase 1 Gate End-to-End Suite", () => {
  test.setTimeout(120_000);
  let stubRunner: { close: () => Promise<void> } | null = null;

  test.beforeAll(async () => {
    if (IS_REMOTE_TARGET) {
      return;
    }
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
        `Real-stack E2E test requires active E2E database '${E2E_CONFIG.database}'.`
      );
      return;
    }
    stubRunner = await startGateStubRunner();
  });

  test.afterAll(async () => {
    await stubRunner?.close();
    stubRunner = null;
  });

  test("full Phase 1 journey: create -> join -> edit + indicators -> Ctrl+J/Ctrl+B in Monaco -> chat -> run Python & C++ Compile Error -> offline merge -> demote viewer -> end -> reload", async ({
    browser,
    baseURL,
  }) => {
    const owner = await createOwnerContext(browser, baseURL, "Gate Owner");
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      ...(IS_REMOTE_TARGET ? { baseURL: REMOTE_BASE_URL } : {}),
    });

    const hostPage = await owner.context.newPage();
    const guestPage = await guestContext.newPage();
    let createdSlug = "";

    try {
      // 1. Owner creates a Python room (AUTH-4, ROOM-1, PER-2)
      await hostPage.goto("/dashboard");
      await expect(
        hostPage.getByRole("heading", { name: /Sessions|Practice Rooms/i })
      ).toBeVisible({ timeout: 15_000 });
      await hostPage
        .getByRole("button", { name: /Create Practice Room|New Room/i })
        .click();
      await hostPage.getByLabel(/Room Title/i).fill("Phase 1 Gate E2E");
      await hostPage.getByRole("button", { name: /^Create Room$/i }).click();
      await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15_000 });
      const roomUrl = hostPage.url();
      createdSlug = roomUrl.split("/r/")[1]!.split("?")[0]!;

      await expect(hostPage.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(hostPage.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });

      // 2. Guest joins by link in < 10s (AUTH-3, ROOM-2, ROOM-5)
      const joinStart = Date.now();
      await guestPage.goto(roomUrl);
      await expect(guestPage.getByLabel(/Your Display Name/i)).toBeVisible({
        timeout: 10_000,
      });
      await guestPage.getByLabel(/Your Display Name/i).fill("Gate Guest");
      await guestPage.getByRole("button", { name: /Join as Guest/i }).click();

      await expect(guestPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 10_000,
      });
      expect(Date.now() - joinStart).toBeLessThan(10_000);

      await expect(guestPage.locator(".monaco-editor")).toBeVisible({ timeout: 15_000 });
      await expect(guestPage.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 15_000,
      });
      // Accounts with persisted rightCollapsed: true (e.g. live Atlas user settings) start
      // with MembersPanel hidden; expand it before checking participant-counts.
      if (!(await hostPage.getByTestId("members-panel").isVisible())) {
        await hostPage.getByTestId("members-toggle-button").click();
      }
      await expect(hostPage.getByTestId("participant-counts")).toContainText(
        /2 online · 2 members/i,
        { timeout: 10_000 }
      );

      // 3. Concurrent edits + live indicators (ED-1, ED-2, ED-3, LIVE-1..4)
      const hostInput = hostPage.locator(".monaco-editor textarea.inputarea");
      const guestInput = guestPage.locator(".monaco-editor textarea.inputarea");
      await hostInput.focus();
      await hostPage.keyboard.insertText("def greet():\n    return input().strip()\n");
      await expect(guestPage.locator(".monaco-editor")).toContainText("def greet()", {
        timeout: 8_000,
      });

      // Verify remote highlight + awareness name flag appear on Guest
      await expect(
        guestPage.locator('style[data-pairprep-awareness="true"]')
      ).toBeAttached({ timeout: 5_000 });
      await expect(
        guestPage.locator(".monaco-editor .yRemoteSelectionHead")
      ).toBeAttached({ timeout: 5_000 });

      // Guest types -> Owner sees live typing indicator + edit converges
      await guestInput.focus();
      await guestPage.keyboard.press("Control+End");
      await guestPage.keyboard.type("\nprint(greet())");
      await expect(hostPage.locator(".monaco-editor")).toContainText("print(greet())", {
        timeout: 8_000,
      });
      await expect(hostPage.getByTestId("members-typing-indicator")).toContainText(
        /Gate Guest is typing/i,
        { timeout: 3_000 }
      );

      // 4. Ctrl+J opens Chat & Ctrl+B switches to Participants EVEN while Monaco is focused (Q2)
      await hostInput.focus();
      await hostPage.keyboard.press("Control+j");
      await expect(hostPage.getByTestId("chat-panel")).toBeVisible({ timeout: 5_000 });
      await expect(hostPage.getByTestId("chat-composer-textarea")).toBeFocused({
        timeout: 5_000,
      });

      await hostInput.focus();
      await expect(hostInput).toBeFocused({ timeout: 5_000 });
      await hostPage.keyboard.press("Control+b");
      await expect(hostPage.getByTestId("members-panel")).toBeVisible({ timeout: 5_000 });

      // Switch back to Chat via Ctrl+J from inside Monaco and exchange messages (CH-1..CH-4)
      await hostInput.focus();
      await expect(hostInput).toBeFocused({ timeout: 5_000 });
      await hostPage.keyboard.press("Control+j");
      await expect(hostPage.getByTestId("chat-panel")).toBeVisible({ timeout: 5_000 });
      await guestInput.focus();
      await guestPage.keyboard.press("Control+j");
      await expect(guestPage.getByTestId("chat-panel")).toBeVisible({ timeout: 5_000 });

      const gateChatMsg = `Phase 1 gate message ${Date.now()}`;
      const chatStart = Date.now();
      await hostPage.getByTestId("chat-composer-textarea").fill(gateChatMsg);
      await hostPage.getByTestId("chat-composer-send-button").click();
      await expect(
        guestPage
          .locator('[data-testid^="chat-message-"]')
          .filter({ hasText: gateChatMsg })
      ).toBeVisible({ timeout: 5_000 });
      expect(Date.now() - chatStart).toBeLessThan(2_000);

      // 5. Run Python with custom stdin (EX-1, EX-2, EX-7)
      // Normalize indentation to valid top-level Python regardless of saved tabSize/autoIndent.
      await setMonacoText(
        hostPage,
        "def greet():\n    return input().strip()\n\nprint(greet())\n"
      );
      await hostPage.getByRole("tab", { name: "Input" }).click();
      await hostPage.getByTestId("terminal-stdin-textarea").fill("gate-42");
      await hostInput.focus();
      await hostPage.keyboard.press(RUN_SHORTCUT);

      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("terminal-verdict-badge")).toContainText(
          "Completed",
          { timeout: 15_000 }
        );
        await page.getByRole("tab", { name: "Output" }).click();
        await expect(page.getByTestId("terminal-stdout-pre")).toContainText("gate-42", {
          timeout: 10_000,
        });
        await expect(page.getByTestId("terminal-run-attribution")).toContainText(
          /Ran by /i,
          { timeout: 10_000 }
        );
      }

      // 5b. Switch language to C++ and verify Compile Error + line number in UI (EX-5)
      await hostPage.locator("#language-select").selectOption("cpp");
      await expect(hostPage.getByText("main.cpp")).toBeVisible({ timeout: 5_000 });
      await setMonacoText(hostPage, "int main() { return unknown_symbol; }");
      await expect(guestPage.locator(".monaco-editor")).toContainText("unknown_symbol", {
        timeout: 8_000,
      });
      await hostPage.getByTestId("terminal-run-button").click();
      await expect(hostPage.getByTestId("terminal-verdict-badge")).toContainText(
        "Compile Error",
        { timeout: 25_000 }
      );
      await hostPage.getByRole("tab", { name: "Errors" }).click();
      await expect(hostPage.getByTestId("terminal-stderr-pre")).toContainText(
        /unknown_symbol/,
        { timeout: 10_000 }
      );
      await expect(hostPage.getByTestId("terminal-stderr-pre")).toContainText(/:\d+:/, {
        timeout: 10_000,
      });

      // 6. Network drop & offline recovery (ED-5)
      await guestContext.setOffline(true);
      await expect(guestPage.getByRole("status").first()).toHaveText(/Offline/i, {
        timeout: 8_000,
      });
      await guestInput.focus();
      await guestPage.keyboard.press("Control+End");
      await guestPage.keyboard.insertText("\n// offline-guest-edit");
      await hostInput.focus();
      await hostPage.keyboard.press("Control+End");
      await hostPage.keyboard.insertText("\n// online-owner-edit");

      await guestContext.setOffline(false);
      await expect(guestPage.getByRole("status").first()).toHaveText(/Synced/i, {
        timeout: 30_000,
      });
      for (const page of [hostPage, guestPage]) {
        await expect(page.locator(".monaco-editor")).toContainText("offline-guest-edit", {
          timeout: 10_000,
        });
        await expect(page.locator(".monaco-editor")).toContainText("online-owner-edit", {
          timeout: 10_000,
        });
      }

      // 7. Live demotion to Viewer without reload (ROOM-3, ED-6)
      await hostInput.focus();
      await hostPage.keyboard.press("Control+b");
      await expect(hostPage.getByTestId("members-panel")).toBeVisible({ timeout: 5_000 });
      const roomDetailsRes = await hostPage.request.get(`/api/v1/rooms/${createdSlug}`);
      expect(roomDetailsRes.status()).toBe(200);
      const roomDetails = (await roomDetailsRes.json()) as {
        members: Array<{ id: string; displayName: string }>;
      };
      const guestMember = roomDetails.members.find((m) => m.displayName === "Gate Guest");
      expect(guestMember).toBeDefined();

      const demoteStart = Date.now();
      await hostPage.getByTestId(`role-dropdown-${guestMember!.id}`).click();
      await hostPage.getByTestId(`role-option-viewer-${guestMember!.id}`).click();
      await expect(guestPage.getByText("Read-Only", { exact: true })).toBeVisible({
        timeout: 5_000,
      });
      expect(Date.now() - demoteStart).toBeLessThan(5_000);
      await expect(guestPage.getByTestId("terminal-run-button")).toBeDisabled();

      // Confirm viewer cannot mutate shared document
      await guestInput.focus();
      await guestPage.keyboard.type("ILLEGAL_VIEWER_EDIT");
      await expect(hostPage.locator(".monaco-editor")).not.toContainText(
        "ILLEGAL_VIEWER_EDIT"
      );

      // 8. Owner ends session & both reload to confirm read-only + code + chat restored (ROOM-6, PER-1, CH-2)
      await hostPage.getByTestId("end-session-button").click();
      await expect(hostPage.getByTestId("end-session-modal")).toBeVisible({
        timeout: 5_000,
      });
      await hostPage.getByTestId("confirm-end-button").click();

      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("room-ended-banner")).toBeVisible({
          timeout: 10_000,
        });
      }

      await hostPage.reload();
      await guestPage.reload();
      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("room-ended-banner")).toBeVisible({
          timeout: 15_000,
        });
        await expect(page.locator(".monaco-editor")).toContainText("offline-guest-edit", {
          timeout: 15_000,
        });
        await expect(page.locator(".monaco-editor")).toContainText("online-owner-edit", {
          timeout: 15_000,
        });
        if (!(await page.getByTestId("chat-panel").isVisible())) {
          await page.getByTestId("chat-trigger-button").click();
        }
        await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 5_000 });
        await expect(
          page.locator('[data-testid^="chat-message-"]').filter({ hasText: gateChatMsg })
        ).toBeVisible({ timeout: 10_000 });
      }
    } finally {
      if (IS_REMOTE_TARGET && createdSlug) {
        await hostPage.request
          .delete(`/api/v1/rooms/${createdSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await guestContext.close();
      await owner.context.close();
      await owner.cleanup();
    }
  });

  test("ROOM-4: 6 participants fill room and 7th visitor sees Room is Full UI", async ({
    browser,
    baseURL,
  }) => {
    test.skip(
      IS_REMOTE_TARGET,
      "7-participant cap UI test runs locally/CI to avoid filling live production rooms."
    );

    const owner = await createOwnerContext(browser, baseURL, "Cap Owner");
    const guestContexts: BrowserContext[] = [];
    const hostPage = await owner.context.newPage();

    try {
      await hostPage.goto("/dashboard");
      await hostPage
        .getByRole("button", { name: /Create Practice Room|New Room/i })
        .click();
      await hostPage.getByLabel(/Room Title/i).fill("ROOM-4 Cap Test");
      await hostPage.getByRole("button", { name: /^Create Room$/i }).click();
      await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15_000 });
      const roomUrl = hostPage.url();
      const slug = roomUrl.split("/r/")[1]!.split("?")[0]!;

      // Join 5 guests via isolated HTTP contexts so total room membership reaches 6 (1 owner + 5 guests)
      for (let i = 1; i <= 5; i++) {
        const res = await browser.newContext();
        guestContexts.push(res);
        const joinRes = await res.request.post(
          `${new URL(roomUrl).origin}/api/v1/rooms/${slug}/join`,
          {
            data: { displayName: `Guest ${i}` },
            headers: { "X-Requested-With": "pairprep" },
          }
        );
        expect(joinRes.status(), `Expected guest ${i} join to succeed`).toBe(200);
      }

      // 7th visitor immediately sees "Room is Full" UI AND API rejects join with 409 ROOM_FULL
      const seventhCtx = await browser.newContext({
        viewport: { width: 1280, height: 720 },
      });
      guestContexts.push(seventhCtx);
      const seventhPage = await seventhCtx.newPage();
      await seventhPage.goto(roomUrl);
      await expect(
        seventhPage.getByRole("heading", { name: /Room is Full/i })
      ).toBeVisible({ timeout: 10_000 });
      await expect(
        seventhPage.getByText(/maximum capacity of 6 participants/i)
      ).toBeVisible();
      await expect(
        seventhPage.getByRole("link", { name: /Back to Problems|Back to Dashboard/i })
      ).toBeVisible();

      const directJoinRes = await seventhCtx.request.post(
        `${new URL(roomUrl).origin}/api/v1/rooms/${slug}/join`,
        {
          data: { displayName: "Guest Seven" },
          headers: { "X-Requested-With": "pairprep" },
        }
      );
      expect(directJoinRes.status()).toBe(409);
      const directJoinBody = (await directJoinRes.json()) as {
        error?: { code?: string };
      };
      expect(directJoinBody.error?.code).toBe("ROOM_FULL");
    } finally {
      for (const ctx of guestContexts) {
        await ctx.close();
      }
      await owner.context.close();
      await owner.cleanup();
    }
  });
});
