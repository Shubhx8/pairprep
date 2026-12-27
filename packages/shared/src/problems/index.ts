import { z } from "zod";
import {
  PROBLEM_MAX_BANK_COMBINED_TEST_BYTES,
  PROBLEM_MAX_BANK_TESTS,
  PROBLEM_MAX_CUSTOM_TESTS,
  isValidJudgeValue,
  parseJudgeArgsArray,
  type ExecutionMode,
  type JudgeCompareMode,
  type JudgeValueType,
  type ProblemParamMeta,
} from "../judge/index.js";
import {
  ExecutionModeSchema,
  JudgeCompareModeSchema,
  JudgeValueTypeSchema,
  ProblemParamMetaSchema,
} from "../judge/schemas.js";

export {
  PROBLEM_MAX_BANK_COMBINED_TEST_BYTES,
  PROBLEM_MAX_BANK_TESTS,
  PROBLEM_MAX_CUSTOM_TESTS,
};

export const PROBLEM_TITLE_MAX_CHARS = 120;
export const PROBLEM_STATEMENT_MAX_BYTES = 16 * 1024;
export const PROBLEM_CONSTRAINTS_MAX_BYTES = 4 * 1024;
export const PROBLEM_SAMPLE_FIELD_MAX_BYTES = 4 * 1024;
export const PROBLEM_SAMPLE_EXPLANATION_MAX_BYTES = 2 * 1024;
export const PROBLEM_STARTER_CODE_MAX_BYTES = 8 * 1024;
export const PROBLEM_TEST_FIELD_MAX_BYTES = 16 * 1024;
export const PROBLEM_MAX_TOPICS = 5;
export const PROBLEM_MIN_BANK_SAMPLES = 2;
export const PROBLEM_MIN_BANK_TESTS = 6;
export const PROBLEM_MIN_BANK_HIDDEN_TESTS = 3;
export const PROBLEM_MAX_TESTS = PROBLEM_MAX_CUSTOM_TESTS;
export const PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES = 128 * 1024;
export const PROBLEM_MAX_CUSTOM_PER_USER = 20;
export const PROBLEM_MAX_CUSTOM_SAMPLES = 3;
export const PROBLEM_TEST_TIME_LIMIT_MIN_MS = 250;
export const PROBLEM_TEST_TIME_LIMIT_DEFAULT_MS = 2000;
export const PROBLEM_TEST_TIME_LIMIT_MAX_MS = 5000;
export const PROBLEM_QUERY_DEFAULT_LIMIT = 20;
export const PROBLEM_QUERY_MAX_LIMIT = 50;
export const PROBLEM_QUERY_MAX_LEN = 60;

const textEncoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

const utf8BytesWithin = (maxBytes: number) => (value: string) =>
  utf8ByteLength(value) <= maxBytes;

export const PROBLEM_CATEGORY_MAX_CHARS = 48;
export const PROBLEM_MAX_TRACKS = 10;
export const PROBLEM_CATALOG_MAX_ITEMS = 250;
export const PROBLEM_SAVED_MAX_ITEMS = 250;
export const PROBLEM_DEFAULT_CATEGORY = "Core Practice";

export const PROBLEM_ALLOWED_TRACKS = ["pairprep-150", "blind-75"] as const;
export type ProblemTrack = (typeof PROBLEM_ALLOWED_TRACKS)[number];

export const PROBLEM_CANONICAL_CATEGORIES = [
  "Arrays & Hashing",
  "Two Pointers",
  "Sliding Window",
  "Stack",
  "Binary Search",
  "Linked List",
  "Trees",
  "Heap / Priority Queue",
  "Backtracking",
  "Graphs",
  "1-D DP",
  "2-D DP",
  "Greedy",
  "Intervals",
  "Math & Geometry",
  "Bit Manipulation",
  "Core Practice",
] as const;

export const ProblemTrackSchema = z.enum(["pairprep-150", "blind-75"]);

export const ProblemCategorySchema = z
  .string()
  .trim()
  .min(1)
  .max(PROBLEM_CATEGORY_MAX_CHARS);

export const ProblemDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type ProblemDifficulty = z.infer<typeof ProblemDifficultySchema>;

export const ProblemVisibilitySchema = z.enum(["bank", "private"]);
export type ProblemVisibility = z.infer<typeof ProblemVisibilitySchema>;

export const ProblemVisibilityFilterSchema = z.enum(["bank", "mine", "all"]);
export type ProblemVisibilityFilter = z.infer<typeof ProblemVisibilityFilterSchema>;

export const ProblemSlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9-]+$/, "slug must contain only lowercase letters, digits, and hyphens");

export const ProblemTopicSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(
    /^[a-z0-9-]+$/,
    "topic must contain only lowercase letters, digits, and hyphens"
  );

export const ProblemSampleSchema = z
  .object({
    input: z
      .string()
      .max(PROBLEM_SAMPLE_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_SAMPLE_FIELD_MAX_BYTES), {
        message: `sample input exceeds ${PROBLEM_SAMPLE_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    expected: z
      .string()
      .max(PROBLEM_SAMPLE_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_SAMPLE_FIELD_MAX_BYTES), {
        message: `sample expected output exceeds ${PROBLEM_SAMPLE_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    explanation: z
      .string()
      .max(PROBLEM_SAMPLE_EXPLANATION_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_SAMPLE_EXPLANATION_MAX_BYTES), {
        message: `sample explanation exceeds ${PROBLEM_SAMPLE_EXPLANATION_MAX_BYTES} UTF-8 bytes`,
      })
      .optional(),
  })
  .strict();

export type ProblemSample = z.infer<typeof ProblemSampleSchema>;

export const ProblemStarterCodeSchema = z
  .object({
    python: z
      .string()
      .min(1)
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `python starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      }),
    cpp: z
      .string()
      .min(1)
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `cpp starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      }),
    javascript: z
      .string()
      .min(1)
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `javascript starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      }),
  })
  .strict();

export type ProblemStarterCode = z.infer<typeof ProblemStarterCodeSchema>;

export const ProblemTestCaseInputSchema = z
  .object({
    order: z.number().int().min(0),
    input: z
      .string()
      .max(PROBLEM_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_TEST_FIELD_MAX_BYTES), {
        message: `test input exceeds ${PROBLEM_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    expected: z
      .string()
      .max(PROBLEM_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_TEST_FIELD_MAX_BYTES), {
        message: `test expected output exceeds ${PROBLEM_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    isHidden: z.boolean(),
    timeLimitMs: z
      .number()
      .int()
      .min(PROBLEM_TEST_TIME_LIMIT_MIN_MS)
      .max(PROBLEM_TEST_TIME_LIMIT_MAX_MS)
      .default(PROBLEM_TEST_TIME_LIMIT_DEFAULT_MS),
  })
  .strict();

export type ProblemTestCaseInput = z.infer<typeof ProblemTestCaseInputSchema>;

/**
 * Validates static starter bank JSON files in content/problems/bank/*.json.
 * Enforces PB-1 counts, byte limits, unique ordering, and that `samples` match
 * the leading visible (`isHidden: false`) entries in `tests`.
 */
export const ProblemBankFileSchema = z
  .object({
    slug: ProblemSlugSchema,
    title: z.string().trim().min(2).max(PROBLEM_TITLE_MAX_CHARS),
    difficulty: ProblemDifficultySchema,
    topics: z.array(ProblemTopicSchema).min(1).max(PROBLEM_MAX_TOPICS),
    category: ProblemCategorySchema.optional(),
    tracks: z.array(ProblemTrackSchema).max(PROBLEM_MAX_TRACKS).optional(),
    roadmapOrder: z.number().int().min(1).max(10_000).optional(),
    source: z.string().trim().min(1).max(64),
    license: z.string().trim().min(1).max(64),
    statementMd: z
      .string()
      .min(1)
      .max(PROBLEM_STATEMENT_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STATEMENT_MAX_BYTES), {
        message: `statementMd exceeds ${PROBLEM_STATEMENT_MAX_BYTES} UTF-8 bytes`,
      }),
    constraintsMd: z
      .string()
      .min(1)
      .max(PROBLEM_CONSTRAINTS_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_CONSTRAINTS_MAX_BYTES), {
        message: `constraintsMd exceeds ${PROBLEM_CONSTRAINTS_MAX_BYTES} UTF-8 bytes`,
      }),
    samples: z.array(ProblemSampleSchema).min(PROBLEM_MIN_BANK_SAMPLES),
    starterCode: ProblemStarterCodeSchema,
    executionMode: ExecutionModeSchema.default("stdio"),
    entrypoint: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "entrypoint must be a valid identifier")
      .optional(),
    paramMeta: z.array(ProblemParamMetaSchema).min(1).max(10).optional(),
    returnType: JudgeValueTypeSchema.optional(),
    mutateParamIndex: z.number().int().min(0).max(9).optional(),
    compareMode: JudgeCompareModeSchema.default("exact"),
    tests: z
      .array(ProblemTestCaseInputSchema)
      .min(PROBLEM_MIN_BANK_TESTS)
      .max(PROBLEM_MAX_BANK_TESTS),
  })
  .strict()
  .superRefine((data, ctx) => {
    let combinedBytes = 0;
    const seenOrders = new Set<number>();
    for (let i = 0; i < data.tests.length; i++) {
      const t = data.tests[i]!;
      combinedBytes += utf8ByteLength(t.input) + utf8ByteLength(t.expected);
      if (seenOrders.has(t.order)) {
        ctx.addIssue({
          code: "custom",
          path: ["tests", i, "order"],
          message: `Duplicate test order ${t.order}`,
        });
      }
      seenOrders.add(t.order);
    }

    if (combinedBytes > PROBLEM_MAX_BANK_COMBINED_TEST_BYTES) {
      ctx.addIssue({
        code: "custom",
        path: ["tests"],
        message: `Combined bank test input and expected output exceed ${PROBLEM_MAX_BANK_COMBINED_TEST_BYTES} UTF-8 bytes`,
      });
    }

    if (data.executionMode === "function") {
      if (!data.entrypoint) {
        ctx.addIssue({
          code: "custom",
          path: ["entrypoint"],
          message: "entrypoint is required when executionMode is function",
        });
      }
      if (!data.paramMeta || data.paramMeta.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["paramMeta"],
          message: "paramMeta is required when executionMode is function",
        });
      }
      if (!data.returnType) {
        ctx.addIssue({
          code: "custom",
          path: ["returnType"],
          message: "returnType is required when executionMode is function",
        });
      }
      if (data.returnType === "void") {
        if (
          data.mutateParamIndex === undefined ||
          !data.paramMeta ||
          data.mutateParamIndex < 0 ||
          data.mutateParamIndex >= data.paramMeta.length
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["mutateParamIndex"],
            message:
              "mutateParamIndex must reference a valid paramMeta index when returnType is void",
          });
        }
      } else if (data.mutateParamIndex !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["mutateParamIndex"],
          message: "mutateParamIndex is only allowed when returnType is void",
        });
      }

      if (data.paramMeta && data.returnType) {
        const effectiveReturnType =
          data.returnType === "void" && data.mutateParamIndex !== undefined
            ? data.paramMeta[data.mutateParamIndex]?.type
            : data.returnType;
        for (let i = 0; i < data.tests.length; i++) {
          const t = data.tests[i]!;
          const argsCheck = parseJudgeArgsArray(t.input, data.paramMeta);
          if (!argsCheck.ok) {
            ctx.addIssue({
              code: "custom",
              path: ["tests", i, "input"],
              message: argsCheck.error,
            });
          }
          if (effectiveReturnType) {
            let parsedExp: unknown;
            try {
              parsedExp = JSON.parse(t.expected);
            } catch {
              ctx.addIssue({
                code: "custom",
                path: ["tests", i, "expected"],
                message: "Expected output must be valid JSON in function mode",
              });
              continue;
            }
            if (!isValidJudgeValue(parsedExp, effectiveReturnType)) {
              ctx.addIssue({
                code: "custom",
                path: ["tests", i, "expected"],
                message: `Expected output must match type ${effectiveReturnType}`,
              });
            }
          }
        }
      }
    }

    const hiddenCount = data.tests.filter((t) => t.isHidden).length;
    if (hiddenCount < PROBLEM_MIN_BANK_HIDDEN_TESTS) {
      ctx.addIssue({
        code: "custom",
        path: ["tests"],
        message: `Bank problem requires at least ${PROBLEM_MIN_BANK_HIDDEN_TESTS} hidden tests (got ${hiddenCount})`,
      });
    }

    const sorted = [...data.tests].sort((a, b) => a.order - b.order);
    for (let i = 0; i < data.samples.length; i++) {
      const sample = data.samples[i]!;
      const test = sorted[i];
      if (!test) {
        ctx.addIssue({
          code: "custom",
          path: ["samples", i],
          message: `Sample ${i} has no corresponding leading test case`,
        });
        continue;
      }
      if (test.isHidden) {
        ctx.addIssue({
          code: "custom",
          path: ["samples", i],
          message: `Leading test case at order ${test.order} corresponding to sample ${i} must have isHidden: false`,
        });
      }
      if (test.input !== sample.input || test.expected !== sample.expected) {
        ctx.addIssue({
          code: "custom",
          path: ["samples", i],
          message: `Sample ${i} input/expected must match leading visible test at order ${test.order}`,
        });
      }
    }
  });

export type ProblemBankFile = z.infer<typeof ProblemBankFileSchema>;

export const ProblemSummaryDtoSchema = z
  .object({
    id: z.string(),
    slug: ProblemSlugSchema,
    title: z.string(),
    difficulty: ProblemDifficultySchema,
    topics: z.array(ProblemTopicSchema),
    category: ProblemCategorySchema.optional(),
    tracks: z.array(ProblemTrackSchema).optional(),
    roadmapOrder: z.number().int().min(1).max(10_000).optional(),
    testCount: z.number().int().nonnegative(),
    hiddenTestCount: z.number().int().nonnegative(),
    visibility: ProblemVisibilitySchema,
    source: z.string(),
    license: z.string(),
  })
  .strict();

export type ProblemSummaryDto = z.infer<typeof ProblemSummaryDtoSchema>;

export const ProblemCatalogItemSchema = z
  .object({
    id: z.string(),
    slug: ProblemSlugSchema,
    title: z.string(),
    difficulty: ProblemDifficultySchema,
    category: z.string(),
    tracks: z.array(ProblemTrackSchema),
    roadmapOrder: z.number().int().min(1).max(10_000).optional(),
    topics: z.array(ProblemTopicSchema),
    executionMode: ExecutionModeSchema,
    visibility: ProblemVisibilitySchema,
    testCount: z.number().int().nonnegative(),
  })
  .strict();

export type ProblemCatalogItem = z.infer<typeof ProblemCatalogItemSchema>;

export const ProblemCatalogResponseSchema = z
  .object({
    items: z.array(ProblemCatalogItemSchema),
  })
  .strict();

export type ProblemCatalogResponse = z.infer<typeof ProblemCatalogResponseSchema>;

export const ProblemDifficultyFacetBucketSchema = z
  .object({
    total: z.number().int().nonnegative(),
    solved: z.number().int().nonnegative(),
  })
  .strict();

export const ProblemFacetsResponseSchema = z
  .object({
    total: z.number().int().nonnegative(),
    solvedTotal: z.number().int().nonnegative(),
    savedTotal: z.number().int().nonnegative(),
    byDifficulty: z
      .object({
        easy: ProblemDifficultyFacetBucketSchema,
        medium: ProblemDifficultyFacetBucketSchema,
        hard: ProblemDifficultyFacetBucketSchema,
      })
      .strict(),
    byCategory: z.array(
      z
        .object({
          category: z.string(),
          total: z.number().int().nonnegative(),
          solved: z.number().int().nonnegative(),
        })
        .strict()
    ),
    byTopic: z.array(
      z
        .object({
          topic: z.string(),
          count: z.number().int().nonnegative(),
        })
        .strict()
    ),
  })
  .strict();

export type ProblemFacetsResponse = z.infer<typeof ProblemFacetsResponseSchema>;

export const ProblemDetailDtoSchema = z
  .object({
    id: z.string(),
    slug: ProblemSlugSchema,
    title: z.string(),
    statementMd: z.string(),
    constraintsMd: z.string(),
    difficulty: ProblemDifficultySchema,
    topics: z.array(ProblemTopicSchema),
    category: ProblemCategorySchema.optional(),
    tracks: z.array(ProblemTrackSchema).optional(),
    roadmapOrder: z.number().int().min(1).max(10_000).optional(),
    samples: z.array(ProblemSampleSchema),
    starterCode: ProblemStarterCodeSchema,
    executionMode: ExecutionModeSchema.default("stdio"),
    entrypoint: z.string().optional(),
    paramMeta: z.array(ProblemParamMetaSchema).optional(),
    returnType: JudgeValueTypeSchema.optional(),
    mutateParamIndex: z.number().int().min(0).max(9).optional(),
    compareMode: JudgeCompareModeSchema.optional(),
    testCount: z.number().int().nonnegative(),
    hiddenTestCount: z.number().int().nonnegative(),
    visibility: ProblemVisibilitySchema,
    source: z.string(),
    license: z.string(),
  })
  .strict();

export type ProblemDetailDto = z.infer<typeof ProblemDetailDtoSchema>;

export const ProblemListQuerySchema = z
  .object({
    difficulty: ProblemDifficultySchema.optional(),
    topic: ProblemTopicSchema.optional(),
    q: z.string().trim().max(PROBLEM_QUERY_MAX_LEN).optional(),
    visibility: ProblemVisibilityFilterSchema.default("bank"),
    cursor: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "cursor must be a valid 24-hex ObjectId")
      .optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PROBLEM_QUERY_MAX_LIMIT)
      .default(PROBLEM_QUERY_DEFAULT_LIMIT),
  })
  .strict();

export type ProblemListQuery = z.infer<typeof ProblemListQuerySchema>;

export const ProblemListResponseSchema = z
  .object({
    items: z.array(ProblemSummaryDtoSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export type ProblemListResponse = z.infer<typeof ProblemListResponseSchema>;

export const CreateCustomProblemTestSchema = z
  .object({
    input: z
      .string()
      .max(PROBLEM_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_TEST_FIELD_MAX_BYTES), {
        message: `test input exceeds ${PROBLEM_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    expected: z
      .string()
      .max(PROBLEM_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_TEST_FIELD_MAX_BYTES), {
        message: `test expected output exceeds ${PROBLEM_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    isHidden: z.boolean(),
    timeLimitMs: z
      .number()
      .int()
      .min(PROBLEM_TEST_TIME_LIMIT_MIN_MS)
      .max(PROBLEM_TEST_TIME_LIMIT_MAX_MS)
      .default(PROBLEM_TEST_TIME_LIMIT_DEFAULT_MS),
  })
  .strict();

export type CreateCustomProblemTest = z.infer<typeof CreateCustomProblemTestSchema>;

export const CreateCustomProblemStarterCodeSchema = z
  .object({
    python: z
      .string()
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `python starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      })
      .optional(),
    cpp: z
      .string()
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `cpp starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      })
      .optional(),
    javascript: z
      .string()
      .max(PROBLEM_STARTER_CODE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STARTER_CODE_MAX_BYTES), {
        message: `javascript starter code exceeds ${PROBLEM_STARTER_CODE_MAX_BYTES} UTF-8 bytes`,
      })
      .optional(),
  })
  .strict();

export const CreateCustomProblemRequestSchema = z
  .object({
    title: z.string().trim().min(3).max(PROBLEM_TITLE_MAX_CHARS),
    statementMd: z
      .string()
      .trim()
      .min(1)
      .max(PROBLEM_STATEMENT_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_STATEMENT_MAX_BYTES), {
        message: `statementMd exceeds ${PROBLEM_STATEMENT_MAX_BYTES} UTF-8 bytes`,
      }),
    constraintsMd: z
      .string()
      .max(PROBLEM_CONSTRAINTS_MAX_BYTES * 2)
      .refine(utf8BytesWithin(PROBLEM_CONSTRAINTS_MAX_BYTES), {
        message: `constraintsMd exceeds ${PROBLEM_CONSTRAINTS_MAX_BYTES} UTF-8 bytes`,
      })
      .default(""),
    difficulty: ProblemDifficultySchema,
    topics: z
      .array(ProblemTopicSchema)
      .min(1)
      .max(PROBLEM_MAX_TOPICS)
      .default(["custom"]),
    starterCode: CreateCustomProblemStarterCodeSchema.optional(),
    tests: z.array(CreateCustomProblemTestSchema).min(1).max(PROBLEM_MAX_TESTS),
  })
  .strict()
  .superRefine((data, ctx) => {
    let combinedBytes = 0;
    let visibleCount = 0;
    for (let i = 0; i < data.tests.length; i++) {
      const t = data.tests[i]!;
      combinedBytes += utf8ByteLength(t.input) + utf8ByteLength(t.expected);
      if (!t.isHidden) {
        visibleCount++;
        if (visibleCount <= PROBLEM_MAX_CUSTOM_SAMPLES) {
          if (utf8ByteLength(t.input) > PROBLEM_SAMPLE_FIELD_MAX_BYTES) {
            ctx.addIssue({
              code: "custom",
              path: ["tests", i, "input"],
              message: `visible sample input exceeds ${PROBLEM_SAMPLE_FIELD_MAX_BYTES} UTF-8 bytes`,
            });
          }
          if (utf8ByteLength(t.expected) > PROBLEM_SAMPLE_FIELD_MAX_BYTES) {
            ctx.addIssue({
              code: "custom",
              path: ["tests", i, "expected"],
              message: `visible sample expected output exceeds ${PROBLEM_SAMPLE_FIELD_MAX_BYTES} UTF-8 bytes`,
            });
          }
        }
      }
    }

    if (visibleCount < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["tests"],
        message: "At least 1 visible sample test (isHidden: false) is required",
      });
    }

    if (combinedBytes > PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES) {
      ctx.addIssue({
        code: "custom",
        path: ["tests"],
        message: `Combined test input and expected output exceed ${PROBLEM_MAX_CUSTOM_COMBINED_TEST_BYTES} UTF-8 bytes`,
      });
    }
  });

export type CreateCustomProblemRequest = z.infer<typeof CreateCustomProblemRequestSchema>;

export const UpdateRoomProblemRequestSchema = z
  .object({
    problemId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "problemId must be a valid 24-hex ObjectId")
      .nullable(),
  })
  .strict();

export type UpdateRoomProblemRequest = z.infer<typeof UpdateRoomProblemRequestSchema>;

/**
 * Canonical judge output normalization shared by T18 validation and T19 judging.
 * - Normalizes CRLF/CR line endings to LF.
 * - Trims trailing spaces/tabs on every line.
 * - Trims trailing blank lines at the end of output.
 * Preserves case, leading indentation, and internal whitespace.
 */
export function normalizeJudgeOutput(raw: string): string {
  const lf = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = lf.split("\n").map((line) => line.replace(/[ \t]+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.join("\n");
}

/**
 * Escapes all regular expression metacharacters so user search queries can never
 * trigger invalid regex syntax or ReDoS backtracking in MongoDB $regex filters.
 */
export function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface ProblemDocLike {
  id?: string;
  _id?: unknown;
  slug: string;
  title: string;
  statementMd?: string;
  constraintsMd?: string;
  difficulty: ProblemDifficulty;
  topics: string[];
  category?: string;
  tracks?: string[];
  roadmapOrder?: number;
  samples?: ProblemSample[];
  starterCode?: ProblemStarterCode;
  executionMode?: ExecutionMode;
  entrypoint?: string;
  paramMeta?: ProblemParamMeta[];
  returnType?: JudgeValueType;
  mutateParamIndex?: number;
  compareMode?: JudgeCompareMode;
  testCount: number;
  hiddenTestCount: number;
  visibility: ProblemVisibility;
  source: string;
  license: string;
}

/**
 * Strict allowlist DTO mapper for list responses.
 * Drops ownerId, tests, hiddenTests, referenceSolutions, and statement body.
 */
export function toProblemSummaryDto(doc: ProblemDocLike): ProblemSummaryDto {
  const id = doc.id ? String(doc.id) : String(doc._id ?? "");
  return ProblemSummaryDtoSchema.parse({
    id,
    slug: doc.slug,
    title: doc.title,
    difficulty: doc.difficulty,
    topics: [...doc.topics],
    ...(doc.category !== undefined ? { category: doc.category } : {}),
    ...(doc.tracks !== undefined ? { tracks: [...doc.tracks] } : {}),
    ...(doc.roadmapOrder !== undefined ? { roadmapOrder: doc.roadmapOrder } : {}),
    testCount: doc.testCount,
    hiddenTestCount: doc.hiddenTestCount,
    visibility: doc.visibility,
    source: doc.source,
    license: doc.license,
  });
}

/**
 * Strict allowlist DTO mapper for single-problem detail responses.
 * Drops ownerId, tests, hiddenTests, and referenceSolutions.
 */
export function toProblemDetailDto(doc: ProblemDocLike): ProblemDetailDto {
  const id = doc.id ? String(doc.id) : String(doc._id ?? "");
  return ProblemDetailDtoSchema.parse({
    id,
    slug: doc.slug,
    title: doc.title,
    statementMd: doc.statementMd ?? "",
    constraintsMd: doc.constraintsMd ?? "",
    difficulty: doc.difficulty,
    topics: [...doc.topics],
    ...(doc.category !== undefined ? { category: doc.category } : {}),
    ...(doc.tracks !== undefined ? { tracks: [...doc.tracks] } : {}),
    ...(doc.roadmapOrder !== undefined ? { roadmapOrder: doc.roadmapOrder } : {}),
    samples: (doc.samples ?? []).map((s) => ({
      input: s.input,
      expected: s.expected,
      ...(s.explanation !== undefined ? { explanation: s.explanation } : {}),
    })),
    starterCode: {
      python: doc.starterCode?.python ?? "",
      cpp: doc.starterCode?.cpp ?? "",
      javascript: doc.starterCode?.javascript ?? "",
    },
    executionMode: doc.executionMode ?? "stdio",
    ...(doc.entrypoint !== undefined ? { entrypoint: doc.entrypoint } : {}),
    ...(doc.paramMeta !== undefined
      ? { paramMeta: doc.paramMeta.map((p) => ({ name: p.name, type: p.type })) }
      : {}),
    ...(doc.returnType !== undefined ? { returnType: doc.returnType } : {}),
    ...(doc.mutateParamIndex !== undefined
      ? { mutateParamIndex: doc.mutateParamIndex }
      : {}),
    ...(doc.compareMode !== undefined ? { compareMode: doc.compareMode } : {}),
    testCount: doc.testCount,
    hiddenTestCount: doc.hiddenTestCount,
    visibility: doc.visibility,
    source: doc.source,
    license: doc.license,
  });
}
