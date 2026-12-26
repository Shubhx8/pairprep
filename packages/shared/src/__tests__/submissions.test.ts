import { describe, expect, it } from "vitest";
import {
  JUDGE_COMPILE_STDERR_MAX_BYTES,
  JUDGE_DETAIL_FIELD_MAX_BYTES,
  JUDGE_HIDDEN_DETAILS_TOTAL_MAX_BYTES,
  JUDGED_BY_VERSION,
  RunnerJudgeRequestSchema,
  SubmissionCandidateDtoSchema,
  SubmissionInterviewerDtoSchema,
  SubmissionListQuerySchema,
  SubmitRequestBodySchema,
  resolveSubmissionSummaryVerdict,
  sanitizeCompileStderr,
  toSubmissionCandidateDto,
  toSubmissionInterviewerDto,
  truncateHiddenDetailsForStorage,
  truncateSampleDetailsForStorage,
  type SubmissionDocLike,
} from "../submissions/index.js";

function makeBaseDoc(overrides: Partial<SubmissionDocLike> = {}): SubmissionDocLike {
  return {
    id: "65f1a2b3c4d5e6f7a8b9c0d1",
    roomId: "65f1a2b3c4d5e6f7a8b9c0d2",
    problemId: "65f1a2b3c4d5e6f7a8b9c0d3",
    userId: "user-1",
    submittedBy: { id: "user-1", displayName: "Alice", type: "user" },
    language: "python",
    codeHash: "a".repeat(64),
    status: "finished",
    queuePosition: null,
    totalTests: 3,
    passedTests: 2,
    verdictSummary: "Wrong Answer",
    compileStderr: null,
    totalDurationMs: 420,
    perTest: [
      { index: 0, isHidden: false, verdict: "Accepted", timeMs: 100 },
      { index: 1, isHidden: true, verdict: "Accepted", timeMs: 150, memKb: 12000 },
      { index: 2, isHidden: true, verdict: "Wrong Answer", timeMs: 170 },
    ],
    sampleDetails: [
      {
        index: 0,
        input: "sample-in",
        expected: "sample-exp",
        actual: "sample-exp\n",
        stderr: "",
      },
    ],
    hiddenDetails: [
      {
        index: 1,
        input: "CANARY_HIDDEN_IN_1",
        expected: "CANARY_HIDDEN_EXP_1",
        actual: "CANARY_HIDDEN_EXP_1",
        stderr: "",
      },
      {
        index: 2,
        input: "CANARY_HIDDEN_IN_2",
        expected: "CANARY_HIDDEN_EXP_2",
        actual: "CANARY_ECHOED_STDIN_2",
        stderr: "CANARY_STDERR_2",
      },
    ],
    judgedBy: JUDGED_BY_VERSION,
    ts: new Date("2026-12-24T00:00:00.000Z"),
    finishedAt: new Date("2026-12-24T00:00:01.000Z"),
    ...overrides,
  };
}

describe("@pairprep/shared/submissions", () => {
  it("resolves submission summary verdicts deterministically", () => {
    expect(resolveSubmissionSummaryVerdict(["Accepted", "Accepted"])).toBe("Accepted");
    expect(resolveSubmissionSummaryVerdict(["Wrong Answer", "Compile Error"])).toBe(
      "Compile Error"
    );
    expect(resolveSubmissionSummaryVerdict(["Wrong Answer", "Internal Error"])).toBe(
      "Internal Error"
    );
    expect(
      resolveSubmissionSummaryVerdict(["Accepted", "Wrong Answer", "Time Limit"])
    ).toBe("Wrong Answer");
    expect(
      resolveSubmissionSummaryVerdict(["Accepted", "Accepted"], { hitBatchCeiling: true })
    ).toBe("Time Limit");
    // Fail-closed on empty or incomplete verdicts
    expect(resolveSubmissionSummaryVerdict([])).toBe("Internal Error");
    expect(resolveSubmissionSummaryVerdict([], { hitBatchCeiling: true })).toBe(
      "Time Limit"
    );
    expect(resolveSubmissionSummaryVerdict(["Accepted"], { expectedTotalTests: 3 })).toBe(
      "Internal Error"
    );
    expect(
      resolveSubmissionSummaryVerdict(["Accepted"], {
        expectedTotalTests: 3,
        hitBatchCeiling: true,
      })
    ).toBe("Time Limit");
  });

  it("strictly rejects client-supplied tests, problemId, and isHidden on SubmitRequestBodySchema", () => {
    const ok = SubmitRequestBodySchema.safeParse({
      language: "python",
      source: "print(1)",
    });
    expect(ok.success).toBe(true);

    expect(
      SubmitRequestBodySchema.safeParse({
        language: "python",
        source: "print(1)",
        tests: [],
      }).success
    ).toBe(false);

    expect(
      SubmitRequestBodySchema.safeParse({
        language: "python",
        source: "print(1)",
        problemId: "65f1a2b3c4d5e6f7a8b9c0d3",
      }).success
    ).toBe(false);

    expect(
      SubmitRequestBodySchema.safeParse({
        language: "python",
        source: "print(1)",
        isHidden: false,
      }).success
    ).toBe(false);
  });

  it("validates RunnerJudgeRequestSchema duplicate test index and ceiling", () => {
    const base = {
      runId: "sub_1",
      language: "python" as const,
      source: "print(1)",
      tests: [
        { index: 0, timeLimitMs: 2000, input: "1", expected: "1" },
        { index: 0, timeLimitMs: 2000, input: "2", expected: "2" },
      ],
    };
    expect(RunnerJudgeRequestSchema.safeParse(base).success).toBe(false);
    expect(
      RunnerJudgeRequestSchema.safeParse({
        ...base,
        batchWallTimeMs: 60_000,
        tests: [{ index: 0, timeLimitMs: 2000, input: "1", expected: "1" }],
      }).success
    ).toBe(false);
  });

  it("validates SubmissionListQuerySchema strictly", () => {
    expect(SubmissionListQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(
      SubmissionListQuerySchema.safeParse({ cursor: "not-an-objectid" }).success
    ).toBe(false);
  });

  it("strips hiddenDetails completely in toSubmissionCandidateDto (INT-5)", () => {
    const dto = toSubmissionCandidateDto(makeBaseDoc());
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("CANARY_");

    expect(dto.perTest[0]).toEqual({
      index: 0,
      isHidden: false,
      verdict: "Accepted",
      timeMs: 100,
      input: "sample-in",
      expected: "sample-exp",
      actual: "sample-exp\n",
      stderr: "",
    });
    expect(dto.perTest[1]).toEqual({
      index: 1,
      isHidden: true,
      verdict: "Accepted",
      timeMs: 150,
      memKb: 12000,
    });
    expect(dto.perTest[2]).toEqual({
      index: 2,
      isHidden: true,
      verdict: "Wrong Answer",
      timeMs: 170,
    });
    expect(Object.keys(dto.perTest[2]!).sort()).toEqual([
      "index",
      "isHidden",
      "timeMs",
      "verdict",
    ]);
  });

  it("rejects leaked hidden fields in SubmissionCandidateDtoSchema.strict()", () => {
    const base = toSubmissionCandidateDto(makeBaseDoc());
    const tampered = {
      ...base,
      perTest: [
        base.perTest[0]!,
        { ...base.perTest[1]!, input: "leak" },
        base.perTest[2]!,
      ],
    };
    expect(SubmissionCandidateDtoSchema.safeParse(tampered).success).toBe(false);
  });

  it("includes both sample and hidden I/O in toSubmissionInterviewerDto (INT-6)", () => {
    const dto = toSubmissionInterviewerDto(makeBaseDoc());
    expect(SubmissionInterviewerDtoSchema.safeParse(dto).success).toBe(true);
    expect(dto.perTest[2]).toMatchObject({
      index: 2,
      isHidden: true,
      verdict: "Wrong Answer",
      input: "CANARY_HIDDEN_IN_2",
      expected: "CANARY_HIDDEN_EXP_2",
      actual: "CANARY_ECHOED_STDIN_2",
      stderr: "CANARY_STDERR_2",
    });
  });

  it("supports queued and running in-flight states without throwing", () => {
    const queuedDoc = makeBaseDoc({
      status: "queued",
      queuePosition: 2,
      passedTests: 0,
      verdictSummary: null,
      compileStderr: null,
      totalDurationMs: null,
      perTest: [],
      sampleDetails: [],
      hiddenDetails: undefined,
      finishedAt: null,
    });
    const cand = toSubmissionCandidateDto(queuedDoc);
    const inter = toSubmissionInterviewerDto(queuedDoc);
    expect(cand.status).toBe("queued");
    expect(cand.queuePosition).toBe(2);
    expect(cand.perTest).toEqual([]);
    expect(inter.status).toBe("queued");
    expect(inter.finishedAt).toBeNull();
  });

  it("caps sampleDetails and compileStderr and strips ANSI escape sequences", () => {
    const huge = "\x1b[31m" + "A".repeat(JUDGE_COMPILE_STDERR_MAX_BYTES + 2048);
    const cleaned = sanitizeCompileStderr(huge);
    expect(cleaned).not.toContain("\x1b");
    expect(Buffer.byteLength(cleaned, "utf8")).toBeLessThanOrEqual(
      JUDGE_COMPILE_STDERR_MAX_BYTES
    );

    const samples = truncateSampleDetailsForStorage([
      {
        index: 0,
        input: "x".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES + 100),
        expected: "y".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES + 100),
        actual: "\x1b[32m" + "z".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES + 100),
        stderr: "\x1b[31merr",
      },
    ]);
    expect(Buffer.byteLength(samples[0]!.input, "utf8")).toBeLessThanOrEqual(
      JUDGE_DETAIL_FIELD_MAX_BYTES
    );
    expect(samples[0]!.actual).not.toContain("\x1b");
    expect(samples[0]!.stderr).toBe("err");
  });

  it("caps hiddenDetails at 64 KiB prioritizing failing tests first", () => {
    const details = [];
    const verdicts = new Map<number, "Accepted" | "Wrong Answer">();
    for (let i = 0; i < 6; i++) {
      details.push({
        index: i,
        input: "a".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES),
        expected: "b".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES),
        actual: "c".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES),
        stderr: "d".repeat(JUDGE_DETAIL_FIELD_MAX_BYTES),
      });
      verdicts.set(i, i === 5 ? "Wrong Answer" : "Accepted");
    }

    const kept = truncateHiddenDetailsForStorage(details, verdicts);
    const totalBytes = kept.reduce(
      (sum, d) =>
        sum +
        Buffer.byteLength(d.input, "utf8") +
        Buffer.byteLength(d.expected, "utf8") +
        Buffer.byteLength(d.actual, "utf8") +
        Buffer.byteLength(d.stderr, "utf8"),
      0
    );
    expect(totalBytes).toBeLessThanOrEqual(JUDGE_HIDDEN_DETAILS_TOTAL_MAX_BYTES);
    // Failing test #5 MUST be retained even though it appeared last
    expect(kept.some((d) => d.index === 5)).toBe(true);
    expect(kept.length).toBeLessThan(details.length);
  });
});
