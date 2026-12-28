import { z } from "zod";

export const AuthorInfoSchema = z
  .object({
    actorId: z.string().min(1).max(128),
    displayName: z.string().min(1).max(120),
    isGuest: z.boolean(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    initial: z.string().min(1).max(8),
    labelSuffix: z.string().min(1).max(16).optional(),
  })
  .strict();

export const RoomAuthorshipResponseSchema = z
  .object({
    roomId: z.string().min(1).max(128),
    authors: z.array(AuthorInfoSchema),
    clientMap: z.record(z.string().regex(/^\d+$/), z.string().min(1).max(128)),
  })
  .strict();

export const AuthorJoinedPayloadSchema = z
  .object({
    roomId: z.string().min(1).max(128),
    clientId: z.number().int().nonnegative(),
    actorId: z.string().min(1).max(128),
    displayName: z.string().min(1).max(120),
    isGuest: z.boolean(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    initial: z.string().min(1).max(8),
  })
  .strict();
