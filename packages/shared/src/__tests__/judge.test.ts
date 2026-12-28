import { describe, it, expect } from "vitest";
import {
  PROBLEM_MAX_BANK_TESTS,
  PROBLEM_MAX_CUSTOM_TESTS,
  compareJudgeValues,
  formatSampleInputForDisplay,
  isValidJudgeValue,
  parseJudgeArgsArray,
} from "../judge/index.js";
import {
  CreateCustomProblemRequestSchema,
  ProblemBankFileSchema,
} from "../problems/index.js";

describe("T22a @pairprep/shared/judge", () => {
  it("supports all 5 compareMode modes deterministically", () => {
    expect(compareJudgeValues([0, 1], [0, 1], "exact")).toBe(true);
    expect(compareJudgeValues([1, 0], [0, 1], "exact")).toBe(false);
    expect(compareJudgeValues([1, 0], [0, 1], "unordered_array")).toBe(true);
    expect(compareJudgeValues([1, 1], [1, 2], "unordered_array")).toBe(false);

    // unordered_outer_array: outer order ignored, inner tuple order strictly preserved, multiset
    expect(
      compareJudgeValues(
        [
          [3, 4],
          [1, 2],
        ],
        [
          [1, 2],
          [3, 4],
        ],
        "unordered_outer_array"
      )
    ).toBe(true);
    expect(
      compareJudgeValues(
        [["a", "b"], ["aa"]],
        [["aa"], ["a", "b"]],
        "unordered_outer_array"
      )
    ).toBe(true);
    expect(
      compareJudgeValues(
        [
          [2, 1],
          [3, 4],
        ],
        [
          [1, 2],
          [3, 4],
        ],
        "unordered_outer_array"
      )
    ).toBe(false);
    expect(compareJudgeValues([[3, 2, 1]], [[1, 2, 3]], "unordered_outer_array")).toBe(
      false
    );
    expect(compareJudgeValues([["b", "a"]], [["a", "b"]], "unordered_outer_array")).toBe(
      false
    );
    // Duplicate multiplicity must match (multiset, not set)
    expect(
      compareJudgeValues(
        [
          [1, 2],
          [1, 2],
          [3, 4],
        ],
        [
          [1, 2],
          [3, 4],
          [3, 4],
        ],
        "unordered_outer_array"
      )
    ).toBe(false);

    // unordered_nested_array: both outer and inner reordering allowed (sets-of-sets)
    expect(
      compareJudgeValues(
        [
          [2, 1],
          [4, 3],
        ],
        [
          [3, 4],
          [1, 2],
        ],
        "unordered_nested_array"
      )
    ).toBe(true);
    expect(
      compareJudgeValues(
        [["bat"], ["tea", "eat"]],
        [["eat", "tea"], ["bat"]],
        "unordered_nested_array"
      )
    ).toBe(true);

    expect(compareJudgeValues(3.141592, 3.14159, "float_1e5")).toBe(true);
    expect(compareJudgeValues(3.15, 3.14159, "float_1e5")).toBe(false);
  });

  it("validates all DSA parameter/return types including char[][], ListNode, TreeNode, and void", () => {
    expect(isValidJudgeValue(42, "int")).toBe(true);
    expect(isValidJudgeValue(3_000_000_000, "int")).toBe(false);
    expect(isValidJudgeValue(3_000_000_000, "long")).toBe(true);
    expect(isValidJudgeValue(1.5, "double")).toBe(true);
    expect(isValidJudgeValue(Number.NaN, "double")).toBe(false);
    expect(isValidJudgeValue(true, "bool")).toBe(true);
    expect(isValidJudgeValue([["X", "O"]], "char[][]")).toBe(true);
    expect(isValidJudgeValue([["XX"]], "char[][]")).toBe(false);
    expect(isValidJudgeValue([1, 2, 3], "ListNode")).toBe(true);
    expect(isValidJudgeValue([1, null, 2], "TreeNode")).toBe(true);
    expect(isValidJudgeValue(null, "void")).toBe(true);
  });

  it("parses and formats parameter arrays cleanly", () => {
    const meta = [
      { name: "nums", type: "int[]" as const },
      { name: "target", type: "int" as const },
    ];
    expect(parseJudgeArgsArray("[[2,7,11,15],9]", meta)).toEqual({
      ok: true,
      args: [[2, 7, 11, 15], 9],
    });
    expect(parseJudgeArgsArray('[[2,7],"bad"]', meta).ok).toBe(false);
    expect(parseJudgeArgsArray("not-json", meta).ok).toBe(false);
    expect(formatSampleInputForDisplay("[[2,7,11,15],9]", meta)).toEqual([
      { name: "nums", type: "int[]", value: "[2,7,11,15]" },
      { name: "target", type: "int", value: "9" },
    ]);
  });

  it("lifts bank cap to 150 while keeping PB-4 custom cap at 25 and enforces void+mutateParamIndex", () => {
    expect(PROBLEM_MAX_BANK_TESTS).toBe(150);
    expect(PROBLEM_MAX_CUSTOM_TESTS).toBe(25);

    const baseTests = Array.from({ length: 6 }, (_, order) => ({
      order,
      input: JSON.stringify([["a", "b"]]),
      expected: JSON.stringify(["b", "a"]),
      isHidden: order >= 2,
      timeLimitMs: 1000,
    }));

    const validVoid = ProblemBankFileSchema.safeParse({
      slug: "void-test",
      title: "Void Mutate Test",
      difficulty: "easy",
      topics: ["arrays"],
      source: "test",
      license: "MIT",
      statementMd: "Reverse in place",
      constraintsMd: "- 1 <= n <= 100",
      executionMode: "function",
      entrypoint: "reverse",
      paramMeta: [{ name: "arr", type: "string[]" }],
      returnType: "void",
      mutateParamIndex: 0,
      compareMode: "exact",
      samples: baseTests.slice(0, 2).map((t) => ({
        input: t.input,
        expected: t.expected,
      })),
      starterCode: { python: "x", cpp: "x", javascript: "x" },
      tests: baseTests,
    });
    expect(validVoid.success).toBe(true);

    const invalidVoidNoIndex = ProblemBankFileSchema.safeParse({
      slug: "void-bad",
      title: "Void Bad",
      difficulty: "easy",
      topics: ["arrays"],
      source: "test",
      license: "MIT",
      statementMd: "Reverse",
      constraintsMd: "",
      executionMode: "function",
      entrypoint: "reverse",
      paramMeta: [{ name: "arr", type: "string[]" }],
      returnType: "void",
      samples: baseTests.slice(0, 2).map((t) => ({
        input: t.input,
        expected: t.expected,
      })),
      starterCode: { python: "x", cpp: "x", javascript: "x" },
      tests: baseTests,
    });
    expect(invalidVoidNoIndex.success).toBe(false);

    const custom26 = CreateCustomProblemRequestSchema.safeParse({
      title: "Too many tests",
      statementMd: "Prompt",
      difficulty: "easy",
      tests: Array.from({ length: 26 }, () => ({
        input: "1",
        expected: "1",
        isHidden: false,
      })),
    });
    expect(custom26.success).toBe(false);
  });
});
