import {
  SYSTEM_ACTOR_ID,
  buildAuthorLabelSuffixes,
  type AuthorInfo,
  type RoomAuthorshipResponse,
} from "@pairprep/shared/authorship";
import { getParticipantColor } from "@pairprep/shared";
import { clientMapRepo } from "../repos/clientMapRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { UserModel } from "../models/users.js";
import { GuestModel } from "../models/guests.js";

function getAuthorInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
      trimmed
    );
    const first = segments[Symbol.iterator]().next();
    if (!first.done && first.value.segment) {
      return first.value.segment.toUpperCase();
    }
  }
  return Array.from(trimmed)[0]?.toUpperCase() ?? "?";
}

/**
 * Shared server-authoritative authorship builder used by both
 * `GET /api/v1/rooms/:slug/authorship` (T23) and `GET /api/v1/rooms/:slug/replay` (T24).
 * Never trusts browser awareness claims or exposes emails/private fields.
 */
export async function buildRoomAuthorshipData(
  roomId: string
): Promise<RoomAuthorshipResponse> {
  const [clientRows, members] = await Promise.all([
    clientMapRepo.findByRoom(roomId),
    roomMemberRepo.listMembers(roomId),
  ]);

  const clientMap: Record<string, string> = {};
  const actorIds = new Set<string>();
  for (const row of clientRows) {
    if (typeof row.clientId !== "number" || !row.actorId) continue;
    clientMap[String(row.clientId)] = row.actorId;
    if (row.actorId !== SYSTEM_ACTOR_ID) {
      actorIds.add(row.actorId);
    }
  }

  const memberById = new Map<string, { displayName: string; isGuest: boolean }>();
  for (const m of members) {
    memberById.set(m.memberId, {
      displayName: m.displayName,
      isGuest: Boolean(m.isGuest),
    });
    actorIds.add(m.memberId);
  }

  const missingActorIds = [...actorIds].filter((id) => !memberById.has(id));
  if (missingActorIds.length > 0) {
    const objectIds = missingActorIds.filter((id) => /^[0-9a-fA-F]{24}$/.test(id));
    const [users, guests] =
      objectIds.length > 0
        ? await Promise.all([
            UserModel.find({ _id: { $in: objectIds } })
              .select("displayName")
              .lean()
              .exec(),
            GuestModel.find({ _id: { $in: objectIds } })
              .select("displayName")
              .lean()
              .exec(),
          ])
        : [[], []];
    for (const u of users) {
      memberById.set(String(u._id), {
        displayName: String(u.displayName || "Former Participant"),
        isGuest: false,
      });
    }
    for (const g of guests) {
      memberById.set(String(g._id), {
        displayName: String(g.displayName || "Guest"),
        isGuest: true,
      });
    }
  }

  const rawAuthors = [...actorIds]
    .sort((a, b) => a.localeCompare(b))
    .map((actorId) => {
      const resolved = memberById.get(actorId) ?? {
        displayName: "Former Participant",
        isGuest: false,
      };
      return {
        actorId,
        displayName: resolved.displayName.trim() || "Participant",
        isGuest: resolved.isGuest,
      };
    });

  const suffixes = buildAuthorLabelSuffixes(rawAuthors);
  const authors: AuthorInfo[] = rawAuthors.map((a) => {
    const suffix = suffixes.get(a.actorId);
    return {
      actorId: a.actorId,
      displayName: a.displayName,
      isGuest: a.isGuest,
      color: getParticipantColor(a.actorId),
      initial: getAuthorInitial(a.displayName),
      ...(suffix ? { labelSuffix: suffix } : {}),
    };
  });

  return {
    roomId,
    authors,
    clientMap,
  };
}
