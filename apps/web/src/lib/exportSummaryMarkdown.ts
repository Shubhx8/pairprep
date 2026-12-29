import {
  SCORECARD_RATING_LABELS,
  SCORECARD_RUBRIC_KEYS,
  SCORECARD_RUBRIC_LABELS,
  type ShareAuthorDto,
  type SummaryResponse,
} from "@pairprep/shared/scorecard";
import { formatAuthorDisplayLabel, type AuthorInfo } from "@pairprep/shared/authorship";
import { formatDurationClock } from "@pairprep/shared/replay";

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "pairprep-interview";
}

function escapeMarkdownCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function getFenceLang(lang: string): string {
  if (lang === "cpp") return "cpp";
  if (lang === "javascript") return "javascript";
  return "python";
}

function isShareAuthor(entry: AuthorInfo | ShareAuthorDto): entry is ShareAuthorDto {
  return "isStarter" in entry && !("actorId" in entry);
}

/**
 * Generates a deterministic Markdown debrief summary (PRD SC-4).
 * - Never includes hidden test inputs/outputs for candidates or share links (INT-5).
 * - Includes candidate private self-reflection ONLY when exported by the candidate (SC-5).
 */
export function buildSummaryMarkdown(summary: SummaryResponse): string {
  const lines: string[] = [];
  const { room, viewerRole, timeUsedSec, latestSubmission, scorecard, breakdown } =
    summary;

  lines.push(`# ${room.title}`);
  lines.push("");
  lines.push(
    `- **Problem:** ${room.problem ? `${room.problem.title} (${room.problem.difficulty})` : "Freeform session"}`
  );
  lines.push(`- **Language:** ${room.languageLabel} (\`${room.filename}\`)`);
  lines.push(`- **Time used:** ${formatDurationClock(timeUsedSec * 1000)}`);
  if (room.endedAt) {
    lines.push(`- **Ended:** ${room.endedAt}`);
  }
  lines.push("");

  // Test Results Summary (respects INT-5 verbatim)
  lines.push("## Test results");
  lines.push("");
  if (!latestSubmission || latestSubmission.status !== "finished") {
    lines.push("No completed submissions recorded.");
  } else {
    lines.push(
      `**Verdict:** ${latestSubmission.verdictSummary ?? "Unknown"} (${latestSubmission.passedTests}/${latestSubmission.totalTests} passed)`
    );
    lines.push("");
    lines.push("| Test | Visibility | Verdict | Time |");
    lines.push("| :--- | :--- | :--- | ---: |");
    for (const t of latestSubmission.perTest) {
      const vis = t.isHidden ? "Hidden" : "Sample";
      lines.push(
        `| #${t.index + 1} | ${vis} | ${escapeMarkdownCell(t.verdict)} | ${t.timeMs} ms |`
      );
    }
  }
  lines.push("");

  // Rubric Scorecard
  if (scorecard) {
    lines.push("## Rubric scorecard");
    lines.push("");
    if (scorecard.averageScore !== null) {
      lines.push(
        `**Overall average:** ${scorecard.averageScore.toFixed(1)} / 5.0 (${scorecard.ratedCount} of 4 criteria rated)`
      );
      lines.push("");
    }
    lines.push("| Criterion | Rating | Label |");
    lines.push("| :--- | :---: | :--- |");
    for (const key of SCORECARD_RUBRIC_KEYS) {
      const score = scorecard.scores[key];
      const label = score ? (SCORECARD_RATING_LABELS[score] ?? "") : "Unrated";
      lines.push(
        `| ${SCORECARD_RUBRIC_LABELS[key]} | ${score ? `${score} / 5` : "—"} | ${label} |`
      );
    }
    if (scorecard.comments.trim().length > 0) {
      lines.push("");
      lines.push("### Interviewer notes");
      lines.push("");
      lines.push(scorecard.comments.trim());
    }
    lines.push("");
  }

  // Contribution Breakdown (ATTR-5)
  if (breakdown.entries.length > 0) {
    const authorLabelById = new Map<string, string>();
    for (const a of summary.authors) {
      if (isShareAuthor(a)) {
        authorLabelById.set(a.id, a.displayName);
      } else {
        authorLabelById.set(a.actorId, formatAuthorDisplayLabel(a));
      }
    }
    lines.push("## Contribution breakdown");
    lines.push("");
    lines.push("| Author | Characters | Lines |");
    lines.push("| :--- | ---: | ---: |");
    for (const entry of breakdown.entries) {
      const name = authorLabelById.get(entry.actorId) ?? formatAuthorDisplayLabel(entry);
      lines.push(
        `| ${escapeMarkdownCell(name)} | ${entry.charPct.toFixed(1)}% (${entry.chars}) | ${entry.linePct.toFixed(1)}% (${entry.lines}) |`
      );
    }
    lines.push("");
  }

  // Final Code
  lines.push("## Final code");
  lines.push("");
  if (breakdown.lineAuthors.length === 0) {
    lines.push("No code recorded.");
  } else {
    const rawCode = breakdown.lineAuthors.map((l) => l.text).join("\n");
    const longestBackticks = Math.max(
      2,
      ...(rawCode.match(/`+/g) ?? []).map((s) => s.length)
    );
    const fence = "`".repeat(longestBackticks + 1);
    lines.push(`${fence}${getFenceLang(room.language)}`);
    lines.push(rawCode);
    lines.push(fence);
  }
  lines.push("");

  // Candidate Private Self-Reflection (SC-5: strictly candidate export only)
  if (
    viewerRole === "candidate" &&
    summary.myReflection &&
    summary.myReflection.notes.trim().length > 0
  ) {
    lines.push("## Private self-reflection");
    lines.push("");
    lines.push(summary.myReflection.notes.trim());
    lines.push("");
  }

  return lines.join("\n");
}

export function getSummaryExportFilename(title: string): string {
  return `${sanitizeFilename(title)}-summary.md`;
}

export function downloadSummaryMarkdown(summary: SummaryResponse): string {
  const filename = getSummaryExportFilename(summary.room.title);
  const content = buildSummaryMarkdown(summary);
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return filename;
}
