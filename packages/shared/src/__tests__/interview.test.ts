import { describe, expect, it } from "vitest";
import {
  INTERVIEW_EXTEND_MAX_SEC,
  INTERVIEW_EXTEND_MIN_SEC,
  INTERVIEW_TIME_LIMIT_DEFAULT_SEC,
  INTERVIEW_TOTAL_MAX_SEC,
  InterviewReadyRequestSchema,
  InterviewSettingsPatchSchema,
  InterviewTimerActionSchema,
  computeRemainingMs,
  formatTimerLabel,
  toInterviewStateDto,
} from "../interview/index.js";

describe("@pairprep/shared/interview", () => {
  it("formats MM:SS under 60 min and HH:MM:SS at or above 60 min", () => {
    expect(formatTimerLabel(0)).toBe("00:00");
    expect(formatTimerLabel(-5000)).toBe("00:00");
    expect(formatTimerLabel(1)).toBe("00:01");
    expect(formatTimerLabel(59_001)).toBe("01:00");
    expect(formatTimerLabel(45 * 60 * 1000)).toBe("45:00");
    expect(formatTimerLabel(59 * 60 * 1000 + 59 * 1000)).toBe("59:59");
    expect(formatTimerLabel(60 * 60 * 1000)).toBe("01:00:00");
    expect(formatTimerLabel(90 * 60 * 1000 + 5000)).toBe("01:30:05");
    expect(formatTimerLabel(INTERVIEW_TOTAL_MAX_SEC * 1000)).toBe("04:00:00");
  });

  it("computes remaining time strictly from serverEndsAt and serverOffsetMs", () => {
    const endsAt = "2026-12-26T12:45:00.000Z";
    const serverNow = Date.parse("2026-12-26T12:00:00.000Z");
    const skewedClientNow = serverNow + 10 * 60 * 1000; // +10 min clock skew
    const offset = serverNow - skewedClientNow;

    expect(
      computeRemainingMs(
        { timerState: "running", timerEndsAt: endsAt, timerRemainingMs: 0 },
        skewedClientNow,
        offset
      )
    ).toBe(45 * 60 * 1000);

    expect(
      computeRemainingMs(
        { timerState: "paused", timerEndsAt: null, timerRemainingMs: 123_456 },
        skewedClientNow,
        offset
      )
    ).toBe(123_456);

    expect(
      computeRemainingMs(
        { timerState: "expired", timerEndsAt: endsAt, timerRemainingMs: 5000 },
        serverNow,
        0
      )
    ).toBe(0);

    expect(
      computeRemainingMs(
        { timerState: "stopped", timerEndsAt: endsAt, timerRemainingMs: 5000 },
        serverNow,
        0
      )
    ).toBe(0);
  });

  it("enforces strict Zod validation on interview requests", () => {
    expect(InterviewReadyRequestSchema.safeParse({ ready: true }).success).toBe(true);
    expect(InterviewReadyRequestSchema.safeParse({ ready: true, extra: 1 }).success).toBe(
      false
    );

    expect(InterviewTimerActionSchema.safeParse({ action: "pause" }).success).toBe(true);
    expect(InterviewTimerActionSchema.safeParse({ action: "resume" }).success).toBe(true);
    expect(
      InterviewTimerActionSchema.safeParse({
        action: "extend",
        extendSec: INTERVIEW_EXTEND_MIN_SEC,
      }).success
    ).toBe(true);
    expect(
      InterviewTimerActionSchema.safeParse({
        action: "extend",
        extendSec: INTERVIEW_EXTEND_MAX_SEC + 1,
      }).success
    ).toBe(false);
    expect(
      InterviewTimerActionSchema.safeParse({ action: "pause", extendSec: 60 }).success
    ).toBe(false);

    // Reject empty {} and unknown candidateReady on settings patch
    expect(InterviewSettingsPatchSchema.safeParse({}).success).toBe(false);
    expect(InterviewSettingsPatchSchema.safeParse({ candidateReady: true }).success).toBe(
      false
    );
    expect(
      InterviewSettingsPatchSchema.safeParse({
        candidateCanEdit: false,
        autocompleteEnabled: false,
      }).success
    ).toBe(true);
  });

  it("normalizes default interview DTO fields safely", () => {
    const dto = toInterviewStateDto({});
    expect(dto).toEqual({
      timerState: "idle",
      timeLimitSec: INTERVIEW_TIME_LIMIT_DEFAULT_SEC,
      timerEndsAt: null,
      timerRemainingMs: INTERVIEW_TIME_LIMIT_DEFAULT_SEC * 1000,
      timerPausedAt: null,
      candidateReady: false,
      candidateCanEdit: true,
      autocompleteEnabled: true,
    });
  });

  it("computes live timerRemainingMs when timerState is running", () => {
    const now = new Date("2026-12-26T12:15:00.000Z");
    const endsAt = new Date("2026-12-26T12:45:00.000Z");
    const dto = toInterviewStateDto(
      {
        timeLimitSec: 2700,
        timerState: "running",
        timerEndsAt: endsAt,
        timerRemainingMs: 2_700_000, // stale persisted value must be ignored while running
      },
      now
    );
    expect(dto.timerRemainingMs).toBe(30 * 60 * 1000);
    expect(dto.timerEndsAt).toBe("2026-12-26T12:45:00.000Z");
  });
});
