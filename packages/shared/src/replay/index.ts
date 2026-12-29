import type { AuthorInfo } from "../authorship/index.js";

export const REPLAY_DEFAULT_PAGE_LIMIT = 200;
export const REPLAY_MAX_PAGE_LIMIT = 500;
export const REPLAY_MAX_PAGE_BYTES = 2 * 1024 * 1024; // 2 MiB hard response budget
export const REPLAY_UPDATE_ROW_OVERHEAD_BYTES = 120;
export const REPLAY_MAX_MARKERS = 1500;
export const REPLAY_COMPACTION_DAYS = 30;
export const REPLAY_COMPACTION_BUCKET_MS = 5 * 60 * 1000; // 5-minute compacted buckets
export const REPLAY_COMPACTION_BATCH_SIZE = 250;
export const REPLAY_MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024; // 8 MiB safety guard (< 16 MiB BSON cap)

export const SUPPORTED_CODE_LANGUAGES = ["python", "cpp", "javascript"] as const;
export type SupportedCodeLanguage = (typeof SUPPORTED_CODE_LANGUAGES)[number];

export const ROOM_CONFIG_MAP_NAME = "roomConfig";
export const LEGACY_CODE_TEXT_FIELD = "code";
export const LEGACY_MONACO_TEXT_FIELD = "monaco";

export type ReplayMode = "raw" | "mixed" | "compacted";

export type ReplayEventType =
  "join" | "run" | "submit" | "chat" | "timer" | "problem" | "language";

/** Priority order for clustered scrubber pins (higher = shown on top). */
export const REPLAY_EVENT_PRIORITY: Record<ReplayEventType, number> = {
  submit: 7,
  timer: 6,
  problem: 5,
  run: 4,
  language: 3,
  join: 2,
  chat: 1,
};

export const ALLOWED_SUBMIT_VERDICTS = [
  "Accepted",
  "Wrong Answer",
  "Time Limit Exceeded",
  "Memory Limit Exceeded",
  "Runtime Error",
  "Compilation Error",
  "Judge Error",
] as const;
export type AllowedSubmitVerdict = (typeof ALLOWED_SUBMIT_VERDICTS)[number];

const ALLOWED_SUBMIT_VERDICT_SET: ReadonlySet<string> = new Set(ALLOWED_SUBMIT_VERDICTS);

/**
 * Normalizes any judge verdict string strictly onto the safe INT-5 allowlist.
 * Unknown or unexpected values collapse safely to `"Judge Error"`.
 */
export function sanitizeSubmitVerdict(raw: unknown): AllowedSubmitVerdict {
  if (typeof raw !== "string") return "Judge Error";
  const trimmed = raw.trim();
  if (ALLOWED_SUBMIT_VERDICT_SET.has(trimmed)) {
    return trimmed as AllowedSubmitVerdict;
  }
  switch (trimmed) {
    case "Time Limit":
      return "Time Limit Exceeded";
    case "Memory Limit":
      return "Memory Limit Exceeded";
    case "Compile Error":
      return "Compilation Error";
    case "Output Limit":
    case "Internal Error":
      return "Judge Error";
    default:
      return "Judge Error";
  }
}

export interface ReplaySnapshotMetaDto {
  seq: number;
  ts: string;
  sizeBytes: number;
}

export interface ReplaySnapshotDto {
  seq: number;
  ts: string;
  stateB64: string;
}

export interface ReplayUpdateDto {
  seq: number;
  ts: string;
  authorId: string;
  updateB64: string;
}

export interface ReplayMarkerDto {
  id: string;
  type: ReplayEventType;
  ts: string;
  label: string;
  meta?: {
    language?: SupportedCodeLanguage;
    mode?: "stdio" | "samples";
    verdictSummary?: AllowedSubmitVerdict;
    passedTests?: number;
    totalTests?: number;
    action?: string;
  };
}

export interface ReplayResponse {
  roomId: string;
  roomTitle: string;
  language: SupportedCodeLanguage;
  mode: ReplayMode;
  baseSnapshot: ReplaySnapshotDto | null;
  compactedSnapshots: ReplaySnapshotMetaDto[];
  updates: ReplayUpdateDto[];
  markers: ReplayMarkerDto[];
  markersTruncated: boolean;
  authors: AuthorInfo[];
  clientMap: Record<string, string>;
  finalTextSha256: string | null;
  hasMore: boolean;
  nextAfterSeq: number;
}

/** Minimal structural shape shared by Y.Doc on both server and client without bundling yjs here. */
export interface MinimalYDocLike {
  share: { has(key: string): boolean };
  getMap(name: string): { get(key: string): unknown };
}

/**
 * Deterministic Y.Text root field name scoped by problem and language so each
 * language preserves its own independent CRDT history and true ATTR-1 clientIDs.
 */
export function buildCodeFieldName(
  problemId: string | null | undefined,
  language: string
): string {
  const scope =
    typeof problemId === "string" && problemId.trim().length > 0
      ? problemId.trim()
      : "freeform";
  return `code:${scope}:${language}`;
}

export function hasAnyScopedCodeField(
  doc: MinimalYDocLike,
  problemId: string | null | undefined
): boolean {
  return SUPPORTED_CODE_LANGUAGES.some((lang) =>
    doc.share.has(buildCodeFieldName(problemId, lang))
  );
}

/**
 * Resolves the active Y.Text field for a room document, preserving 100% backward
 * compatibility with legacy rooms that only store `doc.getText("code")` or `"monaco"`.
 */
export function resolveActiveCodeFieldName(
  doc: MinimalYDocLike,
  problemId?: string | null,
  language?: string | null
): string {
  const configMap = doc.share.has(ROOM_CONFIG_MAP_NAME)
    ? doc.getMap(ROOM_CONFIG_MAP_NAME)
    : null;

  const effectiveProblemId =
    problemId !== undefined
      ? problemId
      : typeof configMap?.get("activeProblemId") === "string"
        ? (configMap.get("activeProblemId") as string)
        : null;

  const effectiveLanguage =
    typeof language === "string" && language.trim().length > 0
      ? language.trim()
      : typeof configMap?.get("language") === "string"
        ? (configMap.get("language") as string)
        : null;

  if (effectiveLanguage) {
    const scoped = buildCodeFieldName(effectiveProblemId, effectiveLanguage);
    if (doc.share.has(scoped)) {
      return scoped;
    }

    if (doc.share.has(LEGACY_CODE_TEXT_FIELD)) {
      const legacyCodeLang = configMap?.get("legacyCodeLang");
      if (typeof legacyCodeLang === "string") {
        if (legacyCodeLang === effectiveLanguage) {
          return LEGACY_CODE_TEXT_FIELD;
        }
        return scoped;
      }
      if (!hasAnyScopedCodeField(doc, effectiveProblemId)) {
        return LEGACY_CODE_TEXT_FIELD;
      }
      return scoped;
    }

    if (doc.share.has(LEGACY_MONACO_TEXT_FIELD)) {
      return LEGACY_MONACO_TEXT_FIELD;
    }

    return scoped;
  }

  for (const lang of SUPPORTED_CODE_LANGUAGES) {
    const scoped = buildCodeFieldName(effectiveProblemId, lang);
    if (doc.share.has(scoped)) return scoped;
  }
  if (doc.share.has(LEGACY_CODE_TEXT_FIELD)) return LEGACY_CODE_TEXT_FIELD;
  if (doc.share.has(LEGACY_MONACO_TEXT_FIELD)) return LEGACY_MONACO_TEXT_FIELD;
  return LEGACY_CODE_TEXT_FIELD;
}

/** Formats milliseconds into `MM:SS` (< 1h) or `HH:MM:SS` (>= 1h) with zero NaN risk. */
export function formatDurationClock(rawMs: number): string {
  const safeMs = Number.isFinite(rawMs) && rawMs > 0 ? rawMs : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatShortIdleSkip(skippedMs: number): string {
  const totalSec = Math.max(1, Math.round(skippedMs / 1000));
  if (totalSec < 60) return `Skipped ${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `Skipped ${mins}m ${secs}s` : `Skipped ${mins}m`;
}
