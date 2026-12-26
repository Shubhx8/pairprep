import { z } from "zod";

export const INTERVIEW_TIME_LIMIT_MIN_SEC = 300;
export const INTERVIEW_TIME_LIMIT_MAX_SEC = 10800;
export const INTERVIEW_TIME_LIMIT_DEFAULT_SEC = 2700;
export const INTERVIEW_EXTEND_MIN_SEC = 60;
export const INTERVIEW_EXTEND_MAX_SEC = 3600;
export const INTERVIEW_TOTAL_MAX_SEC = 14400;

export const INTERVIEW_TIME_LIMIT_PRESETS_SEC = [900, 1800, 2700, 3600, 5400] as const;

export const INTERVIEW_EVENT_NAMES = {
  STATE: "interview:state",
  SETTINGS_CHANGED: "interview:settings_changed",
  SESSION_START: "session:start",
  SESSION_END: "session:end",
  TIMER_START: "timer:start",
  TIMER_PAUSE: "timer:pause",
  TIMER_EXTEND: "timer:extend",
  TIMER_SYNC: "timer:sync",
} as const;

export type InterviewTimerState = "idle" | "running" | "paused" | "expired" | "stopped";

export const InterviewTimerStateSchema = z.enum([
  "idle",
  "running",
  "paused",
  "expired",
  "stopped",
]);

export const InterviewStateDtoSchema = z
  .object({
    timerState: InterviewTimerStateSchema,
    timeLimitSec: z
      .number()
      .int()
      .min(INTERVIEW_TIME_LIMIT_MIN_SEC)
      .max(INTERVIEW_TOTAL_MAX_SEC),
    timerEndsAt: z.string().datetime().nullable(),
    timerRemainingMs: z.number().int().nonnegative(),
    timerPausedAt: z.string().datetime().nullable().optional(),
    candidateReady: z.boolean(),
    candidateCanEdit: z.boolean(),
    autocompleteEnabled: z.boolean(),
  })
  .strict();

export type InterviewStateDto = z.infer<typeof InterviewStateDtoSchema>;

export const TimerSyncPayloadSchema = z
  .object({
    roomId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    serverNow: z.string().datetime(),
    timerState: InterviewTimerStateSchema,
    timeLimitSec: z
      .number()
      .int()
      .min(INTERVIEW_TIME_LIMIT_MIN_SEC)
      .max(INTERVIEW_TOTAL_MAX_SEC),
    timerEndsAt: z.string().datetime().nullable(),
    timerRemainingMs: z.number().int().nonnegative(),
  })
  .strict();

export type TimerSyncPayload = z.infer<typeof TimerSyncPayloadSchema>;

export const InterviewReadyRequestSchema = z
  .object({
    ready: z.boolean(),
  })
  .strict();

export type InterviewReadyRequest = z.infer<typeof InterviewReadyRequestSchema>;

export const InterviewTimerActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
  z
    .object({
      action: z.literal("extend"),
      extendSec: z
        .number()
        .int()
        .min(INTERVIEW_EXTEND_MIN_SEC)
        .max(INTERVIEW_EXTEND_MAX_SEC),
    })
    .strict(),
]);

export type InterviewTimerAction = z.infer<typeof InterviewTimerActionSchema>;

export const InterviewSettingsPatchSchema = z
  .object({
    candidateCanEdit: z.boolean().optional(),
    autocompleteEnabled: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.candidateCanEdit !== undefined || data.autocompleteEnabled !== undefined,
    {
      message:
        "At least one setting (candidateCanEdit or autocompleteEnabled) is required",
    }
  );

export type InterviewSettingsPatch = z.infer<typeof InterviewSettingsPatchSchema>;

export const InterviewSettingsChangedPayloadSchema = z
  .object({
    roomId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    candidateCanEdit: z.boolean(),
    autocompleteEnabled: z.boolean(),
  })
  .strict();

export type InterviewSettingsChangedPayload = z.infer<
  typeof InterviewSettingsChangedPayloadSchema
>;

export const InterviewStateEventPayloadSchema = z
  .object({
    roomId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    serverNow: z.string().datetime(),
    interview: InterviewStateDtoSchema,
  })
  .strict();

export type InterviewStateEventPayload = z.infer<typeof InterviewStateEventPayloadSchema>;

export const SessionStartEventPayloadSchema = z
  .object({
    roomId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    startedAt: z.string().datetime(),
    serverNow: z.string().datetime(),
    interview: InterviewStateDtoSchema,
  })
  .strict();

export type SessionStartEventPayload = z.infer<typeof SessionStartEventPayloadSchema>;

export const SessionEndEventPayloadSchema = z
  .object({
    roomId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    reason: z.enum(["manual", "timer_expired"]),
    endedAt: z.string().datetime(),
    serverNow: z.string().datetime(),
  })
  .strict();

export type SessionEndEventPayload = z.infer<typeof SessionEndEventPayloadSchema>;

/**
 * Pure drift-free countdown calculation.
 * Never mutates a local tick counter; always derives remaining time from serverNow offset.
 */
export function computeRemainingMs(
  state: {
    timerState: InterviewTimerState;
    timerEndsAt: string | Date | null | undefined;
    timerRemainingMs: number;
  },
  nowMs: number,
  serverOffsetMs = 0
): number {
  if (state.timerState === "expired" || state.timerState === "stopped") {
    return 0;
  }
  if (state.timerState === "paused" || state.timerState === "idle") {
    return Math.max(0, Math.round(state.timerRemainingMs));
  }
  if (!state.timerEndsAt) {
    return 0;
  }
  const endsAtMs =
    typeof state.timerEndsAt === "string"
      ? Date.parse(state.timerEndsAt)
      : state.timerEndsAt.getTime();
  if (!Number.isFinite(endsAtMs)) {
    return 0;
  }
  const serverAdjustedNowMs = nowMs + serverOffsetMs;
  return Math.max(0, Math.round(endsAtMs - serverAdjustedNowMs));
}

/**
 * Formats remaining milliseconds as:
 * - MM:SS strictly under 60 minutes (< 3,600,000 ms)
 * - HH:MM:SS at or above 60 minutes (>= 3,600,000 ms)
 * Uses ceiling rounding to whole seconds so 00:00 appears only at true expiry.
 */
export function formatTimerLabel(remainingMs: number): string {
  const clampedMs = Math.max(0, remainingMs);
  const totalSec = Math.ceil(clampedMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export interface RoomInterviewFieldsLike {
  timeLimitSec?: number;
  timerState?: InterviewTimerState;
  timerEndsAt?: Date | string | null;
  timerRemainingMs?: number;
  timerPausedAt?: Date | string | null;
  settings?: {
    autocompleteEnabled?: boolean;
    candidateCanEdit?: boolean;
    candidateReady?: boolean;
  } | null;
}

export function toInterviewStateDto(
  room: RoomInterviewFieldsLike,
  now = new Date()
): InterviewStateDto {
  const timeLimitSec = room.timeLimitSec ?? INTERVIEW_TIME_LIMIT_DEFAULT_SEC;
  const timerState: InterviewTimerState = room.timerState ?? "idle";
  const timerEndsAt =
    room.timerEndsAt instanceof Date
      ? room.timerEndsAt.toISOString()
      : typeof room.timerEndsAt === "string"
        ? room.timerEndsAt
        : null;
  const timerPausedAt =
    room.timerPausedAt instanceof Date
      ? room.timerPausedAt.toISOString()
      : typeof room.timerPausedAt === "string"
        ? room.timerPausedAt
        : null;
  const timerRemainingMs =
    timerState === "running" && timerEndsAt
      ? computeRemainingMs(
          { timerState, timerEndsAt, timerRemainingMs: 0 },
          now.getTime(),
          0
        )
      : typeof room.timerRemainingMs === "number" &&
          Number.isFinite(room.timerRemainingMs)
        ? Math.max(0, Math.round(room.timerRemainingMs))
        : timerState === "expired" || timerState === "stopped"
          ? 0
          : timeLimitSec * 1000;

  return {
    timerState,
    timeLimitSec,
    timerEndsAt,
    timerRemainingMs,
    ...(timerPausedAt ? { timerPausedAt } : { timerPausedAt: null }),
    candidateReady: room.settings?.candidateReady === true,
    candidateCanEdit: room.settings?.candidateCanEdit !== false,
    autocompleteEnabled: room.settings?.autocompleteEnabled !== false,
  };
}
