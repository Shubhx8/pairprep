import { describe, it, expect } from "vitest";
import {
  HealthResponseSchema,
  RUN_SOURCE_MAX_BYTES,
  RUN_STDIN_MAX_BYTES,
  RunnerExecuteRequestSchema,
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
});
