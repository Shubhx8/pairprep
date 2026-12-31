import crypto from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import * as Y from "yjs";
import {
  REPLAY_MAX_MARKERS,
  REPLAY_MAX_PAGE_BYTES,
  REPLAY_UPDATE_ROW_OVERHEAD_BYTES,
  SUPPORTED_CODE_LANGUAGES,
  sanitizeSubmitVerdict,
  type ReplayEventType,
  type ReplayMarkerDto,
  type ReplayMode,
  type ReplayResponse,
  type ReplaySnapshotDto,
  type ReplayUpdateDto,
  type SupportedCodeLanguage,
} from "@pairprep/shared/replay";
import {
  ReplayQuerySchema,
  ReplaySnapshotQuerySchema,
  ReplaySnapshotSeqParamSchema,
} from "@pairprep/shared/replay/schemas";
import { AppError } from "../errors/AppError.js";
import { roomRepo } from "../repos/roomRepo.js";
import { roomMemberRepo } from "../repos/roomMemberRepo.js";
import { roomBanRepo } from "../repos/roomBanRepo.js";
import { roomKickRepo } from "../repos/roomKickRepo.js";
import { docUpdateRepo } from "../repos/docUpdateRepo.js";
import { docSnapshotRepo } from "../repos/docSnapshotRepo.js";
import { eventRepo } from "../repos/eventRepo.js";
import {
  aliasRoomAuthorshipForShare,
  buildRoomAuthorshipData,
  buildShareActorAliasMap,
} from "../services/authorshipService.js";
import {
  extractCanonicalDocText,
  flushRoom,
  getActiveLoadedDocuments,
} from "../sync/persistence.js";
import type { IRoom } from "../models/rooms.js";
import type { IEvent } from "../models/events.js";

const SUPPORTED_LANG_SET: ReadonlySet<string> = new Set(SUPPORTED_CODE_LANGUAGES);

/**
 * Optional T25 share-token verifier hook for `GET /api/v1/rooms/:slug/replay?share=...`
 * and `GET /api/v1/rooms/:slug/replay/snapshots/:seq?share=...`.
 */
let replayShareTokenVerifier:
  ((token: string, roomId: string) => Promise<boolean>) | null = null;

export function setReplayShareTokenVerifier(
  verifier: ((token: string, roomId: string) => Promise<boolean>) | null
): void {
  replayShareTokenVerifier = verifier;
}

function getParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] || "";
  return param || "";
}

function toSafeLanguage(raw: unknown): SupportedCodeLanguage {
  if (typeof raw === "string" && SUPPORTED_LANG_SET.has(raw)) {
    return raw as SupportedCodeLanguage;
  }
  return "python";
}

function toSafeString(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, maxLen);
}

/**
 * Strict per-type allowlist sanitizer for replay timeline markers (PRD RP-3 & INT-5).
 * Drops unknown event types and unknown payload fields so chat bodies, source code,
 * stdin/stdout, and hidden test details can NEVER leave this endpoint.
 */
export function sanitizeEventToReplayMarker(ev: IEvent): ReplayMarkerDto | null {
  const id = String(ev._id ?? "");
  const ts = ev.ts instanceof Date ? ev.ts.toISOString() : new Date(ev.ts).toISOString();
  const payload =
    ev.payload && typeof ev.payload === "object"
      ? (ev.payload as Record<string, unknown>)
      : {};

  switch (ev.type as ReplayEventType) {
    case "join": {
      const name = toSafeString(payload["memberName"], 64) || "Participant";
      return { id, type: "join", ts, label: `${name} joined` };
    }
    case "chat": {
      const name = toSafeString(payload["memberName"], 64) || "Participant";
      return { id, type: "chat", ts, label: `${name} sent a message` };
    }
    case "run": {
      const mode = payload["mode"] === "samples" ? "samples" : "stdio";
      const language = toSafeLanguage(payload["language"]);
      return {
        id,
        type: "run",
        ts,
        label: `Run · ${mode} (${language})`,
        meta: { mode, language },
      };
    }
    case "submit": {
      const verdictSummary = sanitizeSubmitVerdict(payload["verdictSummary"]);
      const passedTests =
        typeof payload["passedTests"] === "number" &&
        Number.isFinite(payload["passedTests"])
          ? Math.max(0, Math.floor(payload["passedTests"]))
          : undefined;
      const totalTests =
        typeof payload["totalTests"] === "number" &&
        Number.isFinite(payload["totalTests"])
          ? Math.max(0, Math.floor(payload["totalTests"]))
          : undefined;
      const counts =
        passedTests !== undefined && totalTests !== undefined
          ? ` (${passedTests}/${totalTests})`
          : "";
      return {
        id,
        type: "submit",
        ts,
        label: `Submit · ${verdictSummary}${counts}`,
        meta: {
          verdictSummary,
          ...(passedTests !== undefined ? { passedTests } : {}),
          ...(totalTests !== undefined ? { totalTests } : {}),
        },
      };
    }
    case "timer": {
      const action = toSafeString(payload["action"], 24) || "update";
      const label =
        action === "start"
          ? "Timer started"
          : action === "pause"
            ? "Timer paused"
            : action === "resume"
              ? "Timer resumed"
              : action === "extend"
                ? "Timer extended"
                : action === "expired"
                  ? "Timer expired"
                  : action === "stop"
                    ? "Session ended"
                    : "Timer updated";
      return { id, type: "timer", ts, label, meta: { action } };
    }
    case "problem": {
      const title = toSafeString(payload["title"], 120) || "Problem updated";
      return { id, type: "problem", ts, label: `Problem · ${title}` };
    }
    case "language": {
      const language = toSafeLanguage(payload["language"]);
      return {
        id,
        type: "language",
        ts,
        label: `Language · ${language}`,
        meta: { language },
      };
    }
    default:
      return null;
  }
}

/**
 * Shared access-control guard for ALL replay endpoints (PRD RP-5).
 * Returns 404 ROOM_NOT_FOUND for missing or deleted rooms even when `?share=` is supplied.
 */
async function authorizeReplayAccess(
  req: Request,
  res: Response,
  shareToken: string
): Promise<{ room: IRoom; authorizedByShare: boolean }> {
  res.setHeader("Cache-Control", "no-store");

  const slug = getParam(req.params.slug);
  const room = await roomRepo.findBySlug(slug);
  if (!room || room.status === "deleted") {
    throw new AppError("Room not found", 404, "ROOM_NOT_FOUND");
  }
  req.room = room;

  let authorizedByShare = false;
  if (shareToken) {
    if (!replayShareTokenVerifier) {
      throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
    }
    authorizedByShare = await replayShareTokenVerifier(shareToken, room.id);
    if (!authorizedByShare) {
      throw new AppError("Share link not found", 404, "SHARE_NOT_FOUND");
    }
  }

  if (!authorizedByShare) {
    const principal = req.principal;
    if (!principal) {
      throw new AppError("Authentication required", 401, "UNAUTHORIZED");
    }
    const isBanned = await roomBanRepo.isBanned(room.id, principal.type, principal.id);
    if (isBanned) {
      throw new AppError(
        "You have been removed from this room and cannot access it",
        403,
        "MEMBER_BANNED"
      );
    }
    const isKicked = await roomKickRepo.isKicked(room.id, principal.type, principal.id);
    if (isKicked) {
      throw new AppError(
        "You have been temporarily removed from this room.",
        403,
        "MEMBER_KICKED"
      );
    }
    const member = await roomMemberRepo.findMember(room.id, principal.id);
    if (!member) {
      throw new AppError(
        "Access denied: you are not a member of this room",
        403,
        "FORBIDDEN"
      );
    }
  }

  return { room, authorizedByShare };
}

async function computeFinalTextSha256(
  room: IRoom,
  skipFlush = false
): Promise<string | null> {
  // Flush any RAM-buffered updates if the room is live so RP-4 matches the latest persisted state
  if (!skipFlush && getActiveLoadedDocuments().has(room.id)) {
    try {
      await flushRoom(room.id, false);
    } catch {
      // Proceed cleanly with persisted state
    }
  }

  const [latestSnap, maxSeq] = await Promise.all([
    docSnapshotRepo.getLatestSnapshot(room.id),
    docUpdateRepo.getMaxSeq(room.id),
  ]);

  if (!latestSnap && maxSeq === 0) {
    return crypto.createHash("sha256").update("", "utf8").digest("hex");
  }

  if (latestSnap && latestSnap.seq >= maxSeq && typeof latestSnap.text === "string") {
    return crypto.createHash("sha256").update(latestSnap.text, "utf8").digest("hex");
  }

  // Reconstruct final text from latest snapshot + remaining delta updates (bounded single room)
  const ydoc = new Y.Doc();
  try {
    let sinceSeq = 0;
    if (latestSnap?.state && latestSnap.state.length > 0) {
      const buf = Buffer.isBuffer(latestSnap.state)
        ? latestSnap.state
        : Buffer.from(latestSnap.state);
      Y.applyUpdate(ydoc, buf);
      sinceSeq = latestSnap.seq;
    }

    while (true) {
      const batch = await docUpdateRepo.getUpdatesPage(room.id, sinceSeq, 250);
      if (batch.length === 0) break;
      for (const row of batch) {
        if (row.update && row.update.length > 0) {
          const buf = Buffer.isBuffer(row.update) ? row.update : Buffer.from(row.update);
          Y.applyUpdate(ydoc, buf);
        }
        sinceSeq = row.seq;
      }
      if (batch.length < 250) break;
    }

    const docLanguage = ydoc.share.has("roomConfig")
      ? ydoc.getMap("roomConfig").get("language")
      : undefined;
    const finalText = extractCanonicalDocText(
      ydoc,
      room.problemId ?? undefined,
      typeof docLanguage === "string" && docLanguage.trim().length > 0
        ? docLanguage
        : room.language
    );
    return crypto.createHash("sha256").update(finalText, "utf8").digest("hex");
  } finally {
    ydoc.destroy();
  }
}

export const replayRouter = Router();

/**
 * GET /api/v1/rooms/:slug/replay (PRD RP-2, RP-3, RP-4, RP-5, RP-6, INT-5)
 */
replayRouter.get(
  "/:slug/replay",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = ReplayQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(
          parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", "),
          400,
          "VALIDATION_ERROR"
        );
      }

      const { afterSeq, limit, share = "" } = parsed.data;
      const { room, authorizedByShare } = await authorizeReplayAccess(req, res, share);
      const isFirstPage = afterSeq === 0;

      let effectiveAfterSeq = afterSeq;
      let mode: ReplayMode = "raw";
      let baseSnapshot: ReplaySnapshotDto | null = null;
      let compactedSnapshots: ReplayResponse["compactedSnapshots"] = [];
      let markers: ReplayMarkerDto[] = [];
      let markersTruncated = false;
      let authors: ReplayResponse["authors"] = [];
      let clientMap: ReplayResponse["clientMap"] = {};
      let aliasShareActorId: ((actorId: string) => string) | null = null;

      if (isFirstPage) {
        // Flush any RAM-buffered updates once BEFORE reading maxRawSeq, snapshots, and updates
        // so live rooms never return stale updates paired with a newer finalTextSha256.
        if (getActiveLoadedDocuments().has(room.id)) {
          try {
            await flushRoom(room.id, false);
          } catch {
            // Proceed cleanly with persisted state
          }
        }

        const [compactedMeta, latestCompacted, rawEvents, authorship, maxRawSeq] =
          await Promise.all([
            docSnapshotRepo.getCompactedSnapshotsMeta(room.id),
            docSnapshotRepo.getLatestCompactedSnapshot(room.id),
            eventRepo.getEvents(room.id, REPLAY_MAX_MARKERS + 1),
            buildRoomAuthorshipData(room.id),
            docUpdateRepo.getMaxSeq(room.id),
          ]);

        compactedSnapshots = compactedMeta.map((m) => ({
          seq: m.seq,
          ts: m.ts.toISOString(),
          sizeBytes: m.sizeBytes,
        }));

        if (compactedSnapshots.length > 0 && latestCompacted) {
          mode = maxRawSeq > latestCompacted.seq ? "mixed" : "compacted";
          if (latestCompacted.state && latestCompacted.state.length > 0) {
            const buf = Buffer.isBuffer(latestCompacted.state)
              ? latestCompacted.state
              : Buffer.from(latestCompacted.state);
            const stateB64 = buf.toString("base64");
            // Keep first-page response well inside 2 MiB budget (client can fetch on-demand if huge)
            if (stateB64.length < REPLAY_MAX_PAGE_BYTES - 128 * 1024) {
              baseSnapshot = {
                seq: latestCompacted.seq,
                ts:
                  latestCompacted.ts instanceof Date
                    ? latestCompacted.ts.toISOString()
                    : new Date(latestCompacted.ts).toISOString(),
                stateB64,
              };
            }
          }
          effectiveAfterSeq = latestCompacted.seq;
        } else {
          // Include initial seq:0 starter snapshot when present so problem-attached rooms
          // keep roomConfig.activeProblemId and Starter attribution even after seq > 0 snapshots exist
          const snap0 = await docSnapshotRepo.getInitialSnapshot(room.id);
          if (snap0 && snap0.state && snap0.state.length > 0) {
            const buf = Buffer.isBuffer(snap0.state)
              ? snap0.state
              : Buffer.from(snap0.state);
            const stateB64 = buf.toString("base64");
            if (stateB64.length < REPLAY_MAX_PAGE_BYTES - 128 * 1024) {
              baseSnapshot = {
                seq: 0,
                ts:
                  snap0.ts instanceof Date
                    ? snap0.ts.toISOString()
                    : new Date(snap0.ts).toISOString(),
                stateB64,
              };
            }
          }
        }

        if (rawEvents.length > REPLAY_MAX_MARKERS) {
          markersTruncated = true;
          rawEvents.length = REPLAY_MAX_MARKERS;
        }
        markers = rawEvents
          .map(sanitizeEventToReplayMarker)
          .filter((m): m is ReplayMarkerDto => m !== null);
        if (authorizedByShare) {
          const aliased = aliasRoomAuthorshipForShare(authorship);
          authors = aliased.authors;
          clientMap = aliased.clientMap;
          aliasShareActorId = aliased.aliasActorId;
        } else {
          authors = authorship.authors;
          clientMap = authorship.clientMap;
        }
      } else if (authorizedByShare) {
        const authorship = await buildRoomAuthorshipData(room.id);
        aliasShareActorId = buildShareActorAliasMap(authorship);
      }

      // Compute exact base overhead bytes for true <= 2 MiB response ceiling
      const baseOverheadObj: Omit<
        ReplayResponse,
        "updates" | "hasMore" | "nextAfterSeq" | "finalTextSha256"
      > = {
        roomId: room.id,
        roomTitle: room.title,
        language: toSafeLanguage(room.language),
        mode,
        baseSnapshot,
        compactedSnapshots,
        markers,
        markersTruncated,
        authors,
        clientMap,
      };
      let runningBytes = Buffer.byteLength(JSON.stringify(baseOverheadObj), "utf8") + 160;

      const rows = await docUpdateRepo.getUpdatesPage(
        room.id,
        effectiveAfterSeq,
        limit + 1
      );

      const updates: ReplayUpdateDto[] = [];
      let truncatedByBytes = false;
      for (let i = 0; i < Math.min(rows.length, limit); i++) {
        const row = rows[i]!;
        const buf = Buffer.isBuffer(row.update) ? row.update : Buffer.from(row.update);
        const updateB64 = buf.toString("base64");
        const entryCost = updateB64.length + REPLAY_UPDATE_ROW_OVERHEAD_BYTES;
        if (updates.length > 0 && runningBytes + entryCost > REPLAY_MAX_PAGE_BYTES) {
          truncatedByBytes = true;
          break;
        }
        runningBytes += entryCost;
        updates.push({
          seq: row.seq,
          ts:
            row.ts instanceof Date
              ? row.ts.toISOString()
              : new Date(row.ts).toISOString(),
          authorId: aliasShareActorId ? aliasShareActorId(row.authorId) : row.authorId,
          updateB64,
        });
      }

      const hasMore = truncatedByBytes || rows.length > limit;
      const nextAfterSeq =
        updates.length > 0 ? updates[updates.length - 1]!.seq : effectiveAfterSeq;

      const finalTextSha256 = hasMore
        ? null
        : await computeFinalTextSha256(room, isFirstPage);

      const payload: ReplayResponse = {
        roomId: room.id,
        roomTitle: room.title,
        language: toSafeLanguage(room.language),
        mode,
        baseSnapshot,
        compactedSnapshots,
        updates,
        markers,
        markersTruncated,
        authors,
        clientMap,
        finalTextSha256,
        hasMore,
        nextAfterSeq,
      };

      res.json(payload);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/rooms/:slug/replay/snapshots/:seq
 * On-demand compacted snapshot loader (keeps page 1 guaranteed <= 2 MiB!).
 */
replayRouter.get(
  "/:slug/replay/snapshots/:seq",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsedQuery = ReplaySnapshotQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError("Invalid query parameters", 400, "VALIDATION_ERROR");
      }
      const parsedSeq = ReplaySnapshotSeqParamSchema.safeParse(req.params.seq);
      if (!parsedSeq.success) {
        throw new AppError("Invalid snapshot seq", 400, "VALIDATION_ERROR");
      }

      const { room } = await authorizeReplayAccess(
        req,
        res,
        parsedQuery.data.share ?? ""
      );
      const snap = await docSnapshotRepo.getCompactedSnapshotBySeq(
        room.id,
        parsedSeq.data
      );
      if (!snap || !snap.state) {
        throw new AppError("Snapshot not found", 404, "SNAPSHOT_NOT_FOUND");
      }
      const buf = Buffer.isBuffer(snap.state) ? snap.state : Buffer.from(snap.state);
      const dto: ReplaySnapshotDto = {
        seq: snap.seq,
        ts:
          snap.ts instanceof Date
            ? snap.ts.toISOString()
            : new Date(snap.ts).toISOString(),
        stateB64: buf.toString("base64"),
      };
      res.json(dto);
    } catch (err) {
      next(err);
    }
  }
);
