import { describe, it, expect } from "vitest";
import type { SummaryResponse } from "@pairprep/shared/scorecard";
import {
  buildSummaryMarkdown,
  getSummaryExportFilename,
} from "../exportSummaryMarkdown.js";

function makeBaseSummary(overrides: Partial<SummaryResponse> = {}): SummaryResponse {
  return {
    room: {
      slug: "abc123",
      title: "Two Sum Mock Interview!",
      type: "interview",
      status: "ended",
      language: "python",
      languageLabel: "Python",
      filename: "main.py",
      problem: { title: "Two Sum", difficulty: "easy" },
      endedAt: "2026-12-29T12:00:00.000Z",
    },
    viewerRole: "share",
    timeUsedSec: 2538,
    authors: [
      {
        id: "author-1",
        displayName: "Bob Candidate",
        color: "#0072B2",
        isStarter: false,
      },
    ],
    breakdown: {
      totalChars: 14,
      totalLines: 1,
      entries: [
        {
          actorId: "author-1",
          displayName: "Bob Candidate",
          isGuest: false,
          color: "#0072B2",
          initial: "B",
          chars: 14,
          lines: 1,
          charPct: 100,
          linePct: 100,
        },
      ],
      lineAuthors: [
        {
          lineNumber: 1,
          text: "    return []",
          dominantActorId: "author-1",
          actorIds: ["author-1"],
          isMixed: false,
          isBlank: false,
          isStarterOnly: false,
        },
      ],
    },
    latestSubmission: {
      submissionId: "s1",
      roomId: "r1",
      problemId: "p1",
      userId: "u1",
      codeHash: "abc123",
      judgedBy: "runner-per-test-v1",
      language: "python",
      status: "finished",
      queuePosition: null,
      verdictSummary: "Wrong Answer",
      passedTests: 1,
      totalTests: 2,
      compileStderr: null,
      totalDurationMs: 120,
      submittedBy: { id: "u1", displayName: "Bob", type: "user" },
      ts: "2026-12-29T11:58:00.000Z",
      finishedAt: "2026-12-29T11:58:01.000Z",
      perTest: [
        {
          index: 0,
          isHidden: false,
          verdict: "Accepted",
          timeMs: 40,
          input: "2,7",
          expected: "0,1",
          actual: "0,1",
          stderr: "",
        },
        { index: 1, isHidden: true, verdict: "Wrong Answer", timeMs: 80 },
      ],
    },
    scorecard: {
      scores: { problemSolving: 4, codeQuality: 5 },
      comments: "Solid O(n) pass.",
      version: 2,
      averageScore: 4.5,
      ratedCount: 2,
      submittedAt: null,
      updatedAt: "2026-12-29T12:00:00.000Z",
    },
    ...overrides,
  };
}

describe("exportSummaryMarkdown (T25 SC-4, INT-5, SC-5)", () => {
  it("generates sanitized deterministic filename and excludes private reflections on share export", () => {
    expect(getSummaryExportFilename("Two Sum Mock Interview!")).toBe(
      "two-sum-mock-interview-summary.md"
    );

    const md = buildSummaryMarkdown(
      makeBaseSummary({
        viewerRole: "share",
        myReflection: {
          notes: "SHOULD_NOT_LEAK_ON_SHARE",
          updatedAt: "2026-12-29T12:00:00.000Z",
        },
      })
    );
    expect(md).toContain("# Two Sum Mock Interview!");
    expect(md).toContain("**Time used:** 42:18");
    expect(md).toContain("| Problem solving | 4 / 5 | Strong |");
    expect(md).toContain("| #2 | Hidden | Wrong Answer | 80 ms |");
    expect(md).toContain("```python\n    return []\n```");
    expect(md).not.toContain("SHOULD_NOT_LEAK_ON_SHARE");
  });

  it("includes private self-reflection only when exported by the candidate", () => {
    const md = buildSummaryMarkdown(
      makeBaseSummary({
        viewerRole: "candidate",
        myReflection: {
          notes: "Practice boundary conditions earlier.",
          updatedAt: "2026-12-29T12:00:00.000Z",
        },
      })
    );
    expect(md).toContain("## Private self-reflection");
    expect(md).toContain("Practice boundary conditions earlier.");
  });
});
