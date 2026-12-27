import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  PROBLEM_MAX_BANK_COMBINED_TEST_BYTES,
  ProblemBankFileSchema,
  utf8ByteLength,
} from "@pairprep/shared/problems";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bankDir = path.resolve(__dirname, "../../../../../content/problems/bank");
const refDir = path.resolve(__dirname, "../../../../../content/problems/reference");

const LANGS = [
  { key: "python", ext: ".py" },
  { key: "cpp", ext: ".cpp" },
  { key: "javascript", ext: ".js" },
] as const;

const SOFT_COMBINED_TEST_BYTES = 600 * 1024; // 600 KiB soft ceiling

describe("Problem bank static integrity (zero-DB fast gate)", () => {
  it("validates exact 158 bank JSONs (pairprep-150=150, blind-75=75, unique roadmapOrder 1..150), byte caps, and 3-language ref files", () => {
    const files = fs
      .readdirSync(bankDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(files.length).toBe(158);

    const seenSlugs = new Set<string>();
    const seenTitles = new Set<string>();
    const seenOrders = new Set<number>();
    let pairprepCount = 0;
    let blind75Count = 0;

    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
      const parsed = ProblemBankFileSchema.parse(raw);

      expect(seenSlugs.has(parsed.slug), `duplicate slug ${parsed.slug}`).toBe(false);
      seenSlugs.add(parsed.slug);

      const normTitle = parsed.title.trim().toLowerCase().replace(/\s+/g, " ");
      expect(seenTitles.has(normTitle), `duplicate title ${parsed.title}`).toBe(false);
      seenTitles.add(normTitle);

      if (parsed.tracks?.includes("pairprep-150")) {
        pairprepCount++;
        expect(
          parsed.roadmapOrder,
          `${parsed.slug} must have roadmapOrder 1..150`
        ).toBeGreaterThanOrEqual(1);
        expect(parsed.roadmapOrder).toBeLessThanOrEqual(150);
        expect(
          seenOrders.has(parsed.roadmapOrder!),
          `duplicate roadmapOrder ${parsed.roadmapOrder}`
        ).toBe(false);
        seenOrders.add(parsed.roadmapOrder!);
      }
      if (parsed.tracks?.includes("blind-75")) {
        blind75Count++;
      }

      const combinedBytes = parsed.tests.reduce(
        (acc, t) => acc + utf8ByteLength(t.input) + utf8ByteLength(t.expected),
        0
      );
      expect(combinedBytes).toBeLessThanOrEqual(PROBLEM_MAX_BANK_COMBINED_TEST_BYTES);
      expect(
        combinedBytes,
        `${parsed.slug} exceeds 600 KiB soft ceiling`
      ).toBeLessThanOrEqual(SOFT_COMBINED_TEST_BYTES);

      const sortedTests = [...parsed.tests].sort((a, b) => a.order - b.order);
      for (let i = 0; i < parsed.samples.length; i++) {
        const sample = parsed.samples[i]!;
        const test = sortedTests[i]!;
        expect(test.isHidden).toBe(false);
        expect(test.input).toBe(sample.input);
        expect(test.expected).toBe(sample.expected);
      }
      expect(
        sortedTests.filter((t) => !t.isHidden).length,
        `${parsed.slug}: visible test count must equal samples.length`
      ).toBe(parsed.samples.length);

      for (const lang of LANGS) {
        const refPath = path.join(refDir, lang.key, `${parsed.slug}${lang.ext}`);
        expect(
          fs.existsSync(refPath),
          `missing ${lang.key} reference for ${parsed.slug}`
        ).toBe(true);
      }
    }

    expect(pairprepCount).toBe(150);
    expect(blind75Count).toBe(75);
    expect(seenOrders.size).toBe(150);
  });
});
