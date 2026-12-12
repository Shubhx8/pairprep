import { z } from "zod";

export const RUN_SOURCE_MAX_BYTES = 64 * 1024;
export const RUN_STDIN_MAX_BYTES = 64 * 1024;
export const RUN_OUTPUT_CAP_BYTES = 1024 * 1024;
export const RUN_RETAIN_STREAM_BYTES = 64 * 1024;
export const RUN_CPP_BINARY_MAX_BYTES = 16 * 1024 * 1024;

export const RUN_QUEUE_ACTIVE_CAP = 1;
export const RUN_QUEUE_WAIT_CAP = 5;
export const RUN_QUEUE_TIMEOUT_MS = 30_000;

export const RUN_WALL_TIME_MS = 5_000;
export const RUN_CPP_COMPILE_TIME_MS = 10_000;
export const RUN_MEMORY_MB = 128;
export const RUN_CPP_COMPILE_MEMORY_MB = 192;
export const RUN_BUSY_HEADROOM_MB = 120;

export const ExecutionLanguageSchema = z.enum(["python", "cpp", "javascript"]);
export type ExecutionLanguage = z.infer<typeof ExecutionLanguageSchema>;

export const RunVerdictSchema = z.enum([
  "Completed",
  "Compile Error",
  "Runtime Error",
  "Time Limit",
  "Memory Limit",
  "Output Limit",
  "Internal Error",
]);
export type RunVerdict = z.infer<typeof RunVerdictSchema>;

export const RunStatusSchema = z.enum(["queued", "running", "finished"]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

const utf8BytesWithin = (maxBytes: number) => (value: string) =>
  textEncoder.encode(value).length <= maxBytes;

export const RunnerExecuteRequestSchema = z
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
      .max(RUN_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(RUN_SOURCE_MAX_BYTES), {
        message: `source exceeds ${RUN_SOURCE_MAX_BYTES} UTF-8 bytes`,
      }),
    stdin: z
      .string()
      .max(RUN_STDIN_MAX_BYTES * 2)
      .refine(utf8BytesWithin(RUN_STDIN_MAX_BYTES), {
        message: `stdin exceeds ${RUN_STDIN_MAX_BYTES} UTF-8 bytes`,
      })
      .default(""),
  })
  .strict();

export type RunnerExecuteRequest = z.infer<typeof RunnerExecuteRequestSchema>;

export const RunnerExecuteResponseSchema = z
  .object({
    runId: z.string(),
    verdict: RunVerdictSchema,
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    stdout: z.string(),
    stderr: z.string(),
    truncated: z.boolean(),
    stdoutTruncated: z.boolean(),
    stderrTruncated: z.boolean(),
    compileDurationMs: z.number().nonnegative().optional(),
    durationMs: z.number().nonnegative(),
    peakOutputBytes: z.number().int().nonnegative(),
    oomKilled: z.boolean(),
    timedOut: z.boolean(),
  })
  .strict();

export type RunnerExecuteResponse = z.infer<typeof RunnerExecuteResponseSchema>;

export const RunnerHealthResponseSchema = z
  .object({
    status: z.enum(["ok", "degraded", "busy"]),
    busy: z.boolean(),
    dockerOk: z.boolean(),
    memAvailableMb: z.number().nullable(),
    activeRunId: z.string().nullable(),
    uptimeSec: z.number().nonnegative(),
  })
  .strict();

export type RunnerHealthResponse = z.infer<typeof RunnerHealthResponseSchema>;

export const RunRequestBodySchema = z
  .object({
    language: ExecutionLanguageSchema,
    source: z
      .string()
      .min(1, "source cannot be empty")
      .max(RUN_SOURCE_MAX_BYTES * 2)
      .refine(utf8BytesWithin(RUN_SOURCE_MAX_BYTES), {
        message: `source exceeds ${RUN_SOURCE_MAX_BYTES} UTF-8 bytes`,
      }),
    stdin: z
      .string()
      .max(RUN_STDIN_MAX_BYTES * 2)
      .refine(utf8BytesWithin(RUN_STDIN_MAX_BYTES), {
        message: `stdin exceeds ${RUN_STDIN_MAX_BYTES} UTF-8 bytes`,
      })
      .default(""),
  })
  .strict();

export type RunRequestBody = z.infer<typeof RunRequestBodySchema>;

export const RunByDtoSchema = z
  .object({
    id: z.string(),
    displayName: z.string(),
    type: z.enum(["user", "guest"]),
  })
  .strict();

export type RunByDto = z.infer<typeof RunByDtoSchema>;

export const RunEnqueueResponseSchema = z
  .object({
    runId: z.string(),
    status: z.literal("queued"),
    queuePosition: z.number().int().min(1),
  })
  .strict();

export type RunEnqueueResponse = z.infer<typeof RunEnqueueResponseSchema>;

export const RunRecordDtoSchema = z
  .object({
    runId: z.string(),
    roomId: z.string(),
    status: RunStatusSchema,
    language: ExecutionLanguageSchema,
    verdict: RunVerdictSchema.nullable(),
    queuePosition: z.number().int().min(1).nullable(),
    runBy: RunByDtoSchema,
    stdout: z.string().nullable(),
    stderr: z.string().nullable(),
    truncated: z.boolean(),
    stdoutTruncated: z.boolean(),
    stderrTruncated: z.boolean(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    durationMs: z.number().nonnegative().nullable(),
    compileDurationMs: z.number().nonnegative().optional(),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
  })
  .strict();

export type RunRecordDto = z.infer<typeof RunRecordDtoSchema>;

export const LatestRunResponseSchema = z
  .object({
    run: RunRecordDtoSchema.nullable(),
  })
  .strict();

export type LatestRunResponse = z.infer<typeof LatestRunResponseSchema>;

export const RunQueuedPayloadSchema = z
  .object({
    runId: z.string(),
    roomId: z.string(),
    language: ExecutionLanguageSchema,
    queuePosition: z.number().int().min(1),
    queuedAt: z.string(),
    runBy: RunByDtoSchema,
  })
  .strict();

export type RunQueuedPayload = z.infer<typeof RunQueuedPayloadSchema>;

export const RunStartedPayloadSchema = z
  .object({
    runId: z.string(),
    roomId: z.string(),
    language: ExecutionLanguageSchema,
    startedAt: z.string(),
    runBy: RunByDtoSchema,
  })
  .strict();

export type RunStartedPayload = z.infer<typeof RunStartedPayloadSchema>;

export const RunFinishedPayloadSchema = z
  .object({
    runId: z.string(),
    roomId: z.string(),
    language: ExecutionLanguageSchema,
    verdict: RunVerdictSchema,
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    stdout: z.string(),
    stderr: z.string(),
    truncated: z.boolean(),
    stdoutTruncated: z.boolean(),
    stderrTruncated: z.boolean(),
    durationMs: z.number().nonnegative(),
    compileDurationMs: z.number().nonnegative().optional(),
    finishedAt: z.string(),
    runBy: RunByDtoSchema,
  })
  .strict();

export type RunFinishedPayload = z.infer<typeof RunFinishedPayloadSchema>;

/* eslint-disable no-control-regex */
const ANSI_ESCAPE_PATTERN =
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g;
const OSC_ESCAPE_PATTERN = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const DISALLOWED_CONTROL_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/* eslint-enable no-control-regex */

/**
 * Removes ANSI/VT escape sequences and control characters while keeping \t, \n, \r.
 */
export function stripAnsiAndControl(raw: string): string {
  return raw
    .replace(OSC_ESCAPE_PATTERN, "")
    .replace(ANSI_ESCAPE_PATTERN, "")
    .replace(DISALLOWED_CONTROL_PATTERN, "");
}

/**
 * Truncates UTF-8 text cleanly on code-point boundaries so UTF-8 byte length <= maxBytes.
 */
export function truncateUtf8ToBytes(
  input: string,
  maxBytes: number = RUN_RETAIN_STREAM_BYTES
): { text: string; truncated: boolean } {
  const bytes = textEncoder.encode(input);
  if (bytes.length <= maxBytes) {
    return { text: input, truncated: false };
  }
  let end = maxBytes;
  // Back off from any multi-byte UTF-8 continuation bytes (10xxxxxx)
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
    end--;
  }
  // If we stopped at a leading byte whose full sequence didn't fit, check decoded replacement
  let sliced = textDecoder.decode(bytes.subarray(0, end));
  if (sliced.endsWith("\uFFFD")) {
    sliced = sliced.slice(0, -1);
  }
  return { text: sliced, truncated: true };
}
