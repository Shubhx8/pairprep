import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  PROBLEM_MIN_BANK_HIDDEN_TESTS,
  PROBLEM_MIN_BANK_SAMPLES,
  PROBLEM_MIN_BANK_TESTS,
  PROBLEM_TEST_FIELD_MAX_BYTES,
  ProblemBankFileSchema,
  ProblemListQuerySchema,
  escapeRegexLiteral,
  normalizeJudgeOutput,
  toProblemDetailDto,
  toProblemSummaryDto,
  utf8ByteLength,
} from "../problems/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const bankDir = path.join(repoRoot, "content", "problems", "bank");

describe("problem bank shared schemas & helpers (T18)", () => {
  describe("normalizeJudgeOutput", () => {
    it("normalizes CRLF/CR, trims trailing line spaces and trailing blank lines", () => {
      expect(normalizeJudgeOutput("0 1   \r\n2 3\t \r\n\r\n")).toBe("0 1\n2 3");
    });

    it("preserves case, leading indentation, and internal spacing", () => {
      expect(normalizeJudgeOutput("  AbC   dEf  \n\n  x\t\n")).toBe("  AbC   dEf\n\n  x");
    });

    it("returns empty string for whitespace/newline-only outputs", () => {
      expect(normalizeJudgeOutput("")).toBe("");
      expect(normalizeJudgeOutput("   \r\n\t\n")).toBe("");
    });
  });

  describe("escapeRegexLiteral", () => {
    it("escapes all regex metacharacters safely", () => {
      const hostile = "(a+)+$ .*?^${}()|[]\\";
      const escaped = escapeRegexLiteral(hostile);
      const re = new RegExp(escaped, "i");
      expect(re.test(hostile)).toBe(true);
      expect(re.test("aaaaaa")).toBe(false);
    });
  });

  describe("DTO strict allowlist stripping (INT-5)", () => {
    const rawDoc = {
      id: "507f1f77bcf86cd799439011",
      slug: "demo-problem",
      title: "Demo",
      statementMd: "Statement",
      constraintsMd: "Constraints",
      difficulty: "easy" as const,
      topics: ["arrays"],
      samples: [{ input: "1\n", expected: "1\n" }],
      starterCode: { python: "print(1)", cpp: "int main(){}", javascript: "1" },
      testCount: 7,
      hiddenTestCount: 5,
      visibility: "bank" as const,
      source: "pairprep-original-mit",
      license: "MIT",
      ownerId: "secret-owner-id",
      tests: [{ input: "CANARY_SECRET", expected: "CANARY_OUT", isHidden: true }],
      hiddenTests: ["CANARY_SECRET"],
      referenceSolutions: { python: "print('secret')" },
    };

    it("toProblemSummaryDto strips ownerId, statement, tests, hiddenTests, and referenceSolutions", () => {
      const dto = toProblemSummaryDto(rawDoc);
      expect(Object.keys(dto).sort()).toEqual([
        "difficulty",
        "hiddenTestCount",
        "id",
        "license",
        "slug",
        "source",
        "testCount",
        "title",
        "topics",
        "visibility",
      ]);
      expect(JSON.stringify(dto)).not.toContain("CANARY_SECRET");
      expect(JSON.stringify(dto)).not.toContain("secret-owner-id");
    });

    it("toProblemDetailDto strips ownerId, tests, hiddenTests, and referenceSolutions", () => {
      const dto = toProblemDetailDto(rawDoc);
      const serialized = JSON.stringify(dto);
      expect(serialized).not.toContain("CANARY_SECRET");
      expect(serialized).not.toContain("secret-owner-id");
      expect(serialized).not.toContain("referenceSolutions");
      expect(dto.samples).toHaveLength(1);
    });
  });

  describe("ProblemListQuerySchema", () => {
    it("rejects unknown query keys via .strict()", () => {
      const res = ProblemListQuerySchema.safeParse({
        difficulty: "easy",
        includeHidden: "true",
      });
      expect(res.success).toBe(false);
    });

    it("coerces valid limit and applies default visibility=bank", () => {
      const res = ProblemListQuerySchema.parse({ limit: "15" });
      expect(res.limit).toBe(15);
      expect(res.visibility).toBe("bank");
    });
  });

  describe("ProblemBankFileSchema validation", () => {
    const validBase = {
      slug: "sample-check",
      title: "Sample Check",
      difficulty: "easy",
      topics: ["arrays"],
      source: "pairprep-original-mit",
      license: "MIT",
      statementMd: "Statement",
      constraintsMd: "Constraints",
      samples: [
        { input: "1\n", expected: "1\n" },
        { input: "2\n", expected: "2\n" },
      ],
      starterCode: { python: "pass", cpp: "int main(){}", javascript: "0;" },
      tests: [
        { order: 0, input: "1\n", expected: "1\n", isHidden: false, timeLimitMs: 2000 },
        { order: 1, input: "2\n", expected: "2\n", isHidden: false, timeLimitMs: 2000 },
        { order: 2, input: "3\n", expected: "3\n", isHidden: true, timeLimitMs: 2000 },
        { order: 3, input: "4\n", expected: "4\n", isHidden: true, timeLimitMs: 2000 },
        { order: 4, input: "5\n", expected: "5\n", isHidden: true, timeLimitMs: 2000 },
        { order: 5, input: "6\n", expected: "6\n", isHidden: true, timeLimitMs: 2000 },
      ],
    };

    it("rejects mismatched leading visible test vs sample", () => {
      const bad = {
        ...validBase,
        tests: validBase.tests.map((t, idx) =>
          idx === 0 ? { ...t, expected: "999\n" } : t
        ),
      };
      expect(ProblemBankFileSchema.safeParse(bad).success).toBe(false);
    });

    it("rejects fewer than 3 hidden tests or duplicate orders", () => {
      const tooFewHidden = {
        ...validBase,
        tests: validBase.tests.map((t, idx) =>
          idx <= 3 ? { ...t, isHidden: false } : t
        ),
      };
      expect(ProblemBankFileSchema.safeParse(tooFewHidden).success).toBe(false);

      const dupOrder = {
        ...validBase,
        tests: validBase.tests.map((t, idx) => (idx === 5 ? { ...t, order: 4 } : t)),
      };
      expect(ProblemBankFileSchema.safeParse(dupOrder).success).toBe(false);
    });

    it("validates all 8 real starter bank JSON files in content/problems/bank/", () => {
      const files = fs
        .readdirSync(bankDir)
        .filter((f) => f.endsWith(".json"))
        .sort();
      expect(files.length).toBeGreaterThanOrEqual(8);

      const slugs = new Set<string>();
      for (const file of files) {
        const raw = JSON.parse(fs.readFileSync(path.join(bankDir, file), "utf8"));
        const parsed = ProblemBankFileSchema.parse(raw);
        expect(slugs.has(parsed.slug)).toBe(false);
        slugs.add(parsed.slug);
        expect(parsed.samples.length).toBeGreaterThanOrEqual(PROBLEM_MIN_BANK_SAMPLES);
        expect(parsed.tests.length).toBeGreaterThanOrEqual(PROBLEM_MIN_BANK_TESTS);
        expect(parsed.tests.filter((t) => t.isHidden).length).toBeGreaterThanOrEqual(
          PROBLEM_MIN_BANK_HIDDEN_TESTS
        );
        for (const t of parsed.tests) {
          expect(utf8ByteLength(t.input)).toBeLessThanOrEqual(
            PROBLEM_TEST_FIELD_MAX_BYTES
          );
          expect(utf8ByteLength(t.expected)).toBeLessThanOrEqual(
            PROBLEM_TEST_FIELD_MAX_BYTES
          );
        }
      }
    });
  });
});
