import fs from "node:fs";
import http from "node:http";
import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  checkE2EDatabaseAvailable,
  seedE2EUserAndSession,
  SESSION_COOKIE_NAME,
} from "./support/sessionHarness.js";

/**
 * T27 Stage 1 — Full Phase 2 Gate End-to-End Test (J1 Mock Interview + INT-5 Wire Audit).
 *
 * Modes:
 * 1. Local / CI (default): connects to local pairprep_e2e MongoDB, seeds Interviewer
 *    session, and runs a deterministic local stub judge on 127.0.0.1:4199 matching
 *    Playwright's RUNNER_URL config (closed cleanly with closeAllConnections in finally).
 * 2. Deployed / Live Azure (PAIRPREP_BASE_URL + PAIRPREP_STORAGE_STATE): runs against
 *    the real deployed HTTPS URL and real Docker judge, deleting the throwaway room and
 *    private canary problem inside finally. Zero test-only production routes are used.
 */

const REMOTE_BASE_URL =
  process.env["PAIRPREP_BASE_URL"] || process.env["PLAYWRIGHT_BASE_URL"] || "";
const REMOTE_STORAGE_STATE =
  process.env["PAIRPREP_STORAGE_STATE"] || process.env["STORAGE_STATE"] || "";
const IS_REMOTE_TARGET = Boolean(REMOTE_BASE_URL);

const STUB_RUNNER_PORT = 4199;
const STUB_RUNNER_SECRET =
  process.env["RUNNER_SECRET"] || "e2e_stub_runner_secret_at_least_32_chars_long";

const HIDDEN_INPUT_CANARY = "P2_GATE_HIDDEN_INPUT_99";
const HIDDEN_EXPECTED_CANARY = "P2_GATE_HIDDEN_EXPECTED_99";
const PRIVATE_REFLECTION_CANARY = "P2_GATE_PRIVATE_REFLECTION_CANARY_99";

const HOSTILE_CANDIDATE_SOLUTION = [
  "import sys",
  "s = sys.stdin.read()",
  'if s.strip() == "2 3":',
  "    print(5)",
  "else:",
  "    sys.stderr.write(s)",
  '    print(s, end="")',
  "",
].join("\n");

function startStubJudgeRunner(): Promise<{ close: () => Promise<void> }> {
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

    if (req.url === "/judge" && req.method === "POST") {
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
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          runId: string;
          tests: Array<{ index: number; input: string; expected: string }>;
        };
        const results = body.tests.map((t) => {
          if (t.input.trim() === "2 3") {
            return {
              index: t.index,
              verdict: "Accepted",
              timeMs: 22,
              actual: "5\n",
              stderr: "",
            };
          }
          // Mirror real Docker running HOSTILE_CANDIDATE_SOLUTION: echo stdin to stdout & stderr
          return {
            index: t.index,
            verdict: "Wrong Answer",
            timeMs: 31,
            actual: t.input,
            stderr: t.input,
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
            totalDurationMs: 53,
            hitBatchCeiling: false,
            results,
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

interface WireAuditor {
  pendingReads: Array<Promise<void>>;
  hits: string[];
  flushAndAssertClean: (label: string, extraForbidden?: string[]) => Promise<void>;
}

function attachWireAuditor(
  page: Page,
  label: string,
  forbiddenSubstrings: string[]
): WireAuditor {
  const pendingReads: Array<Promise<void>> = [];
  const hits: string[] = [];

  const scanText = (source: string, text: string) => {
    for (const needle of forbiddenSubstrings) {
      if (needle && text.includes(needle)) {
        hits.push(`[${label}] ${source} contained forbidden substring "${needle}"`);
      }
    }
    if (text.includes('"hiddenDetails"')) {
      hits.push(`[${label}] ${source} contained forbidden key "hiddenDetails"`);
    }
  };

  page.on("response", (res) => {
    const status = res.status();
    if (status === 204 || (status >= 300 && status < 400)) return;
    const ct = res.headers()["content-type"] ?? "";
    if (!/(json|text|event-stream|plain)/i.test(ct)) return;
    const url = res.url();
    const p = res
      .text()
      .then((body) => scanText(`HTTP ${status} ${url}`, body))
      .catch(() => {
        // Ignore aborted/redirected/empty body reads
      });
    pendingReads.push(p);
  });

  page.on("websocket", (ws) => {
    const wsUrl = ws.url();
    ws.on("framereceived", (evt) => {
      const payload = evt.payload;
      const decoded =
        typeof payload === "string" ? payload : Buffer.from(payload).toString("utf8");
      scanText(`WS ${wsUrl}`, decoded);
    });
  });

  return {
    pendingReads,
    hits,
    flushAndAssertClean: async (stage: string, extraForbidden: string[] = []) => {
      await Promise.allSettled(pendingReads);
      if (extraForbidden.length > 0) {
        for (const extra of extraForbidden) {
          expect(extra).toBeTruthy();
        }
      }
      expect(hits, `Wire leak audit failed for ${label} at stage "${stage}"`).toEqual([]);
    },
  };
}

async function parseDisplayedSeconds(page: Page): Promise<number> {
  const text =
    (await page.getByTestId("interview-timer-text").textContent())?.trim() ?? "";
  const parts = text.split(":").map(Number);
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  throw new Error(`Unexpected timer text: "${text}"`);
}

async function ensureMembersPanelOpen(page: Page) {
  const panel = page.getByTestId("members-panel");
  if (!(await panel.isVisible().catch(() => false))) {
    const toggle = page.getByTestId("members-toggle-button");
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
    } else {
      await page.getByRole("tab", { name: /members|participants/i }).click();
    }
    await expect(panel).toBeVisible({ timeout: 10_000 });
  }
}

async function createInterviewerContext(
  browser: Browser,
  appBase: string
): Promise<{
  context: BrowserContext;
  ownerEmail: string;
  ownerId: string;
}> {
  if (IS_REMOTE_TARGET) {
    if (!REMOTE_STORAGE_STATE || !fs.existsSync(REMOTE_STORAGE_STATE)) {
      throw new Error(
        `PAIRPREP_STORAGE_STATE is required for remote mode (got '${REMOTE_STORAGE_STATE}')`
      );
    }
    const context = await browser.newContext({
      baseURL: appBase,
      storageState: REMOTE_STORAGE_STATE,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const meRes = await context.request.get(`${appBase}/api/v1/me`);
    expect(meRes.status()).toBe(200);
    const me = (await meRes.json()) as { id: string; email?: string };
    return { context, ownerEmail: me.email ?? "", ownerId: me.id };
  }

  const seed = await seedE2EUserAndSession({
    displayName: "Interviewer Gate",
    email: `int.p2gate.${Date.now()}.${Math.floor(Math.random() * 10000)}@pairprep.com`,
  });
  const urlObj = new URL(appBase);
  const context = await browser.newContext({
    baseURL: appBase,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
  });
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
  const meRes = await context.request.get(`${appBase}/api/v1/me`);
  expect(meRes.status()).toBe(200);
  const me = (await meRes.json()) as { id: string; email?: string };
  return { context, ownerEmail: me.email ?? "", ownerId: me.id };
}

test.describe("T27 Phase 2 Gate — J1 Full Mock Interview & Hostile INT-5 Wire Audit", () => {
  test.beforeEach(async () => {
    if (IS_REMOTE_TARGET) return;
    const dbReady = await checkE2EDatabaseAvailable();
    test.skip(!dbReady, "E2E MongoDB unavailable");
  });

  test("complete J1 flow with zero candidate/share wire leaks, timer skew, UIX-9, Follow, Authorship, Scorecard, Summary, Replay & cleanup", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const appBase = (REMOTE_BASE_URL || baseURL || "http://localhost:5174").replace(
      /\/+$/,
      ""
    );
    const stubRunner = IS_REMOTE_TARGET ? null : await startStubJudgeRunner();

    const {
      context: intCtx,
      ownerEmail,
      ownerId,
    } = await createInterviewerContext(browser, appBase);
    const candCtx = await browser.newContext({
      baseURL: appBase,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const shareCtx = await browser.newContext({
      baseURL: appBase,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });

    // Inject +10 minute client clock skew on Candidate context (INT-3)
    await candCtx.addInitScript(() => {
      const SKEW_MS = 10 * 60 * 1000;
      const origNow = Date.now.bind(Date);
      Date.now = () => origNow() + SKEW_MS;
    });

    const intPage = await intCtx.newPage();
    const candPage = await candCtx.newPage();
    const sharePage = await shareCtx.newPage();

    const candWire = attachWireAuditor(candPage, "candidate", [
      HIDDEN_INPUT_CANARY,
      HIDDEN_EXPECTED_CANARY,
    ]);
    const shareWire = attachWireAuditor(sharePage, "share", [
      HIDDEN_INPUT_CANARY,
      HIDDEN_EXPECTED_CANARY,
      PRIVATE_REFLECTION_CANARY,
      ownerEmail,
      ownerId,
    ]);

    let problemId = "";
    let roomSlug = "";

    try {
      // 1. Create private stdio Python canary custom problem (PB-4)
      const createProbRes = await intCtx.request.post(`${appBase}/api/v1/problems`, {
        headers: { "X-Requested-With": "pairprep" },
        data: {
          title: `P2 Gate Canary ${Date.now()}`,
          statementMd: "Read two integers from stdin and print their sum.",
          constraintsMd: "Sample is `2 3` -> `5`.",
          difficulty: "easy",
          topics: ["custom"],
          starterCode: {
            python: "# solve here\n",
            cpp: "// solve here\n",
            javascript: "// solve here\n",
          },
          tests: [
            { input: "2 3\n", expected: "5\n", isHidden: false, timeLimitMs: 2000 },
            {
              input: `${HIDDEN_INPUT_CANARY}\n`,
              expected: `${HIDDEN_EXPECTED_CANARY}\n`,
              isHidden: true,
              timeLimitMs: 2000,
            },
          ],
        },
      });
      expect(createProbRes.status()).toBe(201);
      const probBody = (await createProbRes.json()) as { id: string };
      problemId = probBody.id;

      // 2. Create Interview room with canary problem attached (INT-1)
      const createRoomRes = await intCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: {
          title: "P2 Gate Mock Interview",
          type: "interview",
          language: "python",
          problemId,
          timeLimitSec: 2700,
        },
      });
      expect(createRoomRes.status()).toBe(201);
      const roomBody = (await createRoomRes.json()) as { room: { slug: string } };
      roomSlug = roomBody.room.slug;

      // 3. Interviewer opens room; Candidate joins via link (INT-2)
      await intPage.goto(`${appBase}/r/${roomSlug}`);
      await expect(intPage.getByTestId("interview-lobby")).toBeVisible({
        timeout: 15_000,
      });
      await expect(intPage.getByTestId("start-interview-button")).toBeDisabled();

      await candPage.goto(`${appBase}/r/${roomSlug}`);
      await candPage.locator("#guest-name").fill("Candidate Gate");
      await candPage.getByRole("button", { name: /join/i }).click();
      await expect(candPage.getByTestId("interview-lobby")).toBeVisible({
        timeout: 15_000,
      });
      await candPage.getByTestId("candidate-ready-toggle").click();
      await expect(intPage.getByTestId("start-interview-button")).toBeEnabled({
        timeout: 10_000,
      });

      // 4. Start interview & verify <= 1s clock skew, Pause, Extend +5m, Resume (INT-3)
      await intPage.getByTestId("start-interview-button").click();
      await expect(intPage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });
      await expect(candPage.getByTestId("interview-lobby")).toBeHidden({
        timeout: 10_000,
      });

      const [intSec, candSec] = await Promise.all([
        parseDisplayedSeconds(intPage),
        parseDisplayedSeconds(candPage),
      ]);
      expect(Math.abs(intSec - candSec)).toBeLessThanOrEqual(1);

      await intPage.getByTestId("interview-timer-pill").click();
      await intPage.getByTestId("timer-pause-button").click();
      await expect(intPage.getByTestId("interview-timer-pill")).toContainText("Paused");
      const pausedSec = await parseDisplayedSeconds(intPage);

      await intPage.getByTestId("interview-timer-pill").click();
      await intPage.getByTestId("timer-extend-5m-button").click();
      await expect
        .poll(() => parseDisplayedSeconds(intPage), { timeout: 5_000 })
        .toBeGreaterThanOrEqual(pausedSec + 298);

      await intPage.getByTestId("interview-timer-pill").click();
      await intPage.getByTestId("timer-resume-button").click();
      await expect(intPage.getByTestId("interview-timer-pill")).not.toContainText(
        "Paused",
        { timeout: 10_000 }
      );

      // 5. Autocomplete Off toggle (UIX-9)
      await intPage.getByTestId("toggle-autocomplete").click();
      await expect(intPage.getByTestId("status-bar-autocomplete")).toContainText(
        "Autocomplete: Off"
      );
      await expect(candPage.getByTestId("status-bar-autocomplete")).toContainText(
        "Autocomplete: Off",
        { timeout: 10_000 }
      );
      const candInput = candPage.locator(".monaco-editor textarea.inputarea");
      await candInput.focus();
      await candPage.keyboard.press("Control+Space");
      await expect(candPage.locator(".suggest-widget.visible")).toHaveCount(0);

      // 6. Candidate pastes hostile multi-line Python solution (ATTR-7) & clicks Submit
      const mod = process.platform === "darwin" ? "Meta" : "Control";
      await candInput.focus();
      await candPage.keyboard.press(`${mod}+a`);
      await candPage.keyboard.press("Backspace");
      await candPage.evaluate((text) => {
        const ta = document.querySelector(
          ".monaco-editor textarea.inputarea"
        ) as HTMLTextAreaElement | null;
        if (!ta) throw new Error("Monaco inputarea missing");
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        ta.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          })
        );
      }, HOSTILE_CANDIDATE_SOLUTION);
      await expect(intPage.locator(".monaco-editor .view-lines")).toContainText(
        "sys.stderr.write",
        { timeout: 10_000 }
      );

      await candPage.getByTestId("submit-code-button").click();
      await expect(intPage.getByTestId("judge-verdict-summary")).toContainText(
        /Wrong Answer/i,
        { timeout: 30_000 }
      );
      await expect(candPage.getByTestId("judge-verdict-summary")).toContainText(
        /Wrong Answer/i,
        { timeout: 15_000 }
      );

      // INT-6: Interviewer MUST see hidden test input/expected details & badge
      const intHiddenRow = intPage.getByTestId("judge-test-row-1");
      await expect(intHiddenRow).toBeVisible({ timeout: 10_000 });
      await expect(intPage.getByTestId("hidden-from-candidate-badge-1")).toBeVisible();
      await intHiddenRow.click();
      await expect(intPage.getByTestId("judge-results-view")).toContainText(
        HIDDEN_INPUT_CANARY
      );
      await expect(intPage.getByTestId("judge-results-view")).toContainText(
        HIDDEN_EXPECTED_CANARY
      );

      // INT-5: Candidate wire + DOM MUST contain ZERO hidden canary strings
      await expect(candPage.getByTestId("judge-test-row-1")).toBeVisible();
      await expect(candPage.getByTestId("hidden-from-candidate-badge-1")).toHaveCount(0);
      const candDomAfterJudge = await candPage.content();
      expect(candDomAfterJudge).not.toContain(HIDDEN_INPUT_CANARY);
      expect(candDomAfterJudge).not.toContain(HIDDEN_EXPECTED_CANARY);
      await candWire.flushAndAssertClean("after-judge");

      // 7. Follow Mode (FM-1..3)
      await ensureMembersPanelOpen(candPage);
      const followBtn = candPage.locator('[data-testid^="follow-member-"]').first();
      await expect(followBtn).toBeVisible({ timeout: 10_000 });
      await followBtn.click();
      await expect(candPage.getByTestId("floating-follow-pill")).toBeVisible({
        timeout: 5_000,
      });
      await expect(intPage.getByTestId("status-bar-followers")).toContainText(
        "following you",
        { timeout: 10_000 }
      );
      const candEditorBox = await candPage
        .locator(".monaco-editor")
        .first()
        .boundingBox();
      expect(candEditorBox).not.toBeNull();
      await candPage.mouse.move(
        candEditorBox!.x + candEditorBox!.width / 2,
        candEditorBox!.y + candEditorBox!.height / 2
      );
      await candPage.mouse.wheel(0, -200);
      await expect(candPage.getByTestId("follow-notice")).toBeVisible({ timeout: 5_000 });

      // 8. Authorship (ATTR-2..4, ATTR-7)
      const intInput = intPage.locator(".monaco-editor textarea.inputarea");
      await intInput.focus();
      await intPage.keyboard.press(`${mod}+End`);
      await intPage.keyboard.press("Enter");
      await intPage.keyboard.insertText("# interviewer_gate_block\n");
      await expect(candPage.locator(".monaco-editor .view-lines")).toContainText(
        "interviewer_gate_block",
        { timeout: 10_000 }
      );

      const authorsToggle = intPage.getByTestId("show-authors-toggle");
      await authorsToggle.click();
      await expect(intPage.getByTestId("authorship-legend")).toBeVisible({
        timeout: 8_000,
      });
      await expect(intPage.getByTestId("authorship-help-text")).toContainText(
        /Pasted text counts for the person who pasted/i
      );
      expect(
        await intPage
          .locator('.monaco-editor .view-lines [class*="pairprep-attr-"]')
          .count()
      ).toBeGreaterThanOrEqual(2);

      // 9. Scorecard autosave + End Session -> Summary auto-open (SC-1, SC-2, INT-8, ATTR-5)
      await intPage.getByTestId("room-scorecard-button").click();
      await expect(intPage.getByTestId("scorecard-panel")).toBeVisible();
      await intPage.getByTestId("scorecard-rate-problemSolving-4").click();
      await intPage.getByTestId("scorecard-rate-codeQuality-5").click();
      await intPage.getByTestId("scorecard-rate-communication-4").click();
      await intPage.getByTestId("scorecard-rate-edgeCases-3").click();
      await intPage
        .getByTestId("scorecard-comments-input")
        .fill("Gate check complete: clear decomposition.");
      await intPage.getByRole("button", { name: "Close scorecard" }).click();

      await intPage.getByTestId("end-session-button").click();
      await intPage
        .getByRole("button", { name: /^End Session$/i })
        .last()
        .click();
      await intPage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 15_000,
      });
      await candPage.waitForURL(new RegExp(`/r/${roomSlug}/summary$`), {
        timeout: 15_000,
      });

      await expect(intPage.getByTestId("summary-average-score")).toContainText(
        "4.0 / 5.0"
      );
      await expect(candPage.getByTestId("summary-average-score")).toContainText(
        "4.0 / 5.0"
      );
      await expect(intPage.getByTestId("authored-code-view")).toContainText(
        "interviewer_gate_block"
      );
      const summaryJson = (await (
        await intCtx.request.get(`${appBase}/api/v1/rooms/${roomSlug}/summary`)
      ).json()) as { breakdown?: { entries?: Array<{ charPct?: number }> } };
      const pctSum = (summaryJson.breakdown?.entries ?? []).reduce(
        (acc, e) => acc + (e.charPct ?? 0),
        0
      );
      expect(pctSum).toBeGreaterThanOrEqual(99);
      expect(pctSum).toBeLessThanOrEqual(101);

      // 10. Candidate private reflection (SC-5) + Markdown export checks (SC-4)
      await candPage
        .getByTestId("candidate-reflection-input")
        .fill(PRIVATE_REFLECTION_CANARY);
      await expect(candPage.getByTestId("reflection-save-status")).toContainText(
        /Saved/i,
        { timeout: 10_000 }
      );

      // Interviewer .md export: zero private reflection
      const [intDl] = await Promise.all([
        intPage.waitForEvent("download"),
        intPage.getByTestId("summary-export-md-button").click(),
      ]);
      const intMd = fs.readFileSync((await intDl.path())!, "utf8");
      expect(intMd).toContain("4.0 / 5.0");
      expect(intMd).not.toContain(PRIVATE_REFLECTION_CANARY);

      // Candidate .md export: zero hidden test canaries
      const [candDl] = await Promise.all([
        candPage.waitForEvent("download"),
        candPage.getByTestId("summary-export-md-button").click(),
      ]);
      const candMd = fs.readFileSync((await candDl.path())!, "utf8");
      expect(candMd).not.toContain(HIDDEN_INPUT_CANARY);
      expect(candMd).not.toContain(HIDDEN_EXPECTED_CANARY);

      // Interviewer reload still cannot see private reflection
      await intPage.reload();
      await expect(intPage.getByTestId("summary-page")).toBeVisible({ timeout: 10_000 });
      expect(await intPage.content()).not.toContain(PRIVATE_REFLECTION_CANARY);

      // 11. Share link create -> incognito /s/:token -> Replay ?share= -> revoke 404 (SC-3, RP-2, RP-3, ATTR-6)
      await intPage.getByTestId("summary-share-button").click();
      await expect(intPage.getByTestId("share-summary-modal")).toBeVisible();
      await intPage.getByTestId("share-link-create-button").click();
      await expect(intPage.getByTestId("share-link-url-input")).toBeVisible({
        timeout: 10_000,
      });
      const shareUrl = await intPage.getByTestId("share-link-url-input").inputValue();
      const shareToken = shareUrl.split("/s/")[1]!;
      expect(shareToken.length).toBeGreaterThanOrEqual(20);
      if (IS_REMOTE_TARGET) {
        expect(shareUrl.startsWith(appBase)).toBe(true);
      }

      await sharePage.goto(`${appBase}/s/${shareToken}`);
      await expect(sharePage.getByTestId("summary-page")).toBeVisible({
        timeout: 10_000,
      });
      await expect(sharePage.getByTestId("summary-average-score")).toContainText(
        "4.0 / 5.0"
      );
      const [shareDl] = await Promise.all([
        sharePage.waitForEvent("download"),
        sharePage.getByTestId("summary-export-md-button").click(),
      ]);
      const shareMd = fs.readFileSync((await shareDl.path())!, "utf8");
      expect(shareMd).not.toContain(HIDDEN_INPUT_CANARY);
      expect(shareMd).not.toContain(HIDDEN_EXPECTED_CANARY);
      expect(shareMd).not.toContain(PRIVATE_REFLECTION_CANARY);

      // Incognito Replay via ?share= (RP-2, RP-3, ATTR-6)
      await sharePage.getByTestId("summary-replay-link").click();
      await sharePage.waitForURL(new RegExp(`/r/${roomSlug}/replay\\?share=`), {
        timeout: 10_000,
      });
      await expect(sharePage.getByTestId("replay-page")).toBeVisible({ timeout: 15_000 });
      await expect(sharePage.getByTestId("replay-scrubber-pin").first()).toBeVisible({
        timeout: 10_000,
      });
      const scrubber = sharePage.getByTestId("replay-scrubber");
      const maxVal = await scrubber.getAttribute("max");
      await scrubber.fill(maxVal ?? "1");
      const authorsBtn = sharePage.getByTestId("replay-authors-toggle");
      if ((await authorsBtn.getAttribute("aria-pressed")) !== "true") {
        await authorsBtn.click();
      }
      await expect(sharePage.getByTestId("authored-code-view")).toContainText(
        "interviewer_gate_block"
      );
      await shareWire.flushAndAssertClean("after-share-replay");

      // Revoke share link -> instant 404 on BOTH /share and /replay?share=
      await intPage.getByTestId("share-link-revoke-button").click();
      await expect(intPage.getByTestId("share-link-create-button")).toBeVisible({
        timeout: 10_000,
      });
      expect(
        (await shareCtx.request.get(`${appBase}/api/v1/share/${shareToken}`)).status()
      ).toBe(404);
      expect(
        (
          await shareCtx.request.get(
            `${appBase}/api/v1/rooms/${roomSlug}/replay?share=${shareToken}`
          )
        ).status()
      ).toBe(404);

      // Final full-lifecycle candidate wire audit
      await candWire.flushAndAssertClean("end-of-j1");
    } finally {
      // 12. Guaranteed cleanup + RP-5 deleted-room replay 404 proof
      if (roomSlug) {
        const delRoomRes = await intCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => null);
        if (delRoomRes && delRoomRes.status() === 204) {
          const deletedReplayRes = await intCtx.request
            .get(`${appBase}/api/v1/rooms/${roomSlug}/replay`)
            .catch(() => null);
          if (deletedReplayRes) {
            expect(deletedReplayRes.status()).toBe(404);
          }
        }
      }
      if (problemId) {
        await intCtx.request
          .delete(`${appBase}/api/v1/problems/${problemId}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await intCtx.close();
      await candCtx.close();
      await shareCtx.close();
      await stubRunner?.close();
    }
  });
});
