import { test, expect } from "@playwright/test";
import http from "node:http";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
  E2E_CONFIG,
} from "./support/sessionHarness.js";

const STUB_RUNNER_PORT = 4199;
const STUB_RUNNER_SECRET =
  process.env["RUNNER_SECRET"] || "e2e_stub_runner_secret_at_least_32_chars_long";

test.describe("Sandbox Code Execution E2E (T10)", () => {
  test.setTimeout(60000);

  test.beforeAll(async () => {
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
    }
  });

  test("Ctrl+Enter runs code, broadcasts result with runBy to both contexts, and handles 503 while editing continues", async ({
    browser,
    baseURL,
  }) => {
    const stubServer = http.createServer((req, res) => {
      if (req.url === "/health" && req.method === "GET") {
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
          };
          const stdoutText = "hello from pairprep e2e\n";
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              runId: parsed.runId,
              verdict: "Completed",
              exitCode: 0,
              signal: null,
              stdout: stdoutText,
              stderr: "",
              truncated: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              oomKilled: false,
              timedOut: false,
              durationMs: 42,
              peakOutputBytes: Buffer.byteLength(stdoutText, "utf8"),
            })
          );
        });
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((resolve, reject) => {
      stubServer.once("error", reject);
      stubServer.listen(STUB_RUNNER_PORT, "127.0.0.1", () => resolve());
    });

    const hostSeed = await seedE2EUserAndSession({
      displayName: "Alice Host",
      email: `alice.t10.${Date.now()}@pairprep.com`,
    });

    const hostContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });

    const urlObj = new URL(baseURL || "http://localhost:5174");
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

    try {
      // 1. Host creates a Python room
      const hostPage = await hostContext.newPage();
      await hostPage.goto("/dashboard");
      await expect(
        hostPage.getByRole("heading", { name: /Practice Rooms/i })
      ).toBeVisible({
        timeout: 15000,
      });

      await hostPage
        .getByRole("button", { name: /Create Practice Room|New Room/i })
        .click();
      await hostPage.getByLabel(/Room Title/i).fill("T10 Sandbox Execution Room");
      await hostPage.getByRole("button", { name: /^Create Room$/i }).click();
      await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 10000 });
      const roomUrl = hostPage.url();

      await expect(hostPage.getByTestId("collaborative-editor")).toBeVisible({
        timeout: 10000,
      });
      await expect(hostPage.getByTestId("terminal-console")).toBeVisible({
        timeout: 10000,
      });
      await expect(hostPage.locator(".monaco-editor")).toBeVisible({ timeout: 10000 });
      await expect(hostPage.getByRole("status")).toHaveText(/Synced|Syncing/i, {
        timeout: 10000,
      });

      // 2. Guest joins the same room
      const guestPage = await guestContext.newPage();
      await guestPage.goto(roomUrl);
      await expect(guestPage.getByLabel(/Your Display Name/i)).toBeVisible({
        timeout: 10000,
      });
      await guestPage.getByLabel(/Your Display Name/i).fill("Bob Peer");
      await guestPage.getByRole("button", { name: /Join as Guest/i }).click();

      await expect(guestPage.getByTestId("terminal-console")).toBeVisible({
        timeout: 10000,
      });
      await expect(guestPage.locator(".monaco-editor")).toBeVisible({ timeout: 10000 });
      await expect(guestPage.getByRole("status")).toHaveText(/Synced|Syncing/i, {
        timeout: 10000,
      });
      await expect(hostPage.getByTestId("participant-counts")).toContainText(
        /2\s+members/,
        {
          timeout: 10000,
        }
      );

      // 3. Host types code in Monaco and triggers execution with Ctrl+Enter (or Cmd+Enter on macOS)
      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("print('hello from pairprep e2e')");
      await expect(guestPage.locator(".monaco-editor")).toContainText(
        "hello from pairprep e2e",
        {
          timeout: 8000,
        }
      );

      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.press(
        process.platform === "darwin" ? "Meta+Enter" : "Control+Enter"
      );

      // 4. Both contexts observe Completed verdict, stdout, and runBy attribution ("Ran by Alice Host")
      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("terminal-verdict-badge")).toContainText(
          "Completed",
          {
            timeout: 10000,
          }
        );
        await expect(page.getByTestId("terminal-stdout-pre")).toContainText(
          "hello from pairprep e2e",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-run-attribution")).toContainText(
          "Ran by Alice Host",
          { timeout: 10000 }
        );
      }

      // 5. Simulate 503 Sandbox Unavailable and prove editing continues uninterrupted
      await hostPage.route("**/api/v1/rooms/*/run", async (route) => {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "SANDBOX_UNAVAILABLE",
              message: "Code execution service is currently unavailable",
            },
          }),
        });
      });

      await hostPage.getByTestId("terminal-run-button").click();
      await expect(hostPage.getByTestId("terminal-error-banner")).toContainText(
        "Run is unavailable right now. You can keep editing.",
        { timeout: 10000 }
      );

      // Continue typing after 503 and confirm Guest still receives collaborative Yjs edits
      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("\n# continued editing after 503\n");
      await expect(guestPage.locator(".monaco-editor")).toContainText(
        "continued editing after 503",
        { timeout: 8000 }
      );
    } finally {
      await hostContext.close();
      await guestContext.close();
      await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    }
  });
});
