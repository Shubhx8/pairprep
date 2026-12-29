import type { AuthorInfo, ContributionBreakdown } from "../authorship/index.js";
import type { SupportedCodeLanguage } from "../replay/index.js";
import type {
  SubmissionCandidateDto,
  SubmissionInterviewerDto,
} from "../submissions/index.js";

export const SCORECARD_RUBRIC_KEYS = [
  "problemSolving",
  "codeQuality",
  "communication",
  "edgeCases",
] as const;

export type ScorecardRubricKey = (typeof SCORECARD_RUBRIC_KEYS)[number];

export const SCORECARD_RUBRIC_LABELS: Readonly<Record<ScorecardRubricKey, string>> =
  Object.freeze({
    problemSolving: "Problem solving",
    codeQuality: "Code quality",
    communication: "Communication",
    edgeCases: "Edge-case handling",
  });

export const SCORECARD_RATING_LABELS: Readonly<Record<number, string>> = Object.freeze({
  1: "Poor",
  2: "Fair",
  3: "Solid",
  4: "Strong",
  5: "Exceptional",
});

export const SCORECARD_RATING_MIN = 1;
export const SCORECARD_RATING_MAX = 5;
export const SCORECARD_COMMENTS_MAX_CHARS = 8000;
export const REFLECTION_NOTES_MAX_CHARS = 8000;
export const SCORECARD_AUTOSAVE_DEBOUNCE_MS = 800;

export interface ScorecardScores {
  problemSolving?: number;
  codeQuality?: number;
  communication?: number;
  edgeCases?: number;
}

export interface ScorecardDto {
  scores: ScorecardScores;
  comments: string;
  version: number;
  averageScore: number | null;
  ratedCount: number;
  submittedAt: string | null;
  updatedAt: string;
}

export interface ShareStatusDto {
  active: boolean;
  createdAt: string | null;
}

export interface ShareCreatedDto {
  shareUrl: string;
  shareToken: string;
  createdAt: string;
}

export interface ReflectionDto {
  notes: string;
  updatedAt: string;
}

export type SummaryViewerRole = "interviewer" | "candidate" | "participant" | "share";

export interface SummaryProblemDto {
  title: string;
  difficulty: "easy" | "medium" | "hard";
}

export interface SummaryRoomDto {
  slug: string;
  title: string;
  type: "interview" | "practice";
  status: string;
  language: SupportedCodeLanguage;
  languageLabel: "Python" | "C++" | "JS";
  filename: "main.py" | "main.cpp" | "main.js";
  problem: SummaryProblemDto | null;
  endedAt: string | null;
}

export interface ShareAuthorDto {
  id: string;
  displayName: string;
  color: string;
  isStarter: boolean;
}

export interface SummaryResponse {
  room: SummaryRoomDto;
  viewerRole: SummaryViewerRole;
  timeUsedSec: number;
  authors: AuthorInfo[] | ShareAuthorDto[];
  breakdown: ContributionBreakdown;
  latestSubmission: SubmissionCandidateDto | SubmissionInterviewerDto | null;
  scorecard: ScorecardDto | null;
  myReflection?: ReflectionDto | null;
  shareStatus?: ShareStatusDto;
}

export function getSummaryLanguageMeta(lang: SupportedCodeLanguage): {
  languageLabel: "Python" | "C++" | "JS";
  filename: "main.py" | "main.cpp" | "main.js";
} {
  if (lang === "cpp") return { languageLabel: "C++", filename: "main.cpp" };
  if (lang === "javascript") return { languageLabel: "JS", filename: "main.js" };
  return { languageLabel: "Python", filename: "main.py" };
}

export function computeAverageScore(scores: ScorecardScores): {
  averageScore: number | null;
  ratedCount: number;
} {
  let sum = 0;
  let count = 0;
  for (const key of SCORECARD_RUBRIC_KEYS) {
    const val = scores[key];
    if (
      typeof val === "number" &&
      Number.isFinite(val) &&
      val >= SCORECARD_RATING_MIN &&
      val <= SCORECARD_RATING_MAX
    ) {
      sum += val;
      count += 1;
    }
  }
  if (count === 0) return { averageScore: null, ratedCount: 0 };
  return {
    averageScore: Math.round((sum / count) * 10) / 10,
    ratedCount: count,
  };
}

export interface RoomTimeUsedLike {
  startedAt?: Date | string | null;
  endedAt?: Date | string | null;
  timeLimitSec?: number | null;
  timerState?: string | null;
  timerRemainingMs?: number | null;
}

export function computeTimeUsedSec(room: RoomTimeUsedLike, nowMs = Date.now()): number {
  const startMs =
    room.startedAt instanceof Date
      ? room.startedAt.getTime()
      : typeof room.startedAt === "string"
        ? Date.parse(room.startedAt)
        : Number.NaN;
  if (!Number.isFinite(startMs) || startMs <= 0) return 0;

  if (
    typeof room.timeLimitSec === "number" &&
    Number.isFinite(room.timeLimitSec) &&
    room.timeLimitSec > 0
  ) {
    if (room.timerState === "expired") {
      return room.timeLimitSec;
    }
    if (
      room.timerState === "paused" &&
      typeof room.timerRemainingMs === "number" &&
      Number.isFinite(room.timerRemainingMs)
    ) {
      const remainingSec = Math.max(0, Math.round(room.timerRemainingMs / 1000));
      return Math.max(0, Math.min(room.timeLimitSec, room.timeLimitSec - remainingSec));
    }
  }

  const endMs =
    room.endedAt instanceof Date
      ? room.endedAt.getTime()
      : typeof room.endedAt === "string"
        ? Date.parse(room.endedAt)
        : nowMs;
  if (!Number.isFinite(endMs) || endMs <= startMs) return 0;

  const elapsedSec = Math.round((endMs - startMs) / 1000);
  if (
    typeof room.timeLimitSec === "number" &&
    Number.isFinite(room.timeLimitSec) &&
    room.timeLimitSec > 0
  ) {
    return Math.max(0, Math.min(room.timeLimitSec, elapsedSec));
  }
  return Math.max(0, elapsedSec);
}
