import { z } from "zod";
import { REPLAY_DEFAULT_PAGE_LIMIT, REPLAY_MAX_PAGE_LIMIT } from "./index.js";

/**
 * Server-only Zod schemas for `GET /api/v1/rooms/:slug/replay`.
 * Kept separate from `@pairprep/shared/replay` so Zod stays out of frontend chunks.
 */
export const ReplayQuerySchema = z
  .object({
    afterSeq: z.coerce.number().int().min(0).default(0),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(REPLAY_MAX_PAGE_LIMIT)
      .default(REPLAY_DEFAULT_PAGE_LIMIT),
    share: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

export const ReplaySnapshotQuerySchema = z
  .object({
    share: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

export const ReplaySnapshotSeqParamSchema = z.coerce.number().int().min(0);

export type ReplayQuery = z.infer<typeof ReplayQuerySchema>;
