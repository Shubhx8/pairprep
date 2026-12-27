import { z } from "zod";

/**
 * Server- and test-only strict Zod schemas for Follow Mode Socket.IO events.
 * Do NOT import this subpath from `apps/web/src/`.
 */

const FollowObjectIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Must be a valid 24-character hexadecimal ObjectId");

export const FollowStartPayloadSchema = z
  .object({
    roomId: FollowObjectIdSchema,
    targetMemberId: z.string().trim().min(1).max(64),
  })
  .strict();

export type FollowStartPayloadInput = z.infer<typeof FollowStartPayloadSchema>;

export const FollowStopPayloadSchema = z
  .object({
    roomId: FollowObjectIdSchema,
    targetMemberId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type FollowStopPayloadInput = z.infer<typeof FollowStopPayloadSchema>;

export const FollowUpdatedPayloadSchema = z
  .object({
    roomId: FollowObjectIdSchema,
    followerMemberId: z.string().min(1).max(64),
    followerName: z.string().min(1).max(120),
    active: z.boolean(),
  })
  .strict();

export type FollowUpdatedPayloadInput = z.infer<typeof FollowUpdatedPayloadSchema>;
