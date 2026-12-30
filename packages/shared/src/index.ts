import { z } from "zod";

/**
 * Basic Ping/Status schema used for initial monorepo wiring validation
 */
export const PingResponseSchema = z.object({
  status: z.literal("ok"),
  message: z.string(),
  timestamp: z.string(),
  environment: z.enum(["development", "production", "test"]),
});

export type PingResponse = z.infer<typeof PingResponseSchema>;

/**
 * PRD 8.4 / OBS-4 & T03: Health endpoint schema
 * Returns status, uptimeSec, version, and database state ("ok" | "down")
 */
export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded", "down"]),
  uptimeSec: z.number().nonnegative(),
  version: z.string(),
  gitSha: z.string().optional(),
  db: z.enum(["ok", "down"]).default("ok"),
  uptime: z.number().nonnegative().optional(),
  timestamp: z.string().optional(),
  sandbox: z.enum(["ok", "busy", "degraded", "unavailable"]).optional(),
  queue: z
    .object({
      active: z.number().int().nonnegative(),
      waiting: z.number().int().nonnegative(),
    })
    .optional(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * PRD 6.1 / 12: User Roles in system
 */
export const UserRoleTypeSchema = z.enum(["user", "owner-admin"]);
export type UserRoleType = z.infer<typeof UserRoleTypeSchema>;

/**
 * UserPrivateDto: includes email, used ONLY for GET /me (PRD Section 12 & T03 User Review)
 * Contains exactly: id, provider, displayName, avatarUrl, email, role, createdAt.
 */
export const UserPrivateDtoSchema = z
  .object({
    id: z.string(),
    provider: z.enum(["google", "github"]),
    displayName: z.string(),
    avatarUrl: z.string().optional(),
    email: z.string().email().nullable(),
    role: UserRoleTypeSchema,
    createdAt: z.string(),
  })
  .strict();

export type UserPrivateDto = z.infer<typeof UserPrivateDtoSchema>;

/**
 * UserPublicDto: excludes email completely, used everywhere else to prevent accidental email leaks
 */
export const UserPublicDtoSchema = z
  .object({
    id: z.string(),
    displayName: z.string(),
    avatarUrl: z.string().optional(),
    role: UserRoleTypeSchema,
    createdAt: z.string(),
  })
  .strict();

export type UserPublicDto = z.infer<typeof UserPublicDtoSchema>;

/**
 * Runtime mapping to ensure private fields (like email, providerId, disabled) are stripped
 * and only the exact private DTO fields are returned. Never serializes a Mongoose doc directly.
 */
export function toUserPrivateDto(user: {
  id?: string;
  _id?: unknown;
  provider: "google" | "github";
  displayName: string;
  avatarUrl?: string;
  email?: string | null;
  role: z.infer<typeof UserRoleTypeSchema>;
  createdAt: string | Date;
}): UserPrivateDto {
  const userId = user.id ? String(user.id) : String(user._id ?? "");
  const dto: Record<string, unknown> = {
    id: userId,
    provider: user.provider,
    displayName: user.displayName,
    email: user.email ?? null,
    role: user.role,
    createdAt:
      typeof user.createdAt === "string" ? user.createdAt : user.createdAt.toISOString(),
  };
  if (user.avatarUrl) {
    dto.avatarUrl = user.avatarUrl;
  }
  return UserPrivateDtoSchema.parse(dto);
}

/**
 * Runtime mapping to ensure private fields (like email) are stripped and never cross network boundaries.
 */
export function toUserPublicDto(user: {
  id?: string;
  _id?: unknown;
  displayName: string;
  avatarUrl?: string;
  role: z.infer<typeof UserRoleTypeSchema>;
  createdAt: string | Date;
}): UserPublicDto {
  const userId = user.id ? String(user.id) : String(user._id ?? "");
  const dto: Record<string, unknown> = {
    id: userId,
    displayName: user.displayName,
    role: user.role,
    createdAt:
      typeof user.createdAt === "string" ? user.createdAt : user.createdAt.toISOString(),
  };
  if (user.avatarUrl) {
    dto.avatarUrl = user.avatarUrl;
  }
  return UserPublicDtoSchema.parse(dto);
}

/**
 * Strips control and formatting characters (\p{Cc}\p{Cf}), applies Unicode NFC normalization, and trims whitespace.
 */
export function sanitizeDisplayName(val: string): string {
  return val
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
}

/**
 * PRD 6.1 AUTH-5 / T04: Display Name update schema
 * Display name 1 to 40 code points after trimming, strip control characters, reject empty, strict mode.
 */
export const UpdateProfileDtoSchema = z
  .object({
    displayName: z
      .string()
      .transform(sanitizeDisplayName)
      .refine((val) => [...val].length >= 1 && [...val].length <= 40, {
        message: "Display name must be between 1 and 40 characters after trimming",
      }),
  })
  .strict();

export type UpdateProfileDto = z.infer<typeof UpdateProfileDtoSchema>;

/**
 * PRD 6.2 / 12: Supported Room Member Roles
 */
export const UserRoleSchema = z.enum([
  "owner",
  "interviewer",
  "candidate",
  "editor",
  "viewer",
]);

export type UserRole = z.infer<typeof UserRoleSchema>;

/**
 * PRD 6.4: Supported Execution Languages
 */
export const SupportedLanguageSchema = z.enum(["python", "cpp", "javascript"]);

export type SupportedLanguage = z.infer<typeof SupportedLanguageSchema>;

/**
 * PRD 6.2 / 12: Room Type and Lifecycle Status
 */
export const RoomTypeSchema = z.enum(["practice", "interview"]);
export type RoomType = z.infer<typeof RoomTypeSchema>;

export const RoomStatusSchema = z.enum(["open", "live", "ended", "archived", "deleted"]);
export type RoomStatus = z.infer<typeof RoomStatusSchema>;

/**
 * PRD 6.7 / 7.6: Okabe-Ito color-blind-safe palette for participants and cursors (max 6).
 * Every color achieves >= 5.0:1 WCAG AA contrast when paired with getReadableForeground().
 * Note: Colors are ephemeral UI/awareness state in Yjs, not persisted in the database model.
 */
export const PARTICIPANT_PALETTE = [
  "#0072B2", // Blue (5.19:1 vs #FFFFFF)
  "#009E73", // Bluish green (5.68:1 vs #090D16)
  "#E69F00", // Orange (8.63:1 vs #090D16)
  "#CC79A7", // Reddish purple (6.35:1 vs #090D16)
  "#56B4E9", // Sky blue (8.42:1 vs #090D16)
  "#D55E00", // Vermilion (5.02:1 vs #090D16)
] as const;

/**
 * Deterministic color assignment from PARTICIPANT_PALETTE using a stable 32-bit string hash.
 * Ensures a participant keeps the same color even when other members join or leave.
 */
export function getParticipantColor(identifier: string): string {
  let hash = 0;
  for (let i = 0; i < identifier.length; i++) {
    hash = (hash << 5) - hash + identifier.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % PARTICIPANT_PALETTE.length;
  return PARTICIPANT_PALETTE[index] ?? PARTICIPANT_PALETTE[0];
}

function relativeLuminanceHex(hex: string): number {
  const clean = hex.trim().replace("#", "");
  const expanded =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return 0;
  const num = parseInt(expanded, 16);
  const channels = [(num >> 16) & 255, (num >> 8) & 255, num & 255].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/**
 * Picks a WCAG AA high-contrast foreground (#090d16 or #ffffff) for a given hex background.
 */
export function getReadableForeground(bgHex: string): "#090d16" | "#ffffff" {
  const bgLum = relativeLuminanceHex(bgHex);
  const darkLum = relativeLuminanceHex("#090d16");
  const whiteLum = 1.0;
  const darkRatio = (Math.max(bgLum, darkLum) + 0.05) / (Math.min(bgLum, darkLum) + 0.05);
  const whiteRatio =
    (Math.max(bgLum, whiteLum) + 0.05) / (Math.min(bgLum, whiteLum) + 0.05);
  return darkRatio >= whiteRatio ? "#090d16" : "#ffffff";
}

/**
 * PRD 6.2 / 12: Room Member Schema (UI representation)
 */
export const RoomMemberSchema = z.object({
  id: z.string(),
  displayName: z.string().min(1).max(40),
  role: UserRoleSchema,
  color: z.string().optional(), // Ephemeral presentation only; not in DB model
  isGuest: z.boolean(),
  joinedAt: z.string(),
  lastSeenAt: z.string().optional(),
});

export type RoomMember = z.infer<typeof RoomMemberSchema>;

/**
 * Database / API DTO for Room Member (strictly excludes color per T03)
 */
export const RoomMemberDtoSchema = z.object({
  roomId: z.string(),
  memberId: z.string(),
  displayName: z.string(),
  role: UserRoleSchema,
  isGuest: z.boolean(),
  joinedAt: z.string(),
  lastSeenAt: z.string().optional(),
});

export type RoomMemberDto = z.infer<typeof RoomMemberDtoSchema>;

/**
 * PRD 6.2 / 12: Full Room Model Schema
 */
export const RoomSchema = z.object({
  id: z.string(),
  slug: z.string().min(16), // At least 128-bit unguessable slug (PRD ROOM-1)
  title: z.string().min(1).max(100),
  type: RoomTypeSchema,
  language: SupportedLanguageSchema,
  status: RoomStatusSchema,
  ownerId: z.string(),
  problemId: z.string().optional(),
  timeLimitSec: z.number().min(300).max(14400).optional(),
  members: z.array(RoomMemberSchema).max(6), // PRD ROOM-4: max 6 participants
  createdAt: z.string(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
});

export type Room = z.infer<typeof RoomSchema>;

/**
 * PRD 12: Guest DTO Schema (auto-expires after 7 days)
 */
export const GuestDtoSchema = z.object({
  id: z.string(),
  displayName: z.string().min(1).max(40),
  roomId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
});

export type GuestDto = z.infer<typeof GuestDtoSchema>;

/**
 * PRD 12: Document Update DTO Schema (append-only log)
 */
export const DocUpdateDtoSchema = z.object({
  roomId: z.string(),
  seq: z.number().int().nonnegative(),
  authorId: z.string(),
  ts: z.string(),
  size: z.number().int().nonnegative(),
});

export type DocUpdateDto = z.infer<typeof DocUpdateDtoSchema>;

/**
 * PRD 12: Document Snapshot DTO Schema
 */
export const DocSnapshotDtoSchema = z.object({
  roomId: z.string(),
  seq: z.number().int().nonnegative(),
  ts: z.string(),
  text: z.string(),
});

export type DocSnapshotDto = z.infer<typeof DocSnapshotDtoSchema>;

/**
 * PRD 12: Room Message DTO Schema (max 1000 characters)
 */
export const MessageDtoSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  authorId: z.string(),
  authorName: z.string().optional(),
  seq: z.number().int().nonnegative().optional(),
  clientMsgId: z.string().optional(),
  text: z.string().max(1000),
  ts: z.string(),
  kind: z.enum(["user", "system"]),
  opId: z.string().optional(),
  recipientIds: z.array(z.string()).optional(),
  excludedRecipientIds: z.array(z.string()).optional(),
  deliveredTo: z.array(z.string()).optional(),
  readBy: z.array(z.string()).optional(),
});

export type MessageDto = z.infer<typeof MessageDtoSchema>;

/**
 * PRD 12: Client Map DTO Schema (Yjs clientId mapping)
 */
export const ClientMapDtoSchema = z.object({
  roomId: z.string(),
  clientId: z.number().int(),
  actorId: z.string(),
  connectedAt: z.string(),
});

export type ClientMapDto = z.infer<typeof ClientMapDtoSchema>;

/**
 * PRD 12: Event Log DTO Schema
 */
export const EventDtoSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  userId: z.string(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()).optional(),
  ts: z.string(),
});

export type EventDto = z.infer<typeof EventDtoSchema>;

/**
 * PRD 6.6 / 12 & AD-3: Idempotency Key DTO Schema
 */
export const IdempotencyDtoSchema = z.object({
  key: z.string(),
  actorId: z.string(),
  route: z.string(),
  createdAt: z.string(),
});

export type IdempotencyDto = z.infer<typeof IdempotencyDtoSchema>;

/**
 * Strips control and formatting characters (\p{Cc}\p{Cf}), applies Unicode NFC normalization, and trims whitespace.
 */
export function sanitizeTitle(val: string): string {
  return val
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
}

/**
 * PRD 13.1: API Request & Response Schemas
 */
export const CreateRoomRequestSchema = z.object({
  title: z
    .string()
    .transform(sanitizeTitle)
    .refine((val) => val.length >= 1 && val.length <= 100, {
      message: "Title must be between 1 and 100 characters after trimming",
    }),
  type: RoomTypeSchema.default("practice"),
  language: SupportedLanguageSchema.default("python"),
  timeLimitSec: z.number().int().min(300).max(10800).optional(),
  problemId: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{24}$|^[a-z0-9-]+$/, "Invalid problem identifier")
    .optional(),
  ownerName: z.string().trim().min(1).max(40).default("Anonymous Host"),
});

export type CreateRoomRequest = z.infer<typeof CreateRoomRequestSchema>;

export const JoinRoomRequestSchema = z.object({
  displayName: z
    .string()
    .transform(sanitizeDisplayName)
    .refine((val) => [...val].length >= 1 && [...val].length <= 40, {
      message: "Display name must be between 1 and 40 characters after trimming",
    }),
  role: z.enum(["editor", "viewer"]).optional(),
});

export type JoinRoomRequest = z.infer<typeof JoinRoomRequestSchema>;

export const UpdateMemberRoleRequestSchema = z.object({
  role: z.enum(["editor", "viewer"]),
});

export type UpdateMemberRoleRequest = z.infer<typeof UpdateMemberRoleRequestSchema>;

export const RoomMemberDetailDtoSchema = z
  .object({
    id: z.string(), // membership document _id
    memberId: z.string().optional(),
    displayName: z.string(),
    role: UserRoleSchema,
    isGuest: z.boolean(),
    joinedAt: z.string(),
    lastSeenAt: z.string().optional(),
    isOnline: z.boolean().optional(),
  })
  .strict();

export type RoomMemberDetailDto = z.infer<typeof RoomMemberDetailDtoSchema>;

export const RoomDtoSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    title: z.string(),
    type: RoomTypeSchema,
    language: SupportedLanguageSchema,
    status: RoomStatusSchema,
    ownerId: z.string(),
    problemId: z.string().optional(),
    timeLimitSec: z.number().optional(),
    memberCount: z.number().int().min(1).max(6),
    createdAt: z.string(),
    startedAt: z.string().optional(),
    endedAt: z.string().optional(),
    lastActivityAt: z.string().optional(),
  })
  .strict();

export type RoomDto = z.infer<typeof RoomDtoSchema>;

export const PublicRoomDtoSchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    type: RoomTypeSchema,
    language: SupportedLanguageSchema,
    status: RoomStatusSchema,
    memberCount: z.number().int().min(1).max(6),
    createdAt: z.string(),
  })
  .strict();

export type PublicRoomDto = z.infer<typeof PublicRoomDtoSchema>;

export const RoomResponseSchema = z.object({
  room: RoomDtoSchema,
  currentMember: RoomMemberDetailDtoSchema.optional(),
  members: z.array(RoomMemberDetailDtoSchema).max(6).optional(),
  onlineMemberCount: z.number().int().min(0).max(6).optional(),
});

export type RoomResponse = z.infer<typeof RoomResponseSchema>;

export const RoomCursorSchema = z
  .string()
  .max(200)
  .refine(
    (val) => {
      try {
        const jsonStr = Buffer.from(val, "base64url").toString("utf-8");
        const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
        return (
          typeof parsed === "object" &&
          parsed !== null &&
          typeof parsed["id"] === "string" &&
          typeof parsed["joinedAt"] === "string" &&
          !isNaN(Date.parse(parsed["joinedAt"] as string))
        );
      } catch {
        return false;
      }
    },
    { message: "Invalid pagination cursor" }
  );

export const RoomListQuerySchema = z.object({
  cursor: RoomCursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type RoomListQuery = z.infer<typeof RoomListQuerySchema>;

export const RoomListProblemMetaSchema = z.object({
  title: z.string(),
  difficulty: z.enum(["easy", "medium", "hard"]),
  slug: z.string(),
});

export type RoomListProblemMeta = z.infer<typeof RoomListProblemMetaSchema>;

export const RoomListResponseSchema = z.object({
  rooms: z.array(RoomDtoSchema).max(50),
  nextCursor: z.string().optional(),
  problemMeta: z.record(z.string(), RoomListProblemMetaSchema).optional(),
});

export type RoomListResponse = z.infer<typeof RoomListResponseSchema>;

/**
 * Standard unified API error format:
 * { "error": { "code": "STABLE_CODE", "message": "...", "requestId": "..." } }
 */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

export const ApiErrorResponseSchema = ApiErrorSchema;
export type ApiErrorResponse = ApiError;

export function toRoomDto(room: {
  _id?: unknown;
  id?: string;
  slug: string;
  title: string;
  type: "practice" | "interview";
  language: "python" | "cpp" | "javascript";
  status: RoomStatus;
  ownerId: string;
  problemId?: string;
  timeLimitSec?: number;
  memberCount?: number;
  createdAt: string | Date;
  startedAt?: string | Date;
  endedAt?: string | Date;
  lastActivityAt?: string | Date;
}): RoomDto {
  const roomId = room.id ? String(room.id) : String(room._id ?? "");
  const dto: Record<string, unknown> = {
    id: roomId,
    slug: room.slug,
    title: room.title,
    type: room.type,
    language: room.language,
    status: room.status,
    ownerId: room.ownerId,
    memberCount: room.memberCount ?? 1,
    createdAt:
      typeof room.createdAt === "string" ? room.createdAt : room.createdAt.toISOString(),
  };

  if (room.problemId != null) dto["problemId"] = String(room.problemId);
  if (room.timeLimitSec !== undefined) dto["timeLimitSec"] = room.timeLimitSec;
  if (room.startedAt) {
    dto["startedAt"] =
      typeof room.startedAt === "string" ? room.startedAt : room.startedAt.toISOString();
  }
  if (room.endedAt) {
    dto["endedAt"] =
      typeof room.endedAt === "string" ? room.endedAt : room.endedAt.toISOString();
  }
  if (room.lastActivityAt) {
    dto["lastActivityAt"] =
      typeof room.lastActivityAt === "string"
        ? room.lastActivityAt
        : room.lastActivityAt.toISOString();
  }

  return RoomDtoSchema.parse(dto);
}

export function toPublicRoomDto(room: {
  slug: string;
  title: string;
  type: "practice" | "interview";
  language: "python" | "cpp" | "javascript";
  status: RoomStatus;
  memberCount?: number;
  createdAt: string | Date;
}): PublicRoomDto {
  return PublicRoomDtoSchema.parse({
    slug: room.slug,
    title: room.title,
    type: room.type,
    language: room.language,
    status: room.status,
    memberCount: room.memberCount ?? 1,
    createdAt:
      typeof room.createdAt === "string" ? room.createdAt : room.createdAt.toISOString(),
  });
}

export function toRoomMemberDto(
  member: {
    _id?: unknown;
    id?: string;
    memberId?: string;
    displayName: string;
    role: "owner" | "interviewer" | "candidate" | "editor" | "viewer";
    isGuest: boolean;
    joinedAt: string | Date;
    lastSeenAt?: string | Date;
  },
  options?: { isOnline?: boolean }
): RoomMemberDetailDto {
  const memberDocId = member._id ? String(member._id) : String(member.id ?? "");
  const dto: Record<string, unknown> = {
    id: memberDocId,
    displayName: member.displayName,
    role: member.role,
    isGuest: member.isGuest,
    joinedAt:
      typeof member.joinedAt === "string"
        ? member.joinedAt
        : member.joinedAt.toISOString(),
  };

  if (member.memberId) {
    dto["memberId"] = String(member.memberId);
  }

  if (member.lastSeenAt) {
    dto["lastSeenAt"] =
      typeof member.lastSeenAt === "string"
        ? member.lastSeenAt
        : member.lastSeenAt.toISOString();
  }

  if (options && typeof options.isOnline === "boolean") {
    dto["isOnline"] = options.isOnline;
  }

  return RoomMemberDetailDtoSchema.parse(dto);
}

export function toMessageDto(msg: {
  _id?: unknown;
  id?: string;
  roomId: string;
  authorId: string;
  authorName?: string;
  seq?: number;
  clientMsgId?: string;
  text: string;
  ts: string | Date;
  kind?: "user" | "system";
  opId?: string;
  recipientIds?: string[];
  excludedRecipientIds?: string[];
  deliveredTo?: string[];
  readBy?: string[];
}): MessageDto {
  const messageId = msg.id ? String(msg.id) : String(msg._id ?? "");
  const dto: Record<string, unknown> = {
    id: messageId,
    roomId: msg.roomId,
    authorId: msg.authorId,
    text: msg.text,
    ts: typeof msg.ts === "string" ? msg.ts : msg.ts.toISOString(),
    kind: msg.kind ?? "user",
  };

  if (msg.authorName !== undefined) dto["authorName"] = msg.authorName;
  if (msg.seq !== undefined) dto["seq"] = msg.seq;
  if (msg.clientMsgId !== undefined) dto["clientMsgId"] = msg.clientMsgId;
  if (msg.opId !== undefined) dto["opId"] = msg.opId;
  if (Array.isArray(msg.recipientIds)) dto["recipientIds"] = msg.recipientIds.map(String);
  if (Array.isArray(msg.excludedRecipientIds))
    dto["excludedRecipientIds"] = msg.excludedRecipientIds.map(String);
  if (Array.isArray(msg.deliveredTo)) dto["deliveredTo"] = msg.deliveredTo.map(String);
  if (Array.isArray(msg.readBy)) dto["readBy"] = msg.readBy.map(String);

  return MessageDtoSchema.parse(dto);
}

// Re-export real-time event schemas, types, and error codes (T09)
export * from "./events/index.js";

// Re-export sandbox runner execution schemas and sanitization helpers (T10)
export * from "./runs/index.js";

// Re-export user layout & editor settings schemas (T14)
export * from "./settings/index.js";
