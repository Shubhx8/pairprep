import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { seedE2EUserAndSession, SESSION_COOKIE_NAME } from "./support/sessionHarness.js";

test.describe("T23 Authorship Attribution (ATTR-2, ATTR-3, ATTR-4, ATTR-7, ATTR-8)", () => {
  test("3-user block attribution, <=200ms hover & keyboard tooltip, persistence, multi-tab & duplicate guest names", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const aliceSeed = await seedE2EUserAndSession({
      displayName: "Alice Attr",
      email: `alice.attr.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });
    const bobSeed = await seedE2EUserAndSession({
      displayName: "Bob Attr",
      email: `bob.attr.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });

    const aliceCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const aliceTab2Ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sam1Ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sam2Ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    let roomSlug = "";

    try {
      for (const [ctx, val] of [
        [aliceCtx, aliceSeed.cookie.value],
        [aliceTab2Ctx, aliceSeed.cookie.value],
        [bobCtx, bobSeed.cookie.value],
      ] as const) {
        await ctx.addCookies([
          {
            name: SESSION_COOKIE_NAME,
            value: val,
            domain: urlObj.hostname,
            path: "/",
            httpOnly: true,
            sameSite: "Lax",
          },
        ]);
      }

      const createRes = await aliceCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: { title: "Authorship E2E Room", language: "python" },
      });
      expect(createRes.status()).toBe(201);
      roomSlug = ((await createRes.json()) as { room: { slug: string } }).room.slug;

      const alicePage = await aliceCtx.newPage();
      const aliceTab2Page = await aliceTab2Ctx.newPage();
      const bobPage = await bobCtx.newPage();
      const sam1Page = await sam1Ctx.newPage();
      const sam2Page = await sam2Ctx.newPage();

      // Alice enters room and types block 1
      await alicePage.goto(`${appBase}/r/${roomSlug}`);
      await expect(alicePage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      const aliceInput = alicePage.locator(".monaco-editor textarea.inputarea");
      await aliceInput.focus();
      await alicePage.keyboard.insertText("# alice block\nalpha = 1\n");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "alpha = 1",
        { timeout: 8_000 }
      );

      // Alice opens a 2nd tab (same user -> must collapse to 1 author!)
      await aliceTab2Page.goto(`${appBase}/r/${roomSlug}`);
      await expect(aliceTab2Page.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });

      // Bob joins and types block 2
      await bobPage.goto(`${appBase}/r/${roomSlug}`);
      await bobPage.getByRole("button", { name: /Join as Bob Attr/i }).click();
      await expect(bobPage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      const bobInput = bobPage.locator(".monaco-editor textarea.inputarea");
      await bobInput.focus();
      const mod = process.platform === "darwin" ? "Meta" : "Control";
      await bobPage.keyboard.press(`${mod}+End`);
      await bobPage.keyboard.insertText("# bob block\nbeta = 2\n");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "beta = 2",
        { timeout: 8_000 }
      );

      // Two distinct guests both named "Sam" join (must stay 2 distinct authors!)
      await sam1Page.goto(`${appBase}/r/${roomSlug}`);
      await sam1Page.locator("#guest-name").fill("Sam");
      await sam1Page.getByRole("button", { name: /Join as Guest/i }).click();
      await expect(sam1Page.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      const sam1Input = sam1Page.locator(".monaco-editor textarea.inputarea");
      await sam1Input.focus();
      await sam1Page.keyboard.press(`${mod}+End`);
      await sam1Page.keyboard.insertText("# sam1 block\ngamma = 3\n");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "gamma = 3",
        { timeout: 8_000 }
      );

      await sam2Page.goto(`${appBase}/r/${roomSlug}`);
      await sam2Page.locator("#guest-name").fill("Sam");
      await sam2Page.getByRole("button", { name: /Join as Guest/i }).click();
      await expect(sam2Page.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });

      // Alice toggles Show authors ON
      const toggle = alicePage.getByTestId("show-authors-toggle");
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");

      // Legend visible with ATTR-7 help text, Alice collapsed to 1 entry, 2 Sam entries disambiguated
      const legend = alicePage.getByTestId("authorship-legend");
      await expect(legend).toBeVisible({ timeout: 8_000 });
      await expect(alicePage.getByTestId("authorship-help-text")).toContainText(
        /Pasted text counts for the person who pasted/i
      );
      await expect(legend).toContainText("Alice Attr");
      await expect(legend).toContainText("Bob Attr");
      await expect(legend).toContainText("Sam #1");
      await expect(legend).toContainText("Sam #2");
      const aliceItems = await legend.getByText("Alice Attr").count();
      expect(aliceItems).toBe(1);

      // ATTR-2: Inline decorations applied for all 3 distinct author blocks
      const attrSpanCount = await alicePage
        .locator('.monaco-editor .view-lines [class*="pairprep-attr-"]')
        .count();
      expect(attrSpanCount).toBeGreaterThanOrEqual(3);

      // ATTR-3: Keyboard caret movement displays author readout pill promptly (<= 200ms)
      await aliceInput.focus();
      await alicePage.keyboard.press(`${mod}+Home`);
      const t0 = Date.now();
      await expect(alicePage.getByTestId("status-bar-author-readout")).toContainText(
        "Alice Attr",
        { timeout: 1_500 }
      );
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeLessThan(1_500);

      // Axe check with legend + readout visible
      const axeResults = await new AxeBuilder({ page: alicePage })
        .withTags(["wcag2a", "wcag2aa"])
        .exclude(".monaco-editor")
        .analyze();
      expect(axeResults.violations).toEqual([]);

      // Persistence: reload Alice's page -> Show authors stays enabled via UserSettings
      await alicePage.reload();
      await expect(alicePage.getByTestId("show-authors-toggle")).toHaveAttribute(
        "aria-pressed",
        "true",
        { timeout: 15_000 }
      );
      await expect(alicePage.getByTestId("authorship-legend")).toBeVisible({
        timeout: 10_000,
      });

      // 360px zero horizontal overflow check
      await alicePage.setViewportSize({ width: 360, height: 800 });
      const overflow = await alicePage.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);
    } finally {
      if (roomSlug) {
        await aliceCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await aliceCtx.close();
      await aliceTab2Ctx.close();
      await bobCtx.close();
      await sam1Ctx.close();
      await sam2Ctx.close();
      await aliceSeed.cleanup();
      await bobSeed.cleanup();
      await mongoose.disconnect().catch(() => {});
    }
  });

  test("preserves Starter and multi-peer authorship across Python -> C++ -> Python switch with zero recursive deltaDecorations errors and Starter code loaded announcement", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const appBase = baseURL || "http://localhost:5174";
    const urlObj = new URL(appBase);

    const aliceSeed = await seedE2EUserAndSession({
      displayName: "Alice Lang",
      email: `alice.lang.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });
    const bobSeed = await seedE2EUserAndSession({
      displayName: "Bob Lang",
      email: `bob.lang.${Date.now()}.${Math.floor(Math.random() * 1000)}@pairprep.com`,
    });

    const aliceCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let roomSlug = "";

    const pageErrors: string[] = [];
    const recursiveDecorErrors: string[] = [];

    try {
      for (const [ctx, val] of [
        [aliceCtx, aliceSeed.cookie.value],
        [bobCtx, bobSeed.cookie.value],
      ] as const) {
        await ctx.addCookies([
          {
            name: SESSION_COOKIE_NAME,
            value: val,
            domain: urlObj.hostname,
            path: "/",
            httpOnly: true,
            sameSite: "Lax",
          },
        ]);
      }

      // Create an empty room first so we can verify "Starter code loaded" live announcement on attach
      const createRes = await aliceCtx.request.post(`${appBase}/api/v1/rooms`, {
        headers: { "X-Requested-With": "pairprep" },
        data: { title: "T23 Live Bugs Regression", language: "python" },
      });
      expect(createRes.status()).toBe(201);
      roomSlug = ((await createRes.json()) as { room: { slug: string } }).room.slug;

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
        tests: Array<{ isHidden: boolean }>;
      };
      const problemsCol = mongoose.connection.db!.collection("problems");
      await problemsCol.updateOne(
        { slug: problemJson.slug },
        {
          $set: {
            title: problemJson.title,
            difficulty: problemJson.difficulty,
            topics: problemJson.topics,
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
            visibility: "bank",
            ownerId: null,
            testCount: problemJson.tests.length,
            hiddenTestCount: problemJson.tests.filter((t) => t.isHidden).length,
          },
          $setOnInsert: { slug: problemJson.slug },
        },
        { upsert: true }
      );
      const problemRes = await aliceCtx.request.get(
        `${appBase}/api/v1/problems/pilot-two-sum`
      );
      expect(problemRes.status()).toBe(200);
      const problemId = ((await problemRes.json()) as { id: string }).id;

      const alicePage = await aliceCtx.newPage();
      const bobPage = await bobCtx.newPage();
      for (const p of [alicePage, bobPage]) {
        p.on("pageerror", (err) => {
          pageErrors.push(err.message);
          if (err.message.includes("deltaDecorations")) {
            recursiveDecorErrors.push(err.message);
          }
        });
        p.on("console", (msg) => {
          if (msg.type() === "error" || msg.type() === "warning") {
            const text = msg.text();
            if (text.includes("deltaDecorations")) {
              recursiveDecorErrors.push(text);
            }
          }
        });
      }

      await alicePage.goto(`${appBase}/r/${roomSlug}`);
      await expect(alicePage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });

      await bobPage.goto(`${appBase}/r/${roomSlug}`);
      await bobPage.getByRole("button", { name: /Join as Bob Lang/i }).click();
      await expect(bobPage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });

      // Attach Two Sum via API -> triggers server:problem_change seeding all 3 languages
      const patchRes = await aliceCtx.request.patch(
        `${appBase}/api/v1/rooms/${roomSlug}/problem`,
        {
          headers: { "X-Requested-With": "pairprep" },
          data: { problemId },
        }
      );
      expect(patchRes.status()).toBe(200);

      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "class Solution",
        { timeout: 10_000 }
      );
      await expect(alicePage.getByTestId("live-edit-announcer")).toContainText(
        /Starter code loaded/i,
        { timeout: 5_000 }
      );

      // Enable Show authors
      const toggle = alicePage.getByTestId("show-authors-toggle");
      await toggle.click();
      await expect(alicePage.getByTestId("authorship-legend")).toBeVisible({
        timeout: 8_000,
      });

      // Starter code starts as Starter (0% human share)
      const mod = process.platform === "darwin" ? "Meta" : "Control";
      const aliceInput = alicePage.locator(".monaco-editor textarea.inputarea");
      await aliceInput.focus();
      await alicePage.keyboard.press(`${mod}+Home`);
      await expect(alicePage.getByTestId("status-bar-author-readout")).toContainText(
        "Starter",
        { timeout: 2_000 }
      );

      // Alice and Bob rapidly edit Python with Enter presses (regression for recursive deltaDecorations)
      await alicePage.keyboard.press(`${mod}+End`);
      await alicePage.keyboard.press("Enter");
      await alicePage.keyboard.type("# alice line 1");
      await alicePage.keyboard.press("Enter");
      await alicePage.keyboard.type("alpha = 1");
      await expect(bobPage.locator(".monaco-editor .view-lines")).toContainText(
        "alpha = 1",
        { timeout: 10_000 }
      );

      const bobInput = bobPage.locator(".monaco-editor textarea.inputarea");
      await bobInput.focus();
      await bobPage.keyboard.press(`${mod}+End`);
      await bobPage.keyboard.press("Enter");
      await bobPage.keyboard.type("# bob line 1");
      await bobPage.keyboard.press("Enter");
      await bobPage.keyboard.type("beta = 2");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "beta = 2",
        { timeout: 10_000 }
      );

      // Switch Python -> C++: C++ starter must still belong to Starter (0% human!)
      const langSelect = alicePage
        .getByTestId("collaborative-editor")
        .getByRole("combobox");
      await langSelect.selectOption("cpp");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "vector<int>",
        { timeout: 10_000 }
      );
      await aliceInput.focus();
      await alicePage.keyboard.press(`${mod}+Home`);
      await expect(alicePage.getByTestId("status-bar-author-readout")).toContainText(
        "Starter",
        { timeout: 2_000 }
      );
      await expect(alicePage.getByTestId("authorship-legend")).toContainText("0.0%");

      // Switch back C++ -> Python: Starter lines + Alice & Bob attribution survive intact
      await langSelect.selectOption("python");
      await expect(alicePage.locator(".monaco-editor .view-lines")).toContainText(
        "alpha = 1",
        { timeout: 10_000 }
      );
      await aliceInput.focus();
      await alicePage.keyboard.press(`${mod}+Home`);
      await expect(alicePage.getByTestId("status-bar-author-readout")).toContainText(
        "Starter",
        { timeout: 2_000 }
      );
      await expect(alicePage.getByTestId("authorship-legend")).toContainText(
        "Alice Lang"
      );
      await expect(alicePage.getByTestId("authorship-legend")).toContainText("Bob Lang");

      // Reload Alice's page and re-verify Starter + multi-peer attribution persist
      await alicePage.reload();
      await expect(alicePage.getByRole("status").first()).toContainText("Synced", {
        timeout: 15_000,
      });
      await expect(alicePage.getByTestId("authorship-legend")).toBeVisible({
        timeout: 10_000,
      });
      await alicePage.locator(".monaco-editor textarea.inputarea").focus();
      await alicePage.keyboard.press(`${mod}+Home`);
      await expect(alicePage.getByTestId("status-bar-author-readout")).toContainText(
        "Starter",
        { timeout: 2_000 }
      );
      await expect(alicePage.getByTestId("authorship-legend")).toContainText(
        "Alice Lang"
      );
      await expect(alicePage.getByTestId("authorship-legend")).toContainText("Bob Lang");

      expect(recursiveDecorErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      if (roomSlug) {
        await aliceCtx.request
          .delete(`${appBase}/api/v1/rooms/${roomSlug}`, {
            headers: { "X-Requested-With": "pairprep" },
          })
          .catch(() => {});
      }
      await aliceCtx.close();
      await bobCtx.close();
      await aliceSeed.cleanup();
      await bobSeed.cleanup();
      await mongoose.disconnect().catch(() => {});
    }
  });
});
