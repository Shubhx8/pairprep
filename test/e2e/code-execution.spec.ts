import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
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
const RUN_SHORTCUT = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface StubRunnerController {
  readonly server: http.Server;
  execOrder: string[];
  waitForRun1Started: () => Promise<void>;
  releaseHold: () => void;
  reset: () => void;
  close: () => Promise<void>;
}

async function startStubRunner(): Promise<StubRunnerController> {
  let heldOnce = false;
  let run1Started = createDeferred<void>();
  let holdGate = createDeferred<void>();
  const execOrder: string[] = [];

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
        void (async () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            runId: string;
            language: string;
            source: string;
          };
          execOrder.push(parsed.runId);

          let stdoutText = "hello from pairprep e2e\n";
          if (!heldOnce && parsed.source.includes("HOLD_RUN_1")) {
            heldOnce = true;
            const gate = holdGate;
            run1Started.resolve();
            await gate.promise;
            stdoutText = "run 1 done\n";
          } else if (parsed.source.includes("HOLD_RUN_1")) {
            stdoutText = "run 2 done\n";
          }

          if (res.writableEnded || res.destroyed) return;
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
        })();
      });
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_RUNNER_PORT, "127.0.0.1", () => resolve());
  });

  const reset = (): void => {
    holdGate.resolve();
    heldOnce = false;
    execOrder.length = 0;
    run1Started = createDeferred<void>();
    holdGate = createDeferred<void>();
  };

  return {
    server,
    execOrder,
    waitForRun1Started: () => run1Started.promise,
    releaseHold: () => holdGate.resolve(),
    reset,
    close: async () => {
      holdGate.resolve();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function setupRoomWithHostAndGuest(
  browser: Browser,
  baseURL: string | undefined,
  label: string
): Promise<{
  hostContext: BrowserContext;
  guestContext: BrowserContext;
  hostPage: Page;
  guestPage: Page;
  roomUrl: string;
  slug: string;
}> {
  const hostSeed = await seedE2EUserAndSession({
    displayName: "Alice Host",
    email: `alice.${label}.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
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

  const hostPage = await hostContext.newPage();
  await hostPage.goto("/dashboard");
  await expect(
    hostPage.getByRole("heading", { name: /Sessions|Practice Rooms/i })
  ).toBeVisible({
    timeout: 15000,
  });

  await hostPage.getByRole("button", { name: /Create Practice Room|New Room/i }).click();
  await hostPage.getByLabel(/Room Title/i).fill(`T12 Sandbox Room (${label})`);
  await hostPage.getByRole("button", { name: /^Create Room$/i }).click();
  await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 10000 });
  const roomUrl = hostPage.url();
  const slug = roomUrl.split("/r/")[1]!;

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
  await expect(hostPage.getByTestId("participant-counts")).toContainText(/2\s+members/, {
    timeout: 10000,
  });

  return { hostContext, guestContext, hostPage, guestPage, roomUrl, slug };
}

test.describe("Sandbox Code Execution E2E (T10 + T12)", () => {
  test.setTimeout(60000);
  let stub: StubRunnerController | undefined;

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
      return;
    }

    stub = await startStubRunner();
  });

  test.afterAll(async () => {
    await stub?.close();
    stub = undefined;
  });

  test.beforeEach(() => {
    stub?.reset();
  });

  test.afterEach(() => {
    stub?.reset();
  });

  test("Ctrl+Enter runs code, broadcasts result with runBy to both contexts, announces aria-live, and handles 503 while editing continues", async ({
    browser,
    baseURL,
  }) => {
    const { hostContext, guestContext, hostPage, guestPage } =
      await setupRoomWithHostAndGuest(browser, baseURL, "basic");

    try {
      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("print('hello from pairprep e2e')");
      await expect(guestPage.locator(".monaco-editor")).toContainText(
        "hello from pairprep e2e",
        { timeout: 8000 }
      );

      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.press(RUN_SHORTCUT);

      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("terminal-verdict-badge")).toContainText(
          "Completed",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-stdout-pre")).toContainText(
          "hello from pairprep e2e",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-run-attribution")).toContainText(
          "Ran by Alice Host",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-live-region")).toContainText(
          "Run finished: Completed by Alice Host",
          { timeout: 10000 }
        );
      }

      // Simulate 503 Sandbox Unavailable and prove editing continues uninterrupted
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

      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("\n# continued editing after 503\n");
      await expect(guestPage.locator(".monaco-editor")).toContainText(
        "continued editing after 503",
        { timeout: 8000 }
      );
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test("2 concurrent users see queue position (#1) and complete in FIFO order (T11 line 921)", async ({
    browser,
    baseURL,
  }) => {
    expect(stub).toBeDefined();
    const { hostContext, guestContext, hostPage, guestPage } =
      await setupRoomWithHostAndGuest(browser, baseURL, "fifo");

    try {
      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("print('HOLD_RUN_1')");
      await expect(guestPage.locator(".monaco-editor")).toContainText("HOLD_RUN_1", {
        timeout: 8000,
      });

      // Capture Run #1's HTTP 202 response to record its authoritative runId
      const hostRunRespPromise = hostPage.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/rooms/") &&
          res.url().endsWith("/run") &&
          res.request().method() === "POST"
      );

      await hostPage.getByTestId("terminal-run-button").click();
      const hostRunResp = await hostRunRespPromise;
      expect(hostRunResp.status()).toBe(202);
      const run1Body = (await hostRunResp.json()) as {
        runId: string;
        queuePosition: number;
      };
      expect(run1Body.queuePosition).toBe(1);

      // Deterministic barrier: wait until stub runner is actively executing Run #1
      await stub!.waitForRun1Started();
      await expect(hostPage.getByTestId("terminal-status-pill")).toContainText(
        "Running",
        { timeout: 10000 }
      );

      // While Run #1 is held, Guest triggers Run #2 via Ctrl+Enter inside Monaco
      // (the shared Run button is disabled while someone's run is active in the room).
      const guestRunRespPromise = guestPage.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/rooms/") &&
          res.url().endsWith("/run") &&
          res.request().method() === "POST"
      );
      await guestPage.locator(".monaco-editor .view-lines").click();
      await guestPage.keyboard.press(RUN_SHORTCUT);

      const guestRunResp = await guestRunRespPromise;
      expect(guestRunResp.status()).toBe(202);
      const run2Body = (await guestRunResp.json()) as {
        runId: string;
        queuePosition: number;
      };
      expect(run2Body.queuePosition).toBe(1);

      // Both contexts visibly display Queued (#1) while Run #1 is held
      await expect(guestPage.getByTestId("terminal-status-pill")).toContainText(
        "Queued (#1)",
        { timeout: 10000 }
      );
      await expect(hostPage.getByTestId("terminal-status-pill")).toContainText(
        "Queued (#1)",
        { timeout: 10000 }
      );

      // Release Run #1 and verify FIFO completion order [run1, run2]
      stub!.releaseHold();

      for (const page of [hostPage, guestPage]) {
        await expect(page.getByTestId("terminal-verdict-badge")).toContainText(
          "Completed",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-stdout-pre")).toContainText(
          "run 2 done",
          { timeout: 10000 }
        );
        await expect(page.getByTestId("terminal-run-attribution")).toContainText(
          "Ran by Bob Peer",
          { timeout: 10000 }
        );
      }

      expect(stub!.execOrder).toEqual([run1Body.runId, run2Body.runId]);
    } finally {
      stub?.releaseHold();
      await hostContext.close();
      await guestContext.close();
    }
  });

  test("demoted Viewer sees Run disabled, cannot trigger via Ctrl+Enter, and console supports keyboard Tab + aria-live (T11 line 931)", async ({
    browser,
    baseURL,
  }) => {
    const { hostContext, guestContext, hostPage, guestPage, slug } =
      await setupRoomWithHostAndGuest(browser, baseURL, "viewer-a11y");

    try {
      await hostPage.locator(".monaco-editor .view-lines").click();
      await hostPage.keyboard.type("print('viewer check')");
      await expect(guestPage.locator(".monaco-editor")).toContainText("viewer check", {
        timeout: 8000,
      });

      // Demote Guest to Viewer via REST API
      const roomDetailsRes = await hostPage.request.get(`/api/v1/rooms/${slug}`);
      expect(roomDetailsRes.status()).toBe(200);
      const roomDetails = (await roomDetailsRes.json()) as {
        members: Array<{ id: string; displayName: string }>;
      };
      const guestMember = roomDetails.members.find((m) => m.displayName === "Bob Peer");
      expect(guestMember).toBeDefined();

      const patchRes = await hostPage.request.patch(
        `/api/v1/rooms/${slug}/members/${guestMember!.id}`,
        {
          data: { role: "viewer" },
          headers: { "X-Requested-With": "pairprep" },
        }
      );
      expect(patchRes.status()).toBe(200);

      // Reload Guest so viewer read-only state hydrates cleanly
      await guestPage.reload();
      await expect(guestPage.getByText("Read-Only", { exact: true })).toBeVisible({
        timeout: 8000,
      });
      await expect(guestPage.locator(".monaco-editor")).toContainText("viewer check", {
        timeout: 8000,
      });

      const guestRunButton = guestPage.getByTestId("terminal-run-button");
      await expect(guestRunButton).toBeDisabled();
      await expect(guestRunButton).toHaveAttribute(
        "title",
        "View-only role: viewers cannot run code."
      );

      // Track any POST /run requests initiated from the Viewer context
      const viewerRunRequests: string[] = [];
      guestPage.on("request", (req) => {
        if (
          req.url().includes("/api/v1/rooms/") &&
          req.url().endsWith("/run") &&
          req.method() === "POST"
        ) {
          viewerRunRequests.push(req.url());
        }
      });

      // Refinement #5: explicitly focus .monaco-editor before pressing Ctrl/Cmd+Enter
      await guestPage.locator(".monaco-editor").click();
      await guestPage.locator(".monaco-editor textarea.inputarea").focus();
      await guestPage.keyboard.press(RUN_SHORTCUT);

      // Keyboard-only Tab navigation across console tabs and controls on Host (enabled Run + Copy)
      const hostOutputTab = hostPage.getByRole("tab", { name: "Output" });
      await hostOutputTab.focus();
      await expect(hostOutputTab).toBeFocused();
      await hostPage.keyboard.press("Tab");
      await expect(hostPage.getByRole("tab", { name: "Errors" })).toBeFocused();
      await hostPage.keyboard.press("Tab");
      await expect(hostPage.getByRole("tab", { name: "Input" })).toBeFocused();
      await hostPage.keyboard.press("Tab");
      await expect(hostPage.getByTestId("terminal-run-button")).toBeFocused();
      await hostPage.keyboard.press("Tab");
      await expect(hostPage.getByTestId("terminal-copy-button")).toBeFocused();

      // Host runs code via keyboard Enter while focused; Guest receives aria-live announcement
      await hostPage.getByTestId("terminal-run-button").click();
      await expect(guestPage.getByTestId("terminal-verdict-badge")).toContainText(
        "Completed",
        { timeout: 10000 }
      );
      await expect(guestPage.getByTestId("terminal-live-region")).toContainText(
        "Run finished: Completed by Alice Host",
        { timeout: 10000 }
      );
      await expect(guestPage.getByTestId("terminal-live-region")).toHaveAttribute(
        "aria-live",
        "polite"
      );

      // Assert Viewer emitted zero POST /run requests across Ctrl+Enter and Tab checks
      expect(viewerRunRequests).toHaveLength(0);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
