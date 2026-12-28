/**
 * Pure ZERO-ZOD shared constants, types, validators, and comparator helpers
 * for LeetCode-style function-mode judging and visible sample runs (T22a).
 *
 * Safe to import from `apps/web` without pulling Zod runtime into frontend chunks.
 * Server/test-only Zod schemas live in `@pairprep/shared/judge/schemas`.
 */

export type ExecutionMode = "stdio" | "function";

export type JudgeParamValueType =
  | "int"
  | "long"
  | "double"
  | "bool"
  | "string"
  | "int[]"
  | "string[]"
  | "string[][]"
  | "int[][]"
  | "char[][]"
  | "ListNode"
  | "TreeNode";

export type JudgeValueType = JudgeParamValueType | "void";

export type JudgeCompareMode =
  | "exact"
  | "unordered_array"
  | "unordered_outer_array"
  | "unordered_nested_array"
  | "float_1e5";

export interface ProblemParamMeta {
  name: string;
  type: JudgeParamValueType;
}

export const PROBLEM_MAX_BANK_TESTS = 150;
export const PROBLEM_MAX_CUSTOM_TESTS = 25;
export const PROBLEM_MAX_BANK_COMBINED_TEST_BYTES = 1_048_576; // 1 MiB

export const SAMPLE_RUN_MAX_CASES = 8;
export const SAMPLE_RUN_FIELD_MAX_BYTES = 16 * 1024;
export const SAMPLE_RUN_USER_STDOUT_MAX_BYTES = 4 * 1024;
export const BATCH_USER_STDOUT_TOTAL_MAX_BYTES = 64 * 1024;
export const JUDGE_WRAPPED_SOURCE_MAX_BYTES = 128 * 1024;
export const BATCH_STDOUT_RETAIN_BYTES = 1_024 * 1024; // 1 MiB
export const BATCH_STDERR_RETAIN_BYTES = 64 * 1024; // 64 KiB
export const BATCH_WALL_TIME_MS = 20_000;
export const JUDGE_TREE_LIST_MAX_NODES = 10_000;

export const SAMPLE_RUN_STORE_MAX_ENTRIES = 200;
export const SAMPLE_RUN_STORE_TTL_MS = 5 * 60 * 1000;

export const SampleRunServerEventName = {
  QUEUED: "sample_run:queued",
  STARTED: "sample_run:started",
  FINISHED: "sample_run:finished",
} as const;

export type SampleRunStatus = "queued" | "running" | "finished";

export type SampleRunVerdict =
  | "Accepted"
  | "Wrong Answer"
  | "Executed"
  | "Compile Error"
  | "Runtime Error"
  | "Time Limit"
  | "Memory Limit"
  | "Output Limit"
  | "Internal Error";

export interface SampleRunCaseInput {
  caseIndex: number;
  input: string;
  isCustom?: boolean;
}

export interface SampleRunCaseResult {
  caseIndex: number;
  isCustom: boolean;
  verdict: SampleRunVerdict;
  input: string;
  expected: string | null;
  actual: string;
  userStdout: string;
  stdoutTruncated: boolean;
  stderr: string;
  timeMs: number;
}

export interface SampleRunRecordDto {
  sampleRunId: string;
  roomId: string;
  problemId: string;
  status: SampleRunStatus;
  queuePosition: number | null;
  language: "python" | "cpp" | "javascript";
  verdictSummary: SampleRunVerdict | null;
  passedCases: number;
  comparableCases: number;
  totalCases: number;
  compileStderr: string | null;
  totalDurationMs: number | null;
  compileDurationMs?: number;
  runBy: {
    id: string;
    displayName: string;
    type: "user" | "guest";
  };
  cases: SampleRunCaseResult[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SampleRunEnqueueResponse {
  sampleRunId: string;
  status: "queued";
  queuePosition: number;
}

export interface SampleRunQueuedEventPayload {
  sampleRunId: string;
  roomId: string;
  language: "python" | "cpp" | "javascript";
  queuePosition: number;
  queuedAt: string;
  runBy: {
    id: string;
    displayName: string;
    type: "user" | "guest";
  };
}

export interface SampleRunStartedEventPayload {
  sampleRunId: string;
  roomId: string;
  language: "python" | "cpp" | "javascript";
  startedAt: string;
  runBy: {
    id: string;
    displayName: string;
    type: "user" | "guest";
  };
}

export interface FormattedParamDisplay {
  name: string;
  type: JudgeParamValueType;
  value: string;
}

/**
 * Validates a parsed JSON value against a supported PairPrep DSA parameter/return type.
 */
export function isValidJudgeValue(value: unknown, type: JudgeValueType): boolean {
  switch (type) {
    case "void":
      return value === null || value === undefined;
    case "int":
      return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= -2_147_483_648 &&
        value <= 2_147_483_647
      );
    case "long":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "double":
      return typeof value === "number" && Number.isFinite(value);
    case "bool":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "int[]":
      return Array.isArray(value) && value.every((v) => isValidJudgeValue(v, "int"));
    case "string[]":
      return Array.isArray(value) && value.every((v) => typeof v === "string");
    case "string[][]":
      return (
        Array.isArray(value) && value.every((row) => isValidJudgeValue(row, "string[]"))
      );
    case "int[][]":
      return (
        Array.isArray(value) && value.every((row) => isValidJudgeValue(row, "int[]"))
      );
    case "char[][]":
      return (
        Array.isArray(value) &&
        value.every(
          (row) =>
            Array.isArray(row) &&
            row.every((ch) => typeof ch === "string" && ch.length === 1)
        )
      );
    case "ListNode":
      return (
        Array.isArray(value) &&
        value.length <= JUDGE_TREE_LIST_MAX_NODES &&
        value.every((v) => isValidJudgeValue(v, "int"))
      );
    case "TreeNode":
      return (
        Array.isArray(value) &&
        value.length <= JUDGE_TREE_LIST_MAX_NODES &&
        value.every((v) => v === null || isValidJudgeValue(v, "int"))
      );
  }
}

/**
 * Parses and strictly validates a JSON-encoded parameter array against `paramMeta`.
 */
export function parseJudgeArgsArray(
  rawJson: string,
  paramMeta: readonly ProblemParamMeta[]
): { ok: true; args: unknown[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "Input must be a valid JSON array of arguments" };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: "Input must be a JSON array matching problem parameters" };
  }
  if (parsed.length !== paramMeta.length) {
    return {
      ok: false,
      error: `Expected ${paramMeta.length} argument(s), got ${parsed.length}`,
    };
  }
  for (let i = 0; i < paramMeta.length; i++) {
    const param = paramMeta[i]!;
    if (!isValidJudgeValue(parsed[i], param.type)) {
      return {
        ok: false,
        error: `Parameter "${param.name}" must be valid ${param.type}`,
      };
    }
  }
  return { ok: true, args: parsed };
}

/**
 * Formats a JSON-array sample input into labeled parameter strings for UI display.
 */
export function formatSampleInputForDisplay(
  rawJsonArray: string,
  paramMeta: readonly ProblemParamMeta[]
): FormattedParamDisplay[] {
  try {
    const parsed = JSON.parse(rawJsonArray);
    if (!Array.isArray(parsed)) return [];
    return paramMeta.map((param, idx) => ({
      name: param.name,
      type: param.type,
      value: idx < parsed.length ? JSON.stringify(parsed[idx]) : "",
    }));
  } catch {
    return [];
  }
}

function canonicalKey(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalKey).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalKey(obj[k])}`).join(",")}}`;
}

function floatEqual(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return a === b;
  }
  return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(b));
}

function deepEqual(actual: unknown, expected: unknown, useFloat: boolean): boolean {
  if (actual === expected) return true;
  if (useFloat && typeof actual === "number" && typeof expected === "number") {
    return floatEqual(actual, expected);
  }
  if (
    actual === null ||
    expected === null ||
    typeof actual !== "object" ||
    typeof expected !== "object"
  ) {
    return false;
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < actual.length; i++) {
      if (!deepEqual(actual[i], expected[i], useFloat)) return false;
    }
    return true;
  }
  const aObj = actual as Record<string, unknown>;
  const eObj = expected as Record<string, unknown>;
  const aKeys = Object.keys(aObj);
  const eKeys = Object.keys(eObj);
  if (aKeys.length !== eKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(eObj, key)) return false;
    if (!deepEqual(aObj[key], eObj[key], useFloat)) return false;
  }
  return true;
}

/**
 * Single authoritative comparator shared by apps/runner (/judge), run-samples, and validate-problem-bank.mjs.
 * Runs strictly in Node — expected outputs never enter sandbox containers.
 */
export function compareJudgeValues(
  actual: unknown,
  expected: unknown,
  mode: JudgeCompareMode = "exact"
): boolean {
  if (mode === "exact") {
    return deepEqual(actual, expected, false);
  }
  if (mode === "float_1e5") {
    return deepEqual(actual, expected, true);
  }
  if (mode === "unordered_array" || mode === "unordered_outer_array") {
    // Both modes compare top-level arrays as multisets while preserving each element's
    // internal order via canonicalKey (no sorting of inner tuples/arrays).
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length !== expected.length) return false;
    const aKeys = actual.map(canonicalKey).sort();
    const eKeys = expected.map(canonicalKey).sort();
    return aKeys.every((k, i) => k === eKeys[i]);
  }
  if (mode === "unordered_nested_array") {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length !== expected.length) return false;
    const normalizeNested = (arr: unknown[]): string[] | null => {
      const out: string[] = [];
      for (const item of arr) {
        if (!Array.isArray(item)) return null;
        const inner = item.map(canonicalKey).sort();
        out.push(`[${inner.join(",")}]`);
      }
      return out.sort();
    };
    const aNorm = normalizeNested(actual);
    const eNorm = normalizeNested(expected);
    if (!aNorm || !eNorm) return false;
    return aNorm.every((k, i) => k === eNorm[i]);
  }
  return false;
}
