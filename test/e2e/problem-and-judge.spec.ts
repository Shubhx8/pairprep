import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import mongoose from "mongoose";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

const STUB_RUNNER_PORT = 4199;
const STUB_RUNNER_SECRET =
  process.env["RUNNER_SECRET"] || "e2e_stub_runner_secret_at_least_32_chars_long";
const HIDDEN_CANARY = "HIDDEN_CANARY_42";

function startStubJudgeServer() {
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    if (req.method === "POST" && req.url === "/judge") {
      if (req.headers["x-runner-secret"] !== STUB_RUNNER_SECRET) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }

      let raw = "";
      req.on("data", (chunk) => {
        raw += String(chunk);
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as {
          runId: string;
          source: string;
          tests: Array<{ index: number; input: string; expected: string }>;
        };
        const shouldPass = body.source.includes("PASS_ALL");
        const results = body.tests.map((t) => {
          const isHidden = t.index === 1;
          const ok = shouldPass || !isHidden;
          return {
            index: t.index,
            verdict: ok ? "Accepted" : "Wrong Answer",
            timeMs: 18 + t.index * 5,
            actual: ok ? t.expected : "0\n",
            stderr: "",
          };
        });
        const passedTests = results.filter((r) => r.verdict === "Accepted").length;
        const verdictSummary =
          passedTests === results.length ? "Accepted" : "Wrong Answer";

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            runId: body.runId,
            verdictSummary,
            passedTests,
            totalTests: results.length,
            totalDurationMs: 41,
            hitBatchCeiling: false,
            results,
          })
        );
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise<{ close: () => Promise<void> }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_RUNNER_PORT, "127.0.0.1", () => {
      resolve({
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

async function assertZeroOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(0);
}

async function saveShot(page: Page, fileName: string) {
  const dir = process.env["T21_SCREENSHOT_DIR"];
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: false });
}

test.describe("T21 3-Column Problem Hub, Streak Calendar, PB-4, INT-5 UI & Mobile", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("redirects / to /problems without Monaco, enforces zero hidden-canary leakage on guest candidate, updates streak after AC, passes axe/CSP/360px", async ({
    browser,
    baseURL,
  }) => {
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);
    const stubRunner = await startStubJudgeServer();

    // Ensure pilot-two-sum exists with category/tracks/roadmapOrder regardless of spec order
    const mongoUri =
      process.env["MONGODB_URI"] || "mongodb://127.0.0.1:27017/pairprep_e2e";
    await mongoose.connect(mongoUri);
    try {
      const pilotJson = JSON.parse(
        fs.readFileSync(path.resolve("content/problems/bank/pilot-two-sum.json"), "utf8")
      ) as {
        slug: string;
        title: string;
        difficulty: string;
        topics: string[];
        category?: string;
        tracks?: string[];
        roadmapOrder?: number;
        source: string;
        license: string;
        statementMd: string;
        constraintsMd: string;
        executionMode: string;
        entrypoint: string;
        paramMeta: Array<{ name: string; type: string }>;
        returnType: string;
        compareMode: string;
        samples: Array<{ input: string; expected: string; explanation?: string }>;
        starterCode: { python: string; cpp: string; javascript: string };
        tests: Array<{
          order: number;
          input: string;
          expected: string;
          isHidden: boolean;
          timeLimitMs: number;
        }>;
      };
      await mongoose.connection.db!.collection("problems").updateOne(
        { slug: pilotJson.slug },
        {
          $set: {
            title: pilotJson.title,
            difficulty: pilotJson.difficulty,
            topics: pilotJson.topics,
            ...(pilotJson.category ? { category: pilotJson.category } : {}),
            ...(pilotJson.tracks ? { tracks: pilotJson.tracks } : {}),
            ...(pilotJson.roadmapOrder !== undefined
              ? { roadmapOrder: pilotJson.roadmapOrder }
              : {}),
            source: pilotJson.source,
            license: pilotJson.license,
            statementMd: pilotJson.statementMd,
            constraintsMd: pilotJson.constraintsMd,
            executionMode: pilotJson.executionMode,
            entrypoint: pilotJson.entrypoint,
            paramMeta: pilotJson.paramMeta,
            returnType: pilotJson.returnType,
            compareMode: pilotJson.compareMode,
            samples: pilotJson.samples,
            starterCode: pilotJson.starterCode,
            ownerId: null,
            visibility: "bank",
            testCount: pilotJson.tests.length,
            hiddenTestCount: pilotJson.tests.filter((t) => t.isHidden).length,
          },
        },
        { upsert: true }
      );
    } finally {
      await mongoose.disconnect();
    }

    const seed = await seedE2EUserAndSession({
      displayName: "Interviewer T21",
      email: `int.t21.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const hostCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await hostCtx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: seed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const candCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const hostPage = await hostCtx.newPage();
    const candPage = await candCtx.newPage();

    const monacoChunksOnProblems: string[] = [];
    const cspViolations: string[] = [];
    const candidateLeaks: string[] = [];

    hostPage.on("request", (req) => {
      const u = req.url();
      if (hostPage.url().includes("/problems") && /monaco|editor\.worker/i.test(u)) {
        monacoChunksOnProblems.push(u);
      }
    });
    hostPage.on("console", (msg) => {
      if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
    });
    candPage.on("console", (msg) => {
      if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
    });

    // INT-5 forensic interceptor on ALL candidate HTTP responses + WebSocket frames
    candPage.on("response", async (res) => {
      const u = res.url();
      if (!u.includes("/api/")) return;
      try {
        const text = await res.text();
        if (text.includes(HIDDEN_CANARY)) {
          candidateLeaks.push(`HTTP ${res.status()} ${u}`);
        }
      } catch {
        // Ignore streaming/empty responses
      }
    });
    candPage.on("websocket", (ws) => {
      ws.on("framereceived", (frame) => {
        const payload =
          typeof frame.payload === "string"
            ? frame.payload
            : frame.payload.toString("utf8");
        if (payload.includes(HIDDEN_CANARY)) {
          candidateLeaks.push(`WS ${ws.url()}`);
        }
      });
    });

    let createdRoomSlug = "";
    let createdProblemId = "";

    try {
      // 1. Authenticated / redirects to /problems with zero Monaco chunks
      await hostPage.goto(`${appBase}/`);
      await hostPage.waitForURL(/\/problems/, { timeout: 15_000 });
      await expect(
        hostPage.getByRole("heading", { name: /Problems|PairPrep 150|Blind 75/ })
      ).toBeVisible();
      await expect(hostPage.getByTestId("track-progress-card")).toBeVisible();
      await expect(hostPage.getByTestId("progress-donut-solved")).toBeVisible();
      await expect(hostPage.getByTestId("streak-calendar-card")).toBeVisible();
      expect(monacoChunksOnProblems).toEqual([]);

      // Toggle a category accordion collapse/expand cleanly
      const arraysToggle = hostPage.getByTestId("category-toggle-arrays-hashing");
      await expect(arraysToggle).toBeVisible();
      await expect(arraysToggle).toHaveAttribute("aria-expanded", "true");
      await arraysToggle.click();
      await expect(arraysToggle).toHaveAttribute("aria-expanded", "false");
      await arraysToggle.click();
      await expect(arraysToggle).toHaveAttribute("aria-expanded", "true");

      // Bookmark persistence across reload
      const saveBtn = hostPage.getByTestId("save-problem-pilot-two-sum");
      await expect(saveBtn).toBeVisible();
      await saveBtn.click();
      await expect(saveBtn).toHaveAttribute("aria-pressed", "true");
      await expect(hostPage.getByTestId("problems-saved-counter")).toHaveText("1");
      await hostPage.reload();
      await expect(hostPage.getByTestId("save-problem-pilot-two-sum")).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await hostPage.getByTestId("track-pill-saved").click();
      await expect(hostPage.getByTestId("problem-row-pilot-two-sum")).toBeVisible();
      await hostPage.getByTestId("track-pill-all").click();
      await hostPage.getByTestId("save-problem-pilot-two-sum").click();
      await expect(hostPage.getByTestId("save-problem-pilot-two-sum")).toHaveAttribute(
        "aria-pressed",
        "false"
      );

      // Capture /problems desktop screenshot + axe check
      await saveShot(hostPage, "t21-problems-1440.png");
      const problemsAxe = await new AxeBuilder({ page: hostPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(problemsAxe.violations, "Axe violations on /problems").toEqual([]);

      // 2. Open Custom Problem form (PB-4) and capture screenshot
      await hostPage.getByTestId("custom-problem-button").click();
      await expect(hostPage.getByTestId("custom-problem-modal")).toBeVisible();
      await hostPage.locator("#custom-problem-title").fill("T21 Canary Secret Check");
      await hostPage
        .getByTestId("custom-problem-statement")
        .fill("Return the exact **sum** of input tokens.\n\nUse `O(n)` time.");
      await hostPage.getByTestId("custom-test-input-0").fill("2 3");
      await hostPage.getByTestId("custom-test-expected-0").fill("5\n");
      await hostPage.getByTestId("custom-test-input-1").fill(HIDDEN_CANARY);
      await hostPage.getByTestId("custom-test-expected-1").fill("99\n");
      await saveShot(hostPage, "t21-custom-problem-1440.png");

      const createProbPromise = hostPage.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/problems") && res.request().method() === "POST"
      );
      await hostPage.getByTestId("custom-problem-submit").click();
      const createProbRes = await createProbPromise;
      expect(createProbRes.status()).toBe(201);
      const createdProbBody = (await createProbRes.json()) as {
        id: string;
        slug: string;
      };
      createdProblemId = createdProbBody.id;
      await expect(hostPage.getByText("T21 Canary Secret Check")).toBeVisible();

      // 3. Visit /dashboard (Sessions ledger) inside 3-column shell
      await hostPage.getByTestId("nav-sessions").click();
      await hostPage.waitForURL(/\/dashboard/);
      await expect(hostPage.getByRole("heading", { name: "Sessions" })).toBeVisible();
      await expect(
        hostPage.getByText(/No rooms created yet|Lobby|Live|Archived/).first()
      ).toBeVisible({ timeout: 10_000 });
      await saveShot(hostPage, "t21-dashboard-1440.png");

      const dashAxe = await new AxeBuilder({ page: hostPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(dashAxe.violations, "Axe violations on /dashboard").toEqual([]);

      // Return to /problems & launch Interview room with custom PB-4 problem
      await hostPage.getByTestId("nav-problems").click();
      await hostPage.waitForURL(/\/problems/);
      await hostPage.getByTestId("track-pill-custom").click();
      await hostPage.getByTestId(`launch-interview-${createdProbBody.slug}`).click();
      await expect(hostPage.getByTestId("create-room-submit")).toBeVisible();
      await hostPage.getByTestId("create-room-submit").click();
      await hostPage.waitForURL(/\/r\/[A-Za-z0-9_-]+/, { timeout: 15_000 });
      createdRoomSlug = hostPage.url().split("/r/")[1]!.split("?")[0]!;

      await expect(hostPage.getByTestId("problem-panel-title")).toHaveText(
        "T21 Canary Secret Check",
        { timeout: 10_000 }
      );
      await expect(hostPage.getByTestId("problem-hidden-note")).toContainText(
        "1 hidden test case"
      );

      // Verify /dashboard hydrates attached problem title via GET /rooms problemMeta
      await hostPage.goto(`${appBase}/dashboard`);
      await expect(hostPage.getByText("T21 Canary Secret Check")).toBeVisible({
        timeout: 10_000,
      });
      await hostPage.goto(`${appBase}/r/${createdRoomSlug}`);
      await expect(hostPage.getByTestId("problem-panel-title")).toHaveText(
        "T21 Canary Secret Check",
        { timeout: 10_000 }
      );

      // 4. Guest candidate joins, views private PB-4 problem via GET /rooms/:slug/problem
      await candPage.goto(`${appBase}/r/${createdRoomSlug}`);
      await candPage.locator("#guest-name").fill("Candidate T21");
      await candPage.getByRole("button", { name: /join/i }).click();
      await expect(candPage.getByTestId("problem-panel-title")).toHaveText(
        "T21 Canary Secret Check",
        { timeout: 10_000 }
      );

      // Ready + Start interview
      await candPage.getByTestId("candidate-ready-toggle").click();
      await expect(hostPage.getByTestId("start-interview-button")).toBeEnabled({
        timeout: 10_000,
      });
      await hostPage.getByTestId("start-interview-button").click();
      await expect(candPage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });

      // 5. Submit failing code (stub fails hidden test #1)
      await candPage.evaluate(() => {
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
        const t = sync?.doc?.getText(field);
        if (t) {
          if (t.length > 0) t.delete(0, t.length);
          t.insert(0, "print('wrong')\n");
        }
      });
      await candPage.waitForTimeout(300);
      await candPage.getByTestId("submit-code-button").click();
      await expect(candPage.getByTestId("judge-passed-count")).toHaveText(
        "1 / 2 passed",
        {
          timeout: 15_000,
        }
      );
      await expect(candPage.getByTestId("judge-test-row-1")).toContainText(
        "Hidden test #2"
      );
      expect(
        await candPage.getByTestId("judge-test-row-1").locator("button").count()
      ).toBe(0);
      await saveShot(candPage, "t21-room-candidate-1440.png");

      // Interviewer sees "Hidden from candidate" badge & can expand HIDDEN_CANARY_42
      await expect(hostPage.getByTestId("judge-passed-count")).toHaveText(
        "1 / 2 passed",
        {
          timeout: 15_000,
        }
      );
      await expect(hostPage.getByTestId("hidden-from-candidate-badge-1")).toBeVisible();
      await hostPage.getByTestId("judge-test-row-1").locator("button").click();
      await expect(hostPage.getByTestId("judge-results-view")).toContainText(
        HIDDEN_CANARY
      );
      await saveShot(hostPage, "t21-room-interviewer-1440.png");

      // Forensic check: ZERO hidden canary leaks across ALL candidate HTTP + WS traffic
      expect(candidateLeaks, "Hidden canary leaked to candidate").toEqual([]);

      // 6. Host submits passing code -> streak increments on /problems
      await hostPage.evaluate(() => {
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
        const t = sync?.doc?.getText(field);
        if (t) {
          if (t.length > 0) t.delete(0, t.length);
          t.insert(0, "# PASS_ALL\nprint('ok')\n");
        }
      });
      await hostPage.waitForTimeout(300);
      await hostPage.getByTestId("submit-code-button").click();
      await expect(hostPage.getByTestId("judge-passed-count")).toHaveText(
        "2 / 2 passed",
        {
          timeout: 15_000,
        }
      );

      // Tablet (1024x768) & Mobile (360x800) screenshots + overflow checks
      await hostPage.setViewportSize({ width: 1024, height: 768 });
      await hostPage.goto(`${appBase}/problems`);
      await expect(hostPage.getByTestId("header-streak-pill")).toContainText(/[1-9]/, {
        timeout: 10_000,
      });
      await assertZeroOverflow(hostPage, "/problems 1024x768");
      await saveShot(hostPage, "t21-problems-1024.png");

      await hostPage.setViewportSize({ width: 360, height: 800 });
      await assertZeroOverflow(hostPage, "/problems 360x800");
      await saveShot(hostPage, "t21-problems-360.png");

      await hostPage.getByTestId("mobile-nav-trigger").click();
      await expect(hostPage.getByTestId("mobile-nav-drawer")).toBeVisible();
      await saveShot(hostPage, "t21-problems-360-drawer.png");
      await hostPage.keyboard.press("Escape");

      await hostPage.goto(`${appBase}/dashboard`);
      await expect(hostPage.getByRole("heading", { name: "Sessions" })).toBeVisible();
      await expect(
        hostPage.getByText(/No rooms created yet|Lobby|Live|Archived/).first()
      ).toBeVisible({ timeout: 10_000 });
      await assertZeroOverflow(hostPage, "/dashboard 360x800");
      await saveShot(hostPage, "t21-dashboard-360.png");

      await candPage.setViewportSize({ width: 360, height: 800 });
      await candPage.getByTestId("mobile-tab-problem").click();
      await expect(candPage.getByTestId("problem-panel-title")).toBeVisible();
      await assertZeroOverflow(candPage, "room problem tab 360x800");
      await saveShot(candPage, "t21-room-problem-360.png");

      await candPage.getByTestId("mobile-tab-console").click();
      await candPage.getByTestId("judge-results-tab").click();
      await assertZeroOverflow(candPage, "room results tab 360x800");
      await saveShot(candPage, "t21-room-results-360.png");

      expect(cspViolations, "CSP violations detected").toEqual([]);
    } finally {
      if (createdRoomSlug) {
        await hostCtx.request
          .delete(`${appBase}/api/v1/rooms/${createdRoomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      if (createdProblemId) {
        await hostCtx.request
          .delete(`${appBase}/api/v1/problems/${createdProblemId}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await hostCtx.close();
      await candCtx.close();
      await stubRunner.close();
    }
  });
});
