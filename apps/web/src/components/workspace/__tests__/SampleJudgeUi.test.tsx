import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SampleTestcasePanel } from "../SampleTestcasePanel.js";
import { SampleTestResultView } from "../SampleTestResultView.js";
import { ProblemPanel } from "../ProblemPanel.js";

const paramMeta = [
  { name: "nums", type: "int[]" as const },
  { name: "target", type: "int" as const },
];

describe("T22a SampleJudgeUi", () => {
  it("SampleTestcasePanel renders Case pills, validates JSON inline, supports add/reset", () => {
    const onChangeCases = vi.fn();
    const onSelect = vi.fn();
    const onValidationChange = vi.fn();

    render(
      <SampleTestcasePanel
        paramMeta={paramMeta}
        canonicalSamples={["[[2,7,11,15],9]", "[[3,2,4],6]"]}
        cases={[
          { caseIndex: 0, input: "[[2,7,11,15],9]", isCustom: false },
          { caseIndex: 1, input: "[[3,2,4],6]", isCustom: false },
        ]}
        selectedCaseIndex={0}
        onSelectCaseIndex={onSelect}
        onChangeCases={onChangeCases}
        onValidationChange={onValidationChange}
      />
    );

    expect(screen.getByTestId("testcase-pill-0")).toHaveTextContent("Case 1");
    expect(screen.getByTestId("testcase-pill-1")).toHaveTextContent("Case 2");

    const targetInput = screen.getByTestId("testcase-input-target");
    fireEvent.change(targetInput, { target: { value: "not-json" } });
    expect(screen.getByTestId("testcase-error-target")).toHaveTextContent(
      /invalid json/i
    );
    expect(onValidationChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByTestId("testcase-add-button"));
    expect(onChangeCases).toHaveBeenCalledTimes(1);
    const addedArg = onChangeCases.mock.calls[0]![0];
    expect(addedArg).toHaveLength(3);
    expect(addedArg[2].isCustom).toBe(true);
  });

  it("SampleTestResultView hides Stdout when empty, shows it when non-empty, hides Expected for custom", () => {
    render(
      <SampleTestResultView
        status="finished"
        paramMeta={paramMeta}
        result={{
          sampleRunId: "sr1",
          roomId: "r1",
          problemId: "p1",
          status: "finished",
          queuePosition: null,
          language: "python",
          verdictSummary: "Accepted",
          passedCases: 1,
          comparableCases: 1,
          totalCases: 2,
          compileStderr: null,
          totalDurationMs: 42,
          runBy: { id: "u1", displayName: "Alice", type: "user" },
          cases: [
            {
              caseIndex: 0,
              isCustom: false,
              verdict: "Accepted",
              input: "[[2,7,11,15],9]",
              expected: "[0,1]",
              actual: "[0,1]",
              userStdout: "dbg line\n",
              stdoutTruncated: false,
              stderr: "",
              timeMs: 1.2,
            },
            {
              caseIndex: 1,
              isCustom: true,
              verdict: "Executed",
              input: "[[1,2],3]",
              expected: null,
              actual: "[0,1]",
              userStdout: "",
              stdoutTruncated: false,
              stderr: "",
              timeMs: 0.9,
            },
          ],
          createdAt: "2026-12-27T00:00:00.000Z",
          startedAt: "2026-12-27T00:00:00.000Z",
          finishedAt: "2026-12-27T00:00:00.042Z",
        }}
      />
    );

    expect(screen.getByTestId("sample-result-verdict")).toHaveTextContent("Accepted");
    expect(screen.getByTestId("sample-result-runtime")).toHaveTextContent("42 ms");
    expect(screen.getByTestId("sample-result-stdout")).toHaveTextContent("dbg line");
    expect(screen.getByTestId("sample-result-expected")).toHaveTextContent("[0,1]");

    fireEvent.click(screen.getByTestId("result-case-pill-1"));
    expect(screen.queryByTestId("sample-result-stdout")).toBeNull();
    expect(screen.queryByTestId("sample-result-expected")).toBeNull();
  });

  it("ProblemPanel shows labeled params and Load in Testcase for function mode", () => {
    const onLoad = vi.fn();
    render(
      <ProblemPanel
        problem={{
          id: "507f1f77bcf86cd799439022",
          slug: "pilot-two-sum",
          title: "Two Sum",
          statementMd: "Find two numbers.",
          constraintsMd: "",
          difficulty: "easy",
          topics: ["arrays"],
          samples: [{ input: "[[2,7,11,15],9]", expected: "[0,1]" }],
          starterCode: { python: "pass", cpp: "", javascript: "" },
          executionMode: "function",
          entrypoint: "twoSum",
          paramMeta,
          returnType: "int[]",
          compareMode: "unordered_array",
          testCount: 55,
          hiddenTestCount: 52,
          visibility: "bank",
          source: "pilot",
          license: "MIT",
        }}
        hasProblemId={true}
        isLoading={false}
        error={null}
        canChangeProblem={false}
        submissions={[]}
        isLoadingSubmissions={false}
        onUseSampleStdin={vi.fn()}
        onLoadSampleTestcase={onLoad}
        onChangeProblem={vi.fn()}
        onSelectSubmission={vi.fn()}
        onRefreshSubmissions={vi.fn()}
      />
    );

    expect(screen.getByText(/nums =/)).toBeInTheDocument();
    expect(screen.getByTestId("load-sample-testcase-0")).toHaveTextContent(
      "Load in Testcase"
    );
    fireEvent.click(screen.getByTestId("load-sample-testcase-0"));
    expect(onLoad).toHaveBeenCalledWith(0);
  });
});
