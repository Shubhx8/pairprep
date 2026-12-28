/**
 * Server- and test-only Zod schemas for function-mode judge & run-samples (T22a).
 * NEVER import this file from `apps/web` — use zero-Zod `@pairprep/shared/judge` instead.
 */
import { z } from "zod";
import {
  ExecutionLanguageSchema,
  RUN_SOURCE_MAX_BYTES,
  RunByDtoSchema,
} from "../runs/index.js";
import { SAMPLE_RUN_FIELD_MAX_BYTES, SAMPLE_RUN_MAX_CASES } from "./index.js";

const textEncoder = new TextEncoder();
const utf8BytesWithin = (maxBytes: number) => (value: string) =>
  textEncoder.encode(value).length <= maxBytes;

export const ExecutionModeSchema = z.enum(["stdio", "function"]);

export const JudgeParamValueTypeSchema = z.enum([
  "int",
  "long",
  "double",
  "bool",
  "string",
  "int[]",
  "string[]",
  "string[][]",
  "int[][]",
  "char[][]",
  "ListNode",
  "TreeNode",
]);

export const JudgeValueTypeSchema = z.enum([
  "int",
  "long",
  "double",
  "bool",
  "string",
  "int[]",
  "string[]",
  "string[][]",
  "int[][]",
  "char[][]",
  "ListNode",
  "TreeNode",
  "void",
]);

export const JudgeCompareModeSchema = z.enum([
  "exact",
  "unordered_array",
  "unordered_outer_array",
  "unordered_nested_array",
  "float_1e5",
]);

export const ProblemParamMetaSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "param name must be a valid identifier"),
    type: JudgeParamValueTypeSchema,
  })
  .strict();

export const SampleRunVerdictSchema = z.enum([
  "Accepted",
  "Wrong Answer",
  "Executed",
  "Compile Error",
  "Runtime Error",
  "Time Limit",
  "Memory Limit",
  "Output Limit",
  "Internal Error",
]);

export const SampleRunStatusSchema = z.enum(["queued", "running", "finished"]);

export const SampleRunCaseInputSchema = z
  .object({
    caseIndex: z
      .number()
      .int()
      .min(0)
      .max(SAMPLE_RUN_MAX_CASES - 1),
    input: z
      .string()
      .min(1)
      .max(SAMPLE_RUN_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(SAMPLE_RUN_FIELD_MAX_BYTES), {
        message: `case input exceeds ${SAMPLE_RUN_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    isCustom: z.boolean().optional(),
  })
  .strict();

export const SampleRunRequestBodySchema = z
  .object({
    language: ExecutionLanguageSchema,
    source: z
      .string()
      .min(1, "source cannot be empty")
      .max(RUN_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(RUN_SOURCE_MAX_BYTES), {
        message: `source exceeds ${RUN_SOURCE_MAX_BYTES} UTF-8 bytes`,
      }),
    cases: z
      .array(SampleRunCaseInputSchema)
      .min(1, "At least 1 test case is required")
      .max(SAMPLE_RUN_MAX_CASES),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<number>();
    for (let i = 0; i < data.cases.length; i++) {
      const idx = data.cases[i]!.caseIndex;
      if (seen.has(idx)) {
        ctx.addIssue({
          code: "custom",
          path: ["cases", i, "caseIndex"],
          message: `Duplicate caseIndex ${idx}`,
        });
      }
      seen.add(idx);
    }
  });

export type SampleRunRequestBody = z.infer<typeof SampleRunRequestBodySchema>;

export const SampleRunEnqueueResponseSchema = z
  .object({
    sampleRunId: z.string(),
    status: z.literal("queued"),
    queuePosition: z.number().int().min(1),
  })
  .strict();

export const SampleRunCaseResultSchema = z
  .object({
    caseIndex: z.number().int().min(0),
    isCustom: z.boolean(),
    verdict: SampleRunVerdictSchema,
    input: z.string(),
    expected: z.string().nullable(),
    actual: z.string(),
    userStdout: z.string(),
    stdoutTruncated: z.boolean(),
    stderr: z.string(),
    timeMs: z.number().nonnegative(),
  })
  .strict();

export const SampleRunRecordDtoSchema = z
  .object({
    sampleRunId: z.string(),
    roomId: z.string(),
    problemId: z.string(),
    status: SampleRunStatusSchema,
    queuePosition: z.number().int().min(1).nullable(),
    language: ExecutionLanguageSchema,
    verdictSummary: SampleRunVerdictSchema.nullable(),
    passedCases: z.number().int().nonnegative(),
    comparableCases: z.number().int().nonnegative(),
    totalCases: z.number().int().nonnegative(),
    compileStderr: z.string().nullable(),
    totalDurationMs: z.number().nonnegative().nullable(),
    compileDurationMs: z.number().nonnegative().optional(),
    runBy: RunByDtoSchema,
    cases: z.array(SampleRunCaseResultSchema),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
  })
  .strict();
