import { z } from "zod";
import { JUDGE_WRAPPED_SOURCE_MAX_BYTES } from "../judge/index.js";
import { JudgeCompareModeSchema } from "../judge/schemas.js";
import {
  PROBLEM_MAX_BANK_TESTS,
  PROBLEM_TEST_FIELD_MAX_BYTES,
  PROBLEM_TEST_TIME_LIMIT_MAX_MS,
  PROBLEM_TEST_TIME_LIMIT_MIN_MS,
  utf8ByteLength,
} from "../problems/index.js";
import {
  ExecutionLanguageSchema,
  RUN_SOURCE_MAX_BYTES,
  RunByDtoSchema,
  stripAnsiAndControl,
  truncateUtf8ToBytes,
} from "../runs/index.js";

export const JUDGE_MAX_TESTS = PROBLEM_MAX_BANK_TESTS;
export const JUDGE_SOURCE_MAX_BYTES = RUN_SOURCE_MAX_BYTES;
export const JUDGE_TEST_FIELD_MAX_BYTES = PROBLEM_TEST_FIELD_MAX_BYTES;
export const JUDGE_COMPILE_STDERR_MAX_BYTES = 8 * 1024;
export const JUDGE_DETAIL_FIELD_MAX_BYTES = 4 * 1024;
export const JUDGE_HIDDEN_DETAILS_TOTAL_MAX_BYTES = 64 * 1024;
export const JUDGE_BATCH_WALL_TIME_MS = 25_000;
export const JUDGE_CLI_BATCH_WALL_TIME_MS = 120_000;
export const JUDGE_HTTP_TIMEOUT_MS = 35_000;
export const JUDGE_RUNNER_MAX_BODY_BYTES = 1_572_864; // 1.5 MiB for POST /judge only
export const JUDGED_BY_VERSION = "runner-per-test-v1" as const;

export const SUBMIT_EVENT_NAMES = {
  QUEUED: "submit:queued",
  STARTED: "submit:started",
  RESULT: "submit:result",
} as const;

export const JudgeTestVerdictSchema = z.enum([
  "Accepted",
  "Wrong Answer",
  "Compile Error",
  "Runtime Error",
  "Time Limit",
  "Memory Limit",
  "Output Limit",
  "Internal Error",
]);
export type JudgeTestVerdict = z.infer<typeof JudgeTestVerdictSchema>;

export const SubmissionVerdictSummarySchema = JudgeTestVerdictSchema;
export type SubmissionVerdictSummary = JudgeTestVerdict;

export const SubmissionStatusSchema = z.enum(["queued", "running", "finished"]);
export type SubmissionStatus = z.infer<typeof SubmissionStatusSchema>;

export const FATAL_JUDGE_VERDICTS: ReadonlySet<JudgeTestVerdict> = new Set([
  "Time Limit",
  "Memory Limit",
  "Output Limit",
  "Internal Error",
]);

export const JUDGE_VERDICT_EXPLANATIONS: Readonly<Record<JudgeTestVerdict, string>> =
  Object.freeze({
    Accepted: "Your program passed all evaluated test cases within the limits.",
    "Wrong Answer":
      "Your program finished cleanly, but its output did not match the expected output.",
    "Compile Error":
      "Your C++20 code failed to compile. Check the compiler error and line numbers.",
    "Runtime Error":
      "Your program crashed or exited with a non-zero status code during execution.",
    "Time Limit": "Your program exceeded the allowed execution time limit.",
    "Memory Limit":
      "Your program exceeded the 128 MB sandbox memory limit and was stopped.",
    "Output Limit": "Your program exceeded the 1 MB combined stdout/stderr output cap.",
    "Internal Error":
      "The judge encountered an internal error. This does not count against you; please retry.",
  });

/**
 * Resolves batch verdict summary deterministically:
 * 1. Any Compile Error -> Compile Error
 * 2. Any Internal Error -> Internal Error (never counts against candidate, PRD §14.3)
 * 3. First non-Accepted verdict in execution order
 * 4. If batch ceiling halted before remaining tests ran -> Time Limit
 * 5. Otherwise -> Accepted
 */
export function resolveSubmissionSummaryVerdict(
  verdicts: readonly JudgeTestVerdict[],
  options: { hitBatchCeiling?: boolean; expectedTotalTests?: number } = {}
): JudgeTestVerdict {
  if (verdicts.includes("Compile Error")) {
    return "Compile Error";
  }
  if (verdicts.includes("Internal Error")) {
    return "Internal Error";
  }
  for (const v of verdicts) {
    if (v !== "Accepted") {
      return v;
    }
  }
  if (
    verdicts.length === 0 ||
    (options.expectedTotalTests !== undefined &&
      verdicts.length < options.expectedTotalTests)
  ) {
    return options.hitBatchCeiling === true ? "Time Limit" : "Internal Error";
  }
  if (options.hitBatchCeiling === true) {
    return "Time Limit";
  }
  return "Accepted";
}

const utf8BytesWithin = (maxBytes: number) => (value: string) =>
  utf8ByteLength(value) <= maxBytes;

// ============================================================================
// Internal Runner POST /judge Contract
// ============================================================================

export const RunnerJudgeTestInputSchema = z
  .object({
    index: z.number().int().min(0),
    timeLimitMs: z
      .number()
      .int()
      .min(PROBLEM_TEST_TIME_LIMIT_MIN_MS)
      .max(PROBLEM_TEST_TIME_LIMIT_MAX_MS),
    input: z
      .string()
      .max(JUDGE_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(JUDGE_TEST_FIELD_MAX_BYTES), {
        message: `test input exceeds ${JUDGE_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      }),
    expected: z
      .string()
      .max(JUDGE_TEST_FIELD_MAX_BYTES * 2)
      .refine(utf8BytesWithin(JUDGE_TEST_FIELD_MAX_BYTES), {
        message: `test expected output exceeds ${JUDGE_TEST_FIELD_MAX_BYTES} UTF-8 bytes`,
      })
      .nullable(),
  })
  .strict();

export type RunnerJudgeTestInput = z.infer<typeof RunnerJudgeTestInputSchema>;

export const RunnerJudgeRequestSchema = z
  .object({
    runId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, "runId contains invalid characters"),
    language: ExecutionLanguageSchema,
    source: z
      .string()
      .min(1, "source cannot be empty")
      .max(JUDGE_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(JUDGE_SOURCE_MAX_BYTES), {
        message: `source exceeds ${JUDGE_SOURCE_MAX_BYTES} UTF-8 bytes`,
      }),
    batchMode: z.enum(["per_test", "single_container"]).default("per_test"),
    wrappedSource: z
      .string()
      .min(1)
      .max(JUDGE_WRAPPED_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(JUDGE_WRAPPED_SOURCE_MAX_BYTES), {
        message: `wrappedSource exceeds ${JUDGE_WRAPPED_SOURCE_MAX_BYTES} UTF-8 bytes`,
      })
      .optional(),
    driverNonce: z
      .string()
      .regex(/^[a-f0-9]{16,64}$/, "driverNonce must be 16-64 lowercase hex chars")
      .optional(),
    compareMode: JudgeCompareModeSchema.default("exact"),
    userLineOffset: z.number().int().min(0).optional(),
    userEndLine: z.number().int().min(1).optional(),
    stopOnFirstFatal: z.boolean().default(true),
    batchWallTimeMs: z
      .number()
      .int()
      .min(1_000)
      .max(JUDGE_BATCH_WALL_TIME_MS)
      .default(JUDGE_BATCH_WALL_TIME_MS),
    tests: z.array(RunnerJudgeTestInputSchema).min(1).max(JUDGE_MAX_TESTS),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.batchMode === "single_container") {
      if (!data.wrappedSource) {
        ctx.addIssue({
          code: "custom",
          path: ["wrappedSource"],
          message: "wrappedSource is required when batchMode is single_container",
        });
      }
      if (!data.driverNonce) {
        ctx.addIssue({
          code: "custom",
          path: ["driverNonce"],
          message: "driverNonce is required when batchMode is single_container",
        });
      }
    }
    const seen = new Set<number>();
    for (let i = 0; i < data.tests.length; i++) {
      const idx = data.tests[i]!.index;
      if (seen.has(idx)) {
        ctx.addIssue({
          code: "custom",
          path: ["tests", i, "index"],
          message: `Duplicate test index ${idx}`,
        });
      }
      seen.add(idx);
    }
  });

export type RunnerJudgeRequest = z.infer<typeof RunnerJudgeRequestSchema>;

export const RunnerJudgeTestResultSchema = z
  .object({
    index: z.number().int().min(0),
    verdict: JudgeTestVerdictSchema,
    timeMs: z.number().nonnegative(),
    memKb: z.number().int().nonnegative().optional(),
    actual: z.string(),
    stderr: z.string(),
    userStdout: z.string().optional(),
    stdoutTruncated: z.boolean().optional(),
    executedOnly: z.boolean().optional(),
  })
  .strict();

export type RunnerJudgeTestResult = z.infer<typeof RunnerJudgeTestResultSchema>;

export const RunnerJudgeResponseSchema = z
  .object({
    runId: z.string(),
    verdictSummary: JudgeTestVerdictSchema,
    passedTests: z.number().int().nonnegative(),
    totalTests: z.number().int().nonnegative(),
    compileDurationMs: z.number().nonnegative().optional(),
    compileStderr: z.string().optional(),
    totalDurationMs: z.number().nonnegative(),
    hitBatchCeiling: z.boolean().default(false),
    results: z.array(RunnerJudgeTestResultSchema),
  })
  .strict();

export type RunnerJudgeResponse = z.infer<typeof RunnerJudgeResponseSchema>;

// ============================================================================
// Public REST Contracts (POST /submit, GET /submissions, GET /submissions/:id)
// ============================================================================

export const SubmitRequestBodySchema = z
  .object({
    language: ExecutionLanguageSchema,
    source: z
      .string()
      .min(1, "source cannot be empty")
      .max(JUDGE_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(JUDGE_SOURCE_MAX_BYTES), {
        message: `source exceeds ${JUDGE_SOURCE_MAX_BYTES} UTF-8 bytes`,
      }),
  })
  .strict();

export type SubmitRequestBody = z.infer<typeof SubmitRequestBodySchema>;

export const SubmitEnqueueResponseSchema = z
  .object({
    submissionId: z.string(),
    status: z.literal("queued"),
    queuePosition: z.number().int().min(1),
  })
  .strict();

export type SubmitEnqueueResponse = z.infer<typeof SubmitEnqueueResponseSchema>;

export const SubmissionListQuerySchema = z
  .object({
    cursor: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "cursor must be a valid 24-hex ObjectId")
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type SubmissionListQuery = z.infer<typeof SubmissionListQuerySchema>;

// ============================================================================
// Strict INT-5 DTO Schemas (Candidate vs Interviewer)
// ============================================================================

export const HiddenCandidateTestResultSchema = z
  .object({
    index: z.number().int().min(0),
    isHidden: z.literal(true),
    verdict: JudgeTestVerdictSchema,
    timeMs: z.number().nonnegative(),
    memKb: z.number().int().nonnegative().optional(),
  })
  .strict();

export const VisibleSampleCandidateTestResultSchema = z
  .object({
    index: z.number().int().min(0),
    isHidden: z.literal(false),
    verdict: JudgeTestVerdictSchema,
    timeMs: z.number().nonnegative(),
    memKb: z.number().int().nonnegative().optional(),
    input: z.string().optional(),
    expected: z.string().optional(),
    actual: z.string().optional(),
    stderr: z.string().optional(),
  })
  .strict();

export const CandidateTestResultSchema = z.discriminatedUnion("isHidden", [
  HiddenCandidateTestResultSchema,
  VisibleSampleCandidateTestResultSchema,
]);

export type CandidateTestResultDto = z.infer<typeof CandidateTestResultSchema>;

export const InterviewerTestResultSchema = z
  .object({
    index: z.number().int().min(0),
    isHidden: z.boolean(),
    verdict: JudgeTestVerdictSchema,
    timeMs: z.number().nonnegative(),
    memKb: z.number().int().nonnegative().optional(),
    input: z.string().optional(),
    expected: z.string().optional(),
    actual: z.string().optional(),
    stderr: z.string().optional(),
  })
  .strict();

export type InterviewerTestResultDto = z.infer<typeof InterviewerTestResultSchema>;

const BaseSubmissionDtoShape = {
  submissionId: z.string(),
  roomId: z.string(),
  problemId: z.string(),
  userId: z.string(),
  submittedBy: RunByDtoSchema,
  language: ExecutionLanguageSchema,
  codeHash: z.string(),
  status: SubmissionStatusSchema,
  queuePosition: z.number().int().min(1).nullable(),
  totalTests: z.number().int().nonnegative(),
  passedTests: z.number().int().nonnegative(),
  verdictSummary: JudgeTestVerdictSchema.nullable(),
  compileStderr: z.string().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  compileDurationMs: z.number().nonnegative().optional(),
  judgedBy: z.string(),
  ts: z.string(),
  finishedAt: z.string().nullable(),
};

export const SubmissionCandidateDtoSchema = z
  .object({
    ...BaseSubmissionDtoShape,
    perTest: z.array(CandidateTestResultSchema),
  })
  .strict();

export type SubmissionCandidateDto = z.infer<typeof SubmissionCandidateDtoSchema>;

export const SubmissionInterviewerDtoSchema = z
  .object({
    ...BaseSubmissionDtoShape,
    perTest: z.array(InterviewerTestResultSchema),
  })
  .strict();

export type SubmissionInterviewerDto = z.infer<typeof SubmissionInterviewerDtoSchema>;

export const SubmissionListCandidateResponseSchema = z
  .object({
    items: z.array(SubmissionCandidateDtoSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const SubmissionListInterviewerResponseSchema = z
  .object({
    items: z.array(SubmissionInterviewerDtoSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const SubmitQueuedEventPayloadSchema = z
  .object({
    submissionId: z.string(),
    roomId: z.string(),
    language: ExecutionLanguageSchema,
    queuePosition: z.number().int().min(1),
    queuedAt: z.string(),
    submittedBy: RunByDtoSchema,
  })
  .strict();

export type SubmitQueuedEventPayload = z.infer<typeof SubmitQueuedEventPayloadSchema>;

export const SubmitStartedEventPayloadSchema = z
  .object({
    submissionId: z.string(),
    roomId: z.string(),
    language: ExecutionLanguageSchema,
    startedAt: z.string(),
    submittedBy: RunByDtoSchema,
  })
  .strict();

export type SubmitStartedEventPayload = z.infer<typeof SubmitStartedEventPayloadSchema>;

// ============================================================================
// Storage Truncation & Sanitization Helpers
// ============================================================================

export interface SubmissionDetailEntry {
  index: number;
  input: string;
  expected: string;
  actual: string;
  stderr: string;
}

function capField(raw: string, maxBytes: number, sanitizeControl: boolean): string {
  const cleaned = sanitizeControl ? stripAnsiAndControl(raw) : raw;
  return truncateUtf8ToBytes(cleaned, maxBytes).text;
}

export function truncateSampleDetailsForStorage(
  details: readonly SubmissionDetailEntry[]
): SubmissionDetailEntry[] {
  return details.map((d) => ({
    index: d.index,
    input: capField(d.input, JUDGE_DETAIL_FIELD_MAX_BYTES, false),
    expected: capField(d.expected, JUDGE_DETAIL_FIELD_MAX_BYTES, false),
    actual: capField(d.actual, JUDGE_DETAIL_FIELD_MAX_BYTES, true),
    stderr: capField(d.stderr, JUDGE_DETAIL_FIELD_MAX_BYTES, true),
  }));
}

function detailEntryByteSize(entry: SubmissionDetailEntry): number {
  return (
    utf8ByteLength(entry.input) +
    utf8ByteLength(entry.expected) +
    utf8ByteLength(entry.actual) +
    utf8ByteLength(entry.stderr)
  );
}

/**
 * Caps each field at 4 KiB UTF-8 and combined hiddenDetails at 64 KiB UTF-8,
 * strictly prioritizing failing tests (verdict !== "Accepted") first in ascending index order.
 */
export function truncateHiddenDetailsForStorage(
  details: readonly SubmissionDetailEntry[],
  verdictsByIndex: ReadonlyMap<number, JudgeTestVerdict>
): SubmissionDetailEntry[] {
  const sanitized = details.map((d) => ({
    index: d.index,
    input: capField(d.input, JUDGE_DETAIL_FIELD_MAX_BYTES, false),
    expected: capField(d.expected, JUDGE_DETAIL_FIELD_MAX_BYTES, false),
    actual: capField(d.actual, JUDGE_DETAIL_FIELD_MAX_BYTES, true),
    stderr: capField(d.stderr, JUDGE_DETAIL_FIELD_MAX_BYTES, true),
  }));

  const failing = sanitized
    .filter((d) => {
      const v = verdictsByIndex.get(d.index);
      return v !== undefined && v !== "Accepted";
    })
    .sort((a, b) => a.index - b.index);

  const passing = sanitized
    .filter((d) => {
      const v = verdictsByIndex.get(d.index);
      return v === undefined || v === "Accepted";
    })
    .sort((a, b) => a.index - b.index);

  const ordered = [...failing, ...passing];
  const kept: SubmissionDetailEntry[] = [];
  let usedBytes = 0;

  for (const entry of ordered) {
    const size = detailEntryByteSize(entry);
    if (usedBytes + size > JUDGE_HIDDEN_DETAILS_TOTAL_MAX_BYTES) {
      continue;
    }
    usedBytes += size;
    kept.push(entry);
  }

  return kept.sort((a, b) => a.index - b.index);
}

export function sanitizeCompileStderr(raw: string): string {
  return truncateUtf8ToBytes(stripAnsiAndControl(raw), JUDGE_COMPILE_STDERR_MAX_BYTES)
    .text;
}

// ============================================================================
// Strict INT-5 Allowlist DTO Mappers
// ============================================================================

export interface SubmissionDocLike {
  id?: string;
  _id?: unknown;
  roomId: string;
  problemId: string;
  userId: string;
  submittedBy: { id: string; displayName: string; type: "user" | "guest" };
  language: "python" | "cpp" | "javascript";
  codeHash: string;
  status: SubmissionStatus;
  queuePosition?: number | null;
  totalTests: number;
  passedTests: number;
  verdictSummary?: JudgeTestVerdict | null;
  compileStderr?: string | null;
  totalDurationMs?: number | null;
  compileDurationMs?: number;
  perTest?: ReadonlyArray<{
    index: number;
    isHidden: boolean;
    verdict: JudgeTestVerdict;
    timeMs: number;
    memKb?: number;
  }>;
  sampleDetails?: ReadonlyArray<SubmissionDetailEntry>;
  hiddenDetails?: ReadonlyArray<SubmissionDetailEntry>;
  judgedBy: string;
  ts: string | Date;
  finishedAt?: string | Date | null;
}

function mapBaseSubmissionFields(doc: SubmissionDocLike) {
  const submissionId = doc.id ? String(doc.id) : String(doc._id ?? "");
  const tsIso = typeof doc.ts === "string" ? doc.ts : doc.ts.toISOString();
  const finishedAtIso =
    doc.finishedAt === undefined || doc.finishedAt === null
      ? null
      : typeof doc.finishedAt === "string"
        ? doc.finishedAt
        : doc.finishedAt.toISOString();

  return {
    submissionId,
    roomId: doc.roomId,
    problemId: doc.problemId,
    userId: doc.userId,
    submittedBy: {
      id: doc.submittedBy.id,
      displayName: doc.submittedBy.displayName,
      type: doc.submittedBy.type,
    },
    language: doc.language,
    codeHash: doc.codeHash,
    status: doc.status,
    queuePosition: doc.queuePosition ?? null,
    totalTests: doc.totalTests,
    passedTests: doc.passedTests,
    verdictSummary: doc.verdictSummary ?? null,
    compileStderr: doc.compileStderr ?? null,
    totalDurationMs: doc.totalDurationMs ?? null,
    ...(doc.compileDurationMs !== undefined
      ? { compileDurationMs: doc.compileDurationMs }
      : {}),
    judgedBy: doc.judgedBy,
    ts: tsIso,
    finishedAt: finishedAtIso,
  };
}

/**
 * Candidate & practice-room strict allowlist mapper (INT-5).
 * NEVER reads `doc.hiddenDetails`. Checks `entry.isHidden === false` strictly:
 * hidden entries emit ONLY `{ index, isHidden: true, verdict, timeMs, memKb? }`.
 */
export function toSubmissionCandidateDto(doc: SubmissionDocLike): SubmissionCandidateDto {
  const sampleMap = new Map<number, SubmissionDetailEntry>();
  for (const s of doc.sampleDetails ?? []) {
    sampleMap.set(s.index, s);
  }

  const perTest: CandidateTestResultDto[] = (doc.perTest ?? []).map((entry) => {
    if (entry.isHidden === false) {
      const sample = sampleMap.get(entry.index);
      return {
        index: entry.index,
        isHidden: false as const,
        verdict: entry.verdict,
        timeMs: entry.timeMs,
        ...(entry.memKb !== undefined ? { memKb: entry.memKb } : {}),
        ...(sample
          ? {
              input: sample.input,
              expected: sample.expected,
              actual: sample.actual,
              stderr: sample.stderr,
            }
          : {}),
      };
    }

    return {
      index: entry.index,
      isHidden: true as const,
      verdict: entry.verdict,
      timeMs: entry.timeMs,
      ...(entry.memKb !== undefined ? { memKb: entry.memKb } : {}),
    };
  });

  return SubmissionCandidateDtoSchema.parse({
    ...mapBaseSubmissionFields(doc),
    perTest,
  });
}

/**
 * Interviewer-only strict allowlist mapper (INT-6).
 * Call ONLY when `room.type === "interview"` AND live DB role === `"interviewer"`.
 */
export function toSubmissionInterviewerDto(
  doc: SubmissionDocLike
): SubmissionInterviewerDto {
  const sampleMap = new Map<number, SubmissionDetailEntry>();
  for (const s of doc.sampleDetails ?? []) {
    sampleMap.set(s.index, s);
  }
  const hiddenMap = new Map<number, SubmissionDetailEntry>();
  for (const h of doc.hiddenDetails ?? []) {
    hiddenMap.set(h.index, h);
  }

  const perTest: InterviewerTestResultDto[] = (doc.perTest ?? []).map((entry) => {
    const detail =
      entry.isHidden === false ? sampleMap.get(entry.index) : hiddenMap.get(entry.index);
    return {
      index: entry.index,
      isHidden: entry.isHidden,
      verdict: entry.verdict,
      timeMs: entry.timeMs,
      ...(entry.memKb !== undefined ? { memKb: entry.memKb } : {}),
      ...(detail
        ? {
            input: detail.input,
            expected: detail.expected,
            actual: detail.actual,
            stderr: detail.stderr,
          }
        : {}),
    };
  });

  return SubmissionInterviewerDtoSchema.parse({
    ...mapBaseSubmissionFields(doc),
    perTest,
  });
}
