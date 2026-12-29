import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test, expect } from "@playwright/test";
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

function startStubBatchJudgeServer() {
  const receivedRequests: Array<{
    batchMode?: string;
    wrappedSource?: string;
    testsCount: number;
  }> = [];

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
          batchMode?: string;
          wrappedSource?: string;
          tests: Array<{ index: number; input: string; expected: string | null }>;
        };
        receivedRequests.push({
          batchMode: body.batchMode,
          wrappedSource: body.wrappedSource,
          testsCount: body.tests.length,
        });

        const results = body.tests.map((t) => ({
          index: t.index,
          verdict: "Accepted" as const,
          timeMs: 1.5,
          actual: t.expected ?? "[0,1]",
          stderr: "",
          userStdout: t.index === 0 ? "trace_target 9\n" : "",
          stdoutTruncated: false,
          ...(t.expected === null ? { executedOnly: true } : {}),
        }));

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            runId: body.runId,
            verdictSummary: "Accepted",
            passedTests: results.length,
            totalTests: results.length,
            totalDurationMs: 28,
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

  return new Promise<{
    receivedRequests: typeof receivedRequests;
    close: () => Promise<void>;
  }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_RUNNER_PORT, "127.0.0.1", () => {
      resolve({
        receivedRequests,
        close: () => new Promise<void>((resClose) => server.close(() => resClose())),
      });
    });
  });
}

test.describe("T22a LeetCode Function-Mode Run Samples & Batch Submit", () => {
  test.beforeEach(async () => {
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("clean stub, Load in Testcase, isolated Stdout, custom case Executed, 55/55 single-container Submit, axe/CSP/360px", async ({
    browser,
    baseURL,
  }) => {
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const mongoUri =
      process.env["MONGODB_URI"] || "mongodb://127.0.0.1:27017/pairprep_e2e";
    await mongoose.connect(mongoUri);
    const problemJson = JSON.parse(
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

    const db = mongoose.connection.db!;
    const problemsCol = db.collection("problems");
    const testsCol = db.collection("problem_tests");

    const lastHiddenTest = problemJson.tests.filter((t) => t.isHidden).at(-1)!;
    const hiddenInputCanary = lastHiddenTest.input;
    expect(hiddenInputCanary.length).toBeGreaterThan(10);
    await problemsCol.updateOne(
      { slug: problemJson.slug },
      {
        $set: {
          title: problemJson.title,
          difficulty: problemJson.difficulty,
          topics: problemJson.topics,
          ...(problemJson.category ? { category: problemJson.category } : {}),
          ...(problemJson.tracks ? { tracks: problemJson.tracks } : {}),
          ...(problemJson.roadmapOrder !== undefined
            ? { roadmapOrder: problemJson.roadmapOrder }
            : {}),
          source: problemJson.source,
          license: problemJson.license,
          statementMd: problemJson.statementMd,
          constraintsMd: problemJson.constraintsMd,
          executionMode: problemJson.executionMode,
          entrypoint: problemJson.entrypoint,
          paramMeta: problemJson.paramMeta,
          returnType: problemJson.returnType,
          compareMode: problemJson.compareMode,
          samples: problemJson.samples,
          starterCode: problemJson.starterCode,
          ownerId: null,
          visibility: "bank",
          testCount: problemJson.tests.length,
          hiddenTestCount: problemJson.tests.filter((t) => t.isHidden).length,
        },
      },
      { upsert: true }
    );
    const saved = await problemsCol.findOne({ slug: problemJson.slug });
    const problemId = String(saved!._id);

    await testsCol.deleteMany({ problemId });
    await testsCol.insertMany(
      problemJson.tests.map((t) => ({
        problemId,
        order: t.order,
        input: t.input,
        expected: t.expected,
        isHidden: t.isHidden,
        timeLimitMs: t.timeLimitMs,
      }))
    );

    const ownerSeed = await seedE2EUserAndSession({
      displayName: "Alice Leet",
      email: `alice.t22a.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 } });
    await ctx.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: ownerSeed.cookie.value,
        domain: urlObj.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await ctx.newPage();
    const cspViolations: string[] = [];
    const seenPayloads: string[] = [];

    page.on("console", (msg) => {
      if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
    });
    page.on("response", async (res) => {
      if (res.url().includes("/api/v1/")) {
        const text = await res.text().catch(() => "");
        seenPayloads.push(text);
      }
    });

    let roomSlug = "";
    const stubRunner = await startStubBatchJudgeServer();
    try {
      const createRes = await ctx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: {
          title: "T22a Two Sum",
          language: "python",
          problemId,
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as { room: { slug: string } };
      roomSlug = created.room.slug;

      await page.goto(`${appBase}/r/${roomSlug}`);
      await expect(page.getByTestId("problem-panel-title")).toContainText("Two Sum", {
        timeout: 15_000,
      });
      await expect(page.getByTestId("sample-testcase-tab")).toBeVisible();
      await expect(page.getByTestId("sample-result-tab")).toBeVisible();
      await expect(page.getByTestId("load-sample-testcase-0")).toContainText(
        "Load in Testcase"
      );

      // Write solution with debug print to prove stdout isolation
      const solutionPy = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        print("trace_target", target)
        seen = {}
        for i, num in enumerate(nums):
            need = target - num
            if need in seen:
                return [seen[need], i]
            seen[num] = i
        return []
`;
      await page.waitForFunction(
        () =>
          Boolean(
            (window as unknown as { __pairprep_sync?: { doc?: unknown } }).__pairprep_sync
              ?.doc
          ),
        { timeout: 10_000 }
      );
      await page.evaluate((src) => {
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
          ytext.insert(0, src);
        }
      }, solutionPy);

      // Edit Case 1? First click Run for clean samples -> Accepted + isolated Stdout
      await page.getByTestId("load-sample-testcase-0").click();
      await page.getByTestId("terminal-run-button").click();
      await expect(page.getByTestId("sample-result-verdict")).toContainText("Accepted", {
        timeout: 20_000,
      });
      await expect(page.getByTestId("sample-result-stdout")).toContainText(
        "trace_target 9"
      );
      await expect(page.getByTestId("sample-result-expected")).toContainText("[0,1]");

      // Edit Case 1 (and Cases 2 & 3 so comparableCases === 0 -> summary verdict "Executed")
      await page.getByTestId("sample-testcase-tab").click();
      await page.getByTestId("testcase-pill-0").click();
      await page.getByTestId("testcase-input-target").fill("10");
      await expect(page.getByTestId("sample-testcase-panel")).toContainText(
        "Custom · runs without expected"
      );
      await page.getByTestId("testcase-pill-1").click();
      await page.getByTestId("testcase-input-target").fill("11");
      await page.getByTestId("testcase-pill-2").click();
      await page.getByTestId("testcase-input-target").fill("12");
      await page.getByTestId("terminal-run-button").click();
      await expect(page.getByTestId("sample-result-verdict")).toContainText("Executed", {
        timeout: 20_000,
      });
      await expect(page.getByTestId("sample-result-expected")).toHaveCount(0);

      // Axe accessibility check on desktop
      const axeRes = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(axeRes.violations).toEqual([]);

      // Submit full 55-test single-container suite
      await page.getByTestId("submit-code-button").click();
      await expect(page.getByTestId("judge-verdict-summary")).toContainText("Accepted", {
        timeout: 30_000,
      });
      await expect(page.getByTestId("judge-passed-count")).toContainText("55 / 55");
      expect(stubRunner.receivedRequests.length).toBeGreaterThanOrEqual(3);
      expect(stubRunner.receivedRequests[0]?.batchMode).toBe("single_container");
      const submitReq = stubRunner.receivedRequests.at(-1);
      expect(submitReq?.batchMode).toBe("single_container");
      expect(submitReq?.testsCount).toBe(55);
      expect(submitReq?.wrappedSource).toContain("__pp_main");

      // Mobile 360x800 zero horizontal overflow
      await page.setViewportSize({ width: 360, height: 800 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // Confirm zero actual hidden test input or driver leaks (non-vacuous INT-5)
      expect(seenPayloads.join("\n")).not.toContain(hiddenInputCanary);
      expect(seenPayloads.join("\n")).not.toContain("__pp_driver");
      expect(cspViolations).toEqual([]);
    } finally {
      if (roomSlug) {
        await ctx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await ctx.close();
      await stubRunner.close();
      await mongoose.disconnect();
    }
  });

  test("language switch swaps starter code atomically across 2 peers and preserves per-language drafts", async ({
    browser,
    baseURL,
  }) => {
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const mongoUri =
      process.env["MONGODB_URI"] || "mongodb://127.0.0.1:27017/pairprep_e2e";
    await mongoose.connect(mongoUri);
    const problemJson = JSON.parse(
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

    const db = mongoose.connection.db!;
    const problemsCol = db.collection("problems");
    const testsCol = db.collection("problem_tests");

    await problemsCol.updateOne(
      { slug: problemJson.slug },
      {
        $set: {
          title: problemJson.title,
          difficulty: problemJson.difficulty,
          topics: problemJson.topics,
          ...(problemJson.category ? { category: problemJson.category } : {}),
          ...(problemJson.tracks ? { tracks: problemJson.tracks } : {}),
          ...(problemJson.roadmapOrder !== undefined
            ? { roadmapOrder: problemJson.roadmapOrder }
            : {}),
          source: problemJson.source,
          license: problemJson.license,
          statementMd: problemJson.statementMd,
          constraintsMd: problemJson.constraintsMd,
          executionMode: problemJson.executionMode,
          entrypoint: problemJson.entrypoint,
          paramMeta: problemJson.paramMeta,
          returnType: problemJson.returnType,
          compareMode: problemJson.compareMode,
          samples: problemJson.samples,
          starterCode: problemJson.starterCode,
          ownerId: null,
          visibility: "bank",
          testCount: problemJson.tests.length,
          hiddenTestCount: problemJson.tests.filter((t) => t.isHidden).length,
        },
      },
      { upsert: true }
    );
    const saved = await problemsCol.findOne({ slug: problemJson.slug });
    const problemId = String(saved!._id);
    await testsCol.deleteMany({ problemId });
    await testsCol.insertMany(
      problemJson.tests.map((t) => ({
        problemId,
        order: t.order,
        input: t.input,
        expected: t.expected,
        isHidden: t.isHidden,
        timeLimitMs: t.timeLimitMs,
      }))
    );

    const ownerSeed = await seedE2EUserAndSession({
      displayName: "Host Lang",
      email: `host.lang.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });
    const peerSeed = await seedE2EUserAndSession({
      displayName: "Peer Lang",
      email: `peer.lang.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
    });

    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const peerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let roomSlug = "";

    try {
      await hostCtx.addCookies([
        {
          name: SESSION_COOKIE_NAME,
          value: ownerSeed.cookie.value,
          domain: urlObj.hostname,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      await peerCtx.addCookies([
        {
          name: SESSION_COOKIE_NAME,
          value: peerSeed.cookie.value,
          domain: urlObj.hostname,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      const createRes = await hostCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: {
          title: "Language Switch Starter Test",
          language: "python",
          problemId,
        },
      });
      expect(createRes.status()).toBe(201);
      roomSlug = ((await createRes.json()) as { room: { slug: string } }).room.slug;

      const hostPage = await hostCtx.newPage();
      const peerPage = await peerCtx.newPage();

      await hostPage.goto(`${appBase}/r/${roomSlug}`);
      await expect(hostPage.getByTestId("problem-panel-title")).toContainText("Two Sum", {
        timeout: 15_000,
      });
      await expect(hostPage.locator(".monaco-editor .view-lines")).toContainText(
        "class Solution:",
        { timeout: 15_000 }
      );

      // Peer joins same room and sees Python starter
      await peerPage.goto(`${appBase}/r/${roomSlug}`);
      const joinBtn = peerPage.getByRole("button", { name: /Join as Peer Lang/i });
      await expect(joinBtn).toBeVisible({ timeout: 10_000 });
      await joinBtn.click();
      await expect(peerPage.locator(".monaco-editor .view-lines")).toContainText(
        "class Solution:",
        { timeout: 15_000 }
      );
      await expect(hostPage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      await expect(peerPage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });

      // Host switches Python -> C++: BOTH host and peer swap to C++ starter with zero duplication
      await hostPage.locator("#language-select").selectOption("cpp");
      await expect(hostPage.getByText("main.cpp")).toBeVisible({ timeout: 5_000 });
      await expect(peerPage.getByText("main.cpp")).toBeVisible({ timeout: 5_000 });

      for (const p of [hostPage, peerPage]) {
        await expect(p.locator(".monaco-editor .view-lines")).toContainText(
          "class Solution {",
          { timeout: 8_000 }
        );
        await expect(p.locator(".monaco-editor .view-lines")).not.toContainText(
          "def twoSum",
          { timeout: 5_000 }
        );
        const text = (await p.locator(".monaco-editor .view-lines").innerText()).replace(
          /\u00a0/g,
          " "
        );
        expect(text.split("class Solution").length - 1).toBe(1);
      }

      // Host edits C++ code
      const hostInput = hostPage.locator(".monaco-editor textarea.inputarea");
      await hostInput.focus();
      const mod = process.platform === "darwin" ? "Meta" : "Control";
      await hostPage.keyboard.press(`${mod}+KeyA`);
      await hostPage.keyboard.press("Backspace");
      const cppDraft = "class Solution { /* host_cpp_draft */ };";
      await hostPage.keyboard.insertText(cppDraft);
      await expect(hostPage.locator(".monaco-editor .view-lines")).toContainText(
        "host_cpp_draft",
        { timeout: 5_000 }
      );

      // Host switches C++ -> JavaScript: sees JS starter (not C++ draft)
      await hostPage.locator("#language-select").selectOption("javascript");
      await expect(hostPage.getByText("main.js")).toBeVisible({ timeout: 5_000 });
      await expect(hostPage.locator(".monaco-editor .view-lines")).toContainText(
        "var twoSum = function(nums, target)",
        { timeout: 8_000 }
      );
      await expect(hostPage.locator(".monaco-editor .view-lines")).not.toContainText(
        "host_cpp_draft",
        { timeout: 5_000 }
      );

      // Host switches JavaScript -> C++: exact C++ edit is restored
      await hostPage.locator("#language-select").selectOption("cpp");
      await expect(hostPage.getByText("main.cpp")).toBeVisible({ timeout: 5_000 });
      await expect(hostPage.locator(".monaco-editor .view-lines")).toContainText(
        "host_cpp_draft",
        { timeout: 8_000 }
      );
      await expect(peerPage.locator(".monaco-editor .view-lines")).toContainText(
        "host_cpp_draft",
        { timeout: 8_000 }
      );
    } finally {
      if (roomSlug) {
        await hostCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await hostCtx.close();
      await peerCtx.close();
      await ownerSeed.cleanup();
      await peerSeed.cleanup();
      await mongoose.disconnect();
    }
  });
});
