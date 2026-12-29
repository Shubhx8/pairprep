import type * as Y from "yjs";
import { UNKNOWN_ACTOR_ID, type AuthorshipSegment } from "@pairprep/shared/authorship";

interface InternalItem {
  id: { client: number };
  deleted: boolean;
  length: number;
  content?: { str?: unknown };
  right: InternalItem | null;
}

interface InternalYText {
  _start: InternalItem | null;
}

/**
 * Pure linked-list walker shared strictly by lazy `AuthorshipLayer.tsx` (T23) and
 * lazy `replayEngine.ts` (T24) — zero Room-shell bundle growth.
 * Coalesces adjacent non-deleted characters belonging to the same verified `actorId`.
 */
export function buildAuthorshipSegments(
  ytext: Y.Text,
  clientMap: ReadonlyMap<number, string>
): { segments: AuthorshipSegment[]; unknownClientIds: number[] } {
  const segments: AuthorshipSegment[] = [];
  const unknownSet = new Set<number>();
  let offset = 0;

  let item = (ytext as unknown as InternalYText)._start;
  while (item) {
    if (!item.deleted && typeof item.content?.str === "string" && item.length > 0) {
      const text = item.content.str;
      const clientId = item.id.client;
      const mapped = clientMap.get(clientId);
      let actorId: string;
      if (mapped !== undefined) {
        actorId = mapped;
      } else {
        unknownSet.add(clientId);
        actorId = UNKNOWN_ACTOR_ID;
      }

      const prev = segments[segments.length - 1];
      if (prev && prev.actorId === actorId) {
        prev.text += text;
        prev.length += text.length;
      } else {
        segments.push({
          actorId,
          startOffset: offset,
          length: text.length,
          text,
        });
      }
      offset += text.length;
    }
    item = item.right;
  }

  return { segments, unknownClientIds: [...unknownSet] };
}

/**
 * Binary-searches coalesced segments for the actor owning `offset` in O(log N).
 */
export function findSegmentAtOffset(
  segments: readonly AuthorshipSegment[],
  offset: number
): AuthorshipSegment | null {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid]!;
    if (offset < seg.startOffset) {
      hi = mid - 1;
    } else if (offset >= seg.startOffset + seg.length) {
      lo = mid + 1;
    } else {
      return seg;
    }
  }
  return null;
}
