import crypto from "node:crypto";
import * as Y from "yjs";
import {
  SYSTEM_ACTOR_ID,
  UNKNOWN_ACTOR_ID,
  computeContributionBreakdown,
  type AuthorInfo,
  type AuthorshipSegment,
  type ContributionBreakdown,
} from "@pairprep/shared/authorship";
import {
  SUPPORTED_CODE_LANGUAGES,
  resolveActiveCodeFieldName,
  type SupportedCodeLanguage,
} from "@pairprep/shared/replay";
import {
  computeTimeUsedSec,
  getSummaryLanguageMeta,
  type ShareAuthorDto,
  type SummaryProblemDto,
  type SummaryResponse,
  type SummaryViewerRole,
} from "@pairprep/shared/scorecard";
import { ShareTokenParamSchema } from "@pairprep/shared/scorecard/schemas";
import {
  toSubmissionCandidateDto,
  toSubmissionInterviewerDto,
} from "@pairprep/shared/submissions";
import type { IRoom } from "../models/rooms.js";
import { docSnapshotRepo } from "../repos/docSnapshotRepo.js";
import { docUpdateRepo } from "../repos/docUpdateRepo.js";
import { problemRepo } from "../repos/problemRepo.js";
import { submissionRepo } from "../repos/submissionRepo.js";
import { scorecardRepo, toScorecardDto } from "../repos/scorecardRepo.js";
import {
  candidateReflectionRepo,
  toReflectionDto,
} from "../repos/candidateReflectionRepo.js";
import { buildRoomAuthorshipData } from "./authorshipService.js";
import { flushRoom, getActiveLoadedDocuments } from "../sync/persistence.js";

const SUPPORTED_LANG_SET: ReadonlySet<string> = new Set(SUPPORTED_CODE_LANGUAGES);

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
 * Generates a 256-bit cryptographically random base64url share token.
 * Store ONLY its SHA-256 hash (`hashShareToken`) in MongoDB.
 */
export function generateShareToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, tokenHash: hashShareToken(token) };
}

export function hashShareToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function isValidShareTokenFormat(token: string): boolean {
  return ShareTokenParamSchema.safeParse(token).success;
}

/**
 * Constant-safe room-scoped share-token verifier wired into both
 * `setAuthorshipShareTokenVerifier` (rooms.ts) and `setReplayShareTokenVerifier` (replay.ts).
 */
export async function verifySummaryShareToken(
  token: string,
  roomId: string
): Promise<boolean> {
  if (!isValidShareTokenFormat(token)) return false;
  const tokenHash = hashShareToken(token);
  return scorecardRepo.hasActiveShareTokenForRoom(roomId, tokenHash);
}

/**
 * Server-side 1:1 mirror of `apps/web/src/lib/yjsAuthorshipWalk.ts` (ATTR-5).
 * Coalesces adjacent non-deleted Yjs items owned by the same server-verified `actorId`.
 */
export function walkYTextSegments(
  ytext: Y.Text,
  clientMap: ReadonlyMap<number, string>
): AuthorshipSegment[] {
  const segments: AuthorshipSegment[] = [];
  let offset = 0;

  let item = (ytext as unknown as InternalYText)._start;
  while (item) {
    if (!item.deleted && typeof item.content?.str === "string" && item.length > 0) {
      const text = item.content.str;
      const mapped = clientMap.get(item.id.client);
      const actorId = mapped !== undefined ? mapped : UNKNOWN_ACTOR_ID;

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

  return segments;
}

function toSafeLanguage(raw: unknown): SupportedCodeLanguage {
  if (typeof raw === "string" && SUPPORTED_LANG_SET.has(raw)) {
    return raw as SupportedCodeLanguage;
  }
  return "python";
}

function aliasAuthorshipForShare(
  authors: readonly AuthorInfo[],
  breakdown: ContributionBreakdown
): { authors: ShareAuthorDto[]; breakdown: ContributionBreakdown } {
  const aliasMap = new Map<string, string>();
  let nextNum = 1;

  const getAlias = (actorId: string): string => {
    if (actorId === SYSTEM_ACTOR_ID) return SYSTEM_ACTOR_ID;
    const existing = aliasMap.get(actorId);
    if (existing) return existing;
    const alias = `author-${nextNum++}`;
    aliasMap.set(actorId, alias);
    return alias;
  };

  const shareAuthors: ShareAuthorDto[] = authors.map((a) => ({
    id: getAlias(a.actorId),
    displayName: a.labelSuffix ? `${a.displayName} ${a.labelSuffix}` : a.displayName,
    color: a.color,
    isStarter: a.actorId === SYSTEM_ACTOR_ID,
  }));

  const entries = breakdown.entries.map((entry) => ({
    ...entry,
    actorId: getAlias(entry.actorId),
  }));

  const lineAuthors = breakdown.lineAuthors.map((line) => ({
    ...line,
    dominantActorId: getAlias(line.dominantActorId),
    actorIds: line.actorIds.map(getAlias),
  }));

  return {
    authors: shareAuthors,
    breakdown: {
      totalChars: breakdown.totalChars,
      totalLines: breakdown.totalLines,
      entries,
      lineAuthors,
    },
  };
}

async function computeRoomFinalAuthorship(room: IRoom): Promise<{
  language: SupportedCodeLanguage;
  authors: AuthorInfo[];
  breakdown: ContributionBreakdown;
}> {
  if (getActiveLoadedDocuments().has(room.id)) {
    try {
      await flushRoom(room.id, false);
    } catch {
      // Proceed cleanly with latest persisted state
    }
  }

  const [authorshipData, latestSnap] = await Promise.all([
    buildRoomAuthorshipData(room.id),
    docSnapshotRepo.getLatestSnapshot(room.id),
  ]);

  const clientMap = new Map<number, string>();
  for (const [k, v] of Object.entries(authorshipData.clientMap)) {
    const cid = Number(k);
    if (Number.isFinite(cid) && typeof v === "string") {
      clientMap.set(cid, v);
    }
  }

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
    const effectiveLanguage = toSafeLanguage(
      typeof docLanguage === "string" && docLanguage.trim().length > 0
        ? docLanguage
        : room.language
    );
    const activeField = resolveActiveCodeFieldName(
      ydoc,
      room.problemId ?? undefined,
      effectiveLanguage
    );

    const segments = ydoc.share.has(activeField)
      ? walkYTextSegments(ydoc.getText(activeField), clientMap)
      : [];
    const breakdown = computeContributionBreakdown(segments, authorshipData.authors);

    return {
      language: effectiveLanguage,
      authors: authorshipData.authors,
      breakdown,
    };
  } finally {
    ydoc.destroy();
  }
}

export async function buildSummaryPayload(
  room: IRoom,
  viewerRole: SummaryViewerRole,
  callerMemberId: string | null
): Promise<SummaryResponse> {
  const includeHiddenDetails = viewerRole === "interviewer" && room.type === "interview";

  const [authorship, submissionPage, scorecardDoc, problemDoc, reflectionDoc] =
    await Promise.all([
      computeRoomFinalAuthorship(room),
      submissionRepo.listByRoom(room.id, {
        limit: 1,
        includeHiddenDetails,
      }),
      room.type === "interview" ? scorecardRepo.findByRoomId(room.id) : null,
      room.problemId
        ? problemRepo.findDetailByIdForRoom(room.problemId).catch(() => null)
        : null,
      viewerRole === "candidate" && room.type === "interview" && callerMemberId
        ? candidateReflectionRepo.findByRoomAndCandidate(room.id, callerMemberId)
        : null,
    ]);

  const problemDto: SummaryProblemDto | null = problemDoc
    ? {
        title: problemDoc.title,
        difficulty: problemDoc.difficulty,
      }
    : null;

  const { languageLabel, filename } = getSummaryLanguageMeta(authorship.language);

  const latestDoc = submissionPage.items[0] ?? null;
  const latestSubmission = latestDoc
    ? includeHiddenDetails
      ? toSubmissionInterviewerDto(latestDoc)
      : toSubmissionCandidateDto(latestDoc)
    : null;

  // SC-2 & C-6: candidate sees scorecard ONLY once the interview has ended
  const canSeeScorecard =
    room.type === "interview" &&
    (viewerRole === "interviewer" ||
      viewerRole === "share" ||
      (viewerRole === "candidate" && room.status === "ended"));

  const scorecardDto =
    canSeeScorecard && scorecardDoc ? toScorecardDto(scorecardDoc) : null;

  const shareStatus =
    viewerRole === "interviewer" && room.type === "interview"
      ? {
          active:
            typeof scorecardDoc?.shareTokenHash === "string" &&
            scorecardDoc.shareTokenHash.length > 0 &&
            !scorecardDoc.shareRevokedAt,
          createdAt:
            scorecardDoc?.shareCreatedAt && !scorecardDoc.shareRevokedAt
              ? scorecardDoc.shareCreatedAt.toISOString()
              : null,
        }
      : undefined;

  const baseRoom = {
    slug: room.slug,
    title: room.title,
    type: room.type,
    status: room.status,
    language: authorship.language,
    languageLabel,
    filename,
    problem: problemDto,
    endedAt: room.endedAt ? room.endedAt.toISOString() : null,
  };

  if (viewerRole === "share") {
    const aliased = aliasAuthorshipForShare(authorship.authors, authorship.breakdown);
    const shareSubmission = latestSubmission
      ? {
          ...latestSubmission,
          roomId: "shared",
          userId: "shared",
          submittedBy: {
            id: "shared",
            displayName: latestSubmission.submittedBy.displayName,
            type: latestSubmission.submittedBy.type,
          },
        }
      : null;
    return {
      room: baseRoom,
      viewerRole: "share",
      timeUsedSec: computeTimeUsedSec(room),
      authors: aliased.authors,
      breakdown: aliased.breakdown,
      latestSubmission: shareSubmission,
      scorecard: scorecardDto,
    };
  }

  return {
    room: baseRoom,
    viewerRole,
    timeUsedSec: computeTimeUsedSec(room),
    authors: authorship.authors,
    breakdown: authorship.breakdown,
    latestSubmission,
    scorecard: scorecardDto,
    ...(viewerRole === "candidate" && room.type === "interview"
      ? { myReflection: reflectionDoc ? toReflectionDto(reflectionDoc) : null }
      : {}),
    ...(shareStatus ? { shareStatus } : {}),
  };
}
