import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { JudgeResultsView } from "../workspace/JudgeResultsView.js";
import type { SubmissionAnyDto } from "../../lib/apiClient.js";

const candidateSub: SubmissionAnyDto = {
  submissionId: "sub_cand",
  roomId: "r1",
  problemId: "p1",
  userId: "u1",
  submittedBy: { id: "u1", displayName: "Cand", type: "guest" },
  language: "python",
  codeHash: "abc",
  status: "finished",
  queuePosition: null,
  totalTests: 2,
  passedTests: 1,
  verdictSummary: "Wrong Answer",
  compileStderr: null,
  totalDurationMs: 120,
  judgedBy: "runner-per-test-v1",
  ts: "2026-12-26T00:00:00.000Z",
  finishedAt: "2026-12-26T00:00:01.000Z",
  perTest: [
    {
      index: 0,
      isHidden: false,
      verdict: "Accepted",
      timeMs: 40,
      input: "1 2",
      expected: "3",
      actual: "3",
      stderr: "",
    },
    {
      index: 1,
      isHidden: true,
      verdict: "Wrong Answer",
      timeMs: 80,
    },
  ],
};

const interviewerSub: SubmissionAnyDto = {
  ...candidateSub,
  submissionId: "sub_int",
  perTest: [
    candidateSub.perTest[0]!,
    {
      index: 1,
      isHidden: true,
      verdict: "Wrong Answer",
      timeMs: 80,
      input: "HIDDEN_CANARY_42",
      expected: "99",
      actual: "0",
      stderr: "",
    },
  ],
};

describe("JudgeResultsView (INT-5 / INT-6)", () => {
  it("renders locked hidden test row with zero I/O expansion for candidates", () => {
    render(
      <JudgeResultsView
        submission={candidateSub}
        status="finished"
        isInterviewer={false}
      />
    );

    expect(screen.getByTestId("judge-passed-count")).toHaveTextContent("1 / 2 passed");
    expect(screen.getByText("Hidden test #2")).toBeInTheDocument();
    expect(screen.queryByText(/Hidden from candidate/i)).toBeNull();
    expect(screen.queryByText(/HIDDEN_CANARY_42/)).toBeNull();
    // Hidden row is non-expandable for candidate (no button inside row 1)
    expect(screen.getByTestId("judge-test-row-1").querySelector("button")).toBeNull();
  });

  it("lets interviewers expand hidden tests labeled 'Hidden from candidate'", () => {
    render(
      <JudgeResultsView
        submission={interviewerSub}
        status="finished"
        isInterviewer={true}
      />
    );

    expect(screen.getByTestId("hidden-from-candidate-badge-1")).toBeInTheDocument();
    const rowBtn = screen.getByTestId("judge-test-row-1").querySelector("button")!;
    fireEvent.click(rowBtn);
    expect(screen.getByText("HIDDEN_CANARY_42")).toBeInTheDocument();
    expect(screen.getByText("99")).toBeInTheDocument();
  });
});
