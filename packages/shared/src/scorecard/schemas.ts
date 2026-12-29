import { z } from "zod";
import {
  REFLECTION_NOTES_MAX_CHARS,
  SCORECARD_COMMENTS_MAX_CHARS,
  SCORECARD_RATING_MAX,
  SCORECARD_RATING_MIN,
} from "./index.js";

const ratingField = z
  .number()
  .int()
  .min(SCORECARD_RATING_MIN)
  .max(SCORECARD_RATING_MAX)
  .optional();

export const ScorecardScoresSchema = z
  .object({
    problemSolving: ratingField,
    codeQuality: ratingField,
    communication: ratingField,
    edgeCases: ratingField,
  })
  .strict();

export const ScorecardPutBodySchema = z
  .object({
    scores: ScorecardScoresSchema.optional(),
    comments: z.string().max(SCORECARD_COMMENTS_MAX_CHARS).optional(),
    expectedVersion: z.number().int().min(0).optional(),
  })
  .strict();

export const ReflectionPutBodySchema = z
  .object({
    notes: z.string().max(REFLECTION_NOTES_MAX_CHARS),
  })
  .strict();

export const ShareTokenParamSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, {
  message: "Invalid share token",
});
