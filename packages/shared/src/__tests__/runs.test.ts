import { describe, it, expect } from "vitest";
import {
  HealthResponseSchema,
  RUN_SOURCE_MAX_BYTES,
  RUN_STDIN_MAX_BYTES,
  RunnerExecuteRequestSchema,
  RunRequestBodySchema,
  RunRecordDtoSchema,
  LatestRunResponseSchema,
  RunQueuedPayloadSchema,
  RunStartedPayloadSchema,
  RunFinishedPayloadSchema,
  ServerEventName,
  stripAnsiAndControl,
  truncateUtf8ToBytes,
} from "../index.js";

describe("packages/shared runner schemas and helpers", () => {
  it("accepts valid execution request and rejects strict unknown container-option overrides", () => {
    const valid = RunnerExecuteRequestSchema.parse({
      runId: "run-123_abc",
      language: "python",
      source: "print('ok')",
      stdin: "1 2\n",
    });
    expect(valid.language).toBe("python");

    const withOverride = RunnerExecuteRequestSchema.safeParse({
      runId: "run-123",
      language: "python",
      source: "print(1)",
      networkMode: "bridge",
      memory: 1024,
    });
    expect(withOverride.success).toBe(false);
  });

  it("enforces 64 KB UTF-8 byte limits on source and stdin", () => {
    const okSource = "a".repeat(RUN_SOURCE_MAX_BYTES);
    expect(
      RunnerExecuteRequestSchema.safeParse({
        runId: "r1",
        language: "javascript",
        source: okSource,
      }).success
    ).toBe(true);

    const tooBigSource = "a".repeat(RUN_SOURCE_MAX_BYTES + 1);
    expect(
      RunnerExecuteRequestSchema.safeParse({
        runId: "r1",
        language: "javascript",
        source: tooBigSource,
      }).success
    ).toBe(false);

    const tooBigStdin = "é".repeat(Math.floor(RUN_STDIN_MAX_BYTES / 2) + 1);
    expect(
      RunnerExecuteRequestSchema.safeParse({
        runId: "r1",
        language: "cpp",
        source: "int main(){}",
        stdin: tooBigStdin,
      }).success
    ).toBe(false);
  });

  it("strips ANSI CSI/OSC sequences and control chars while keeping tabs and newlines", () => {
    const raw =
      "\u001b[31mred\u001b[0m\tline1\n\u001b]0;title\u0007ok\u0000\u0007\r\nend";
    expect(stripAnsiAndControl(raw)).toBe("red\tline1\nok\r\nend");
  });

  it("truncates multi-byte UTF-8 text safely without splitting code points", () => {
    const text = "😀😀😀"; // 4 bytes each = 12 bytes
    const res = truncateUtf8ToBytes(text, 7);
    expect(res.truncated).toBe(true);
    expect(res.text).toBe("😀");
    expect(Buffer.byteLength(res.text, "utf8")).toBe(4);
  });

  it("keeps HealthResponseSchema backward-compatible with optional sandbox and queue fields", () => {
    const base = HealthResponseSchema.parse({
      status: "ok",
      uptimeSec: 12.3,
      version: "0.1.0",
      db: "ok",
    });
    expect(base.sandbox).toBeUndefined();

    const extended = HealthResponseSchema.parse({
      status: "ok",
      uptimeSec: 12.3,
      version: "0.1.0",
      db: "ok",
      sandbox: "ok",
      queue: { active: 1, waiting: 2 },
    });
    expect(extended.sandbox).toBe("ok");
    expect(extended.queue).toEqual({ active: 1, waiting: 2 });
  });

  it("validates RunRequestBodySchema, RunRecordDtoSchema, and Socket.IO run events", () => {
    expect(ServerEventName.RUN_QUEUED).toBe("run:queued");
    expect(ServerEventName.RUN_STARTED).toBe("run:started");
    expect(ServerEventName.RUN_FINISHED).toBe("run:finished");

    const reqBody = RunRequestBodySchema.parse({
      language: "python",
      source: "print(1)",
    });
    expect(reqBody.stdin).toBe("");

    expect(
      RunRequestBodySchema.safeParse({
        language: "python",
        source: "print(1)",
        extraField: true,
      }).success
    ).toBe(false);

    const record = RunRecordDtoSchema.parse({
      runId: "run-1",
      roomId: "room-1",
      status: "finished",
      language: "cpp",
      verdict: "Completed",
      queuePosition: null,
      runBy: { id: "u1", displayName: "Alice", type: "user" },
      stdout: "ok",
      stderr: "",
      truncated: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      exitCode: 0,
      signal: null,
      durationMs: 120,
      compileDurationMs: 45,
      createdAt: "2026-12-12T00:00:00.000Z",
      startedAt: "2026-12-12T00:00:00.010Z",
      finishedAt: "2026-12-12T00:00:00.130Z",
    });
    expect(record.verdict).toBe("Completed");

    expect(LatestRunResponseSchema.parse({ run: record }).run?.runId).toBe("run-1");
    expect(LatestRunResponseSchema.parse({ run: null }).run).toBeNull();

    expect(LatestRunResponseSchema.parse({ run: record }).run?.runId).toBe("run-1");
    expect(LatestRunResponseSchema.parse({ run: null }).run).toBeNull();

    expect(
      RunQueuedPayloadSchema.parse({
        runId: "run-1",
        roomId: "room-1",
        language: "python",
        queuePosition: 1,
        queuedAt: "2026-12-12T00:00:00.000Z",
        runBy: { id: "u1", displayName: "Alice", type: "user" },
      }).queuePosition
    ).toBe(1);

    expect(
      RunStartedPayloadSchema.parse({
        runId: "run-1",
        roomId: "room-1",
        language: "python",
        startedAt: "2026-12-12T00:00:00.010Z",
        runBy: { id: "u1", displayName: "Alice", type: "user" },
      }).runId
    ).toBe("run-1");

    expect(
      RunFinishedPayloadSchema.parse({
        runId: "run-1",
        roomId: "room-1",
        language: "python",
        verdict: "Completed",
        exitCode: 0,
        signal: null,
        stdout: "ok",
        stderr: "",
        truncated: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        durationMs: 55,
        finishedAt: "2026-12-12T00:00:00.065Z",
        runBy: { id: "u1", displayName: "Alice", type: "user" },
      }).verdict
    ).toBe("Completed");
  });
});
