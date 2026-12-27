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

describe("Problem bank static integrity (zero-DB fast gate)", () => {
  it("validates every bank JSON, unique slugs/titles, sample alignment, test byte caps, and 3-language ref files", () => {
    const files = fs
      .readdirSync(bankDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(files.length).toBeGreaterThanOrEqual(11);

    const seenSlugs = new Set<string>();
    const seenTitles = new Set<string>();

    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
      const parsed = ProblemBankFileSchema.parse(raw);

      expect(seenSlugs.has(parsed.slug), `duplicate slug ${parsed.slug}`).toBe(false);
      seenSlugs.add(parsed.slug);

      const normTitle = parsed.title.trim().toLowerCase().replace(/\s+/g, " ");
      expect(seenTitles.has(normTitle), `duplicate title ${parsed.title}`).toBe(false);
      seenTitles.add(normTitle);

      const combinedBytes = parsed.tests.reduce(
        (acc, t) => acc + utf8ByteLength(t.input) + utf8ByteLength(t.expected),
        0
      );
      expect(combinedBytes).toBeLessThanOrEqual(PROBLEM_MAX_BANK_COMBINED_TEST_BYTES);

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
  });
});
