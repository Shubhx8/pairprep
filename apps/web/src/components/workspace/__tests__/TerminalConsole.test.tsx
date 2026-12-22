import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { RunVerdict } from "@pairprep/shared";
import {
  TerminalConsole,
  INITIAL_CONSOLE_RUN_STATE,
  INITIAL_RENDER_CAP_CHARS,
  VERDICT_META,
  type ConsoleRunState,
} from "../TerminalConsole.js";

function makeFinishedState(overrides: Partial<ConsoleRunState> = {}): ConsoleRunState {
  return {
    ...INITIAL_CONSOLE_RUN_STATE,
    status: "finished",
    runId: "run-1",
    language: "python",
    verdict: "Completed",
    stdout: "hello\n",
    stderr: "",
    exitCode: 0,
    durationMs: 42,
    runBy: { id: "u1", displayName: "Alice", type: "user" },
    finishedAt: "2026-12-13T00:00:00.000Z",
    ...overrides,
  };
}

describe("TerminalConsole component (T11)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders Output, Errors, and Input tabs without preview mode and forwards stdin on Run", () => {
    const onRun = vi.fn();
    render(<TerminalConsole language="python" onRun={onRun} />);

    expect(screen.getByTestId("terminal-console")).toBeInTheDocument();
    expect(screen.queryByText(/Preview Mode/i)).toBeNull();
    expect(screen.getByRole("tab", { name: /Output/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Errors/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Input/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Input/i }));
    const textarea = screen.getByTestId("terminal-stdin-textarea");
    fireEvent.change(textarea, { target: { value: "42\n" } });

    fireEvent.click(screen.getByTestId("terminal-run-button"));
    expect(onRun).toHaveBeenCalledWith("42\n");
  });

  it("renders every PRD verdict badge (icon + word), explanation, and hint", () => {
    const verdicts = Object.keys(VERDICT_META) as RunVerdict[];
    const { rerender } = render(<TerminalConsole language="cpp" />);

    for (const verdict of verdicts) {
      rerender(
        <TerminalConsole
          language="cpp"
          runState={makeFinishedState({ verdict, runId: `run-${verdict}` })}
        />
      );
      const badge = screen.getByTestId("terminal-verdict-badge");
      expect(badge).toHaveTextContent(verdict);
      expect(badge.querySelector("svg")).not.toBeNull();

      const explanationBox = screen.getByTestId("terminal-verdict-explanation");
      expect(explanationBox).toHaveTextContent(VERDICT_META[verdict].explanation);
      expect(explanationBox).toHaveTextContent(VERDICT_META[verdict].hint);
    }
  });

  it("caps initial render at 100 KB with Show more toggle and shows Truncated badge", () => {
    const bigStdout = "A".repeat(INITIAL_RENDER_CAP_CHARS + 5 * 1024);
    render(
      <TerminalConsole
        language="python"
        runState={makeFinishedState({
          stdout: bigStdout,
          truncated: true,
          stdoutTruncated: true,
        })}
      />
    );

    expect(screen.getByTestId("terminal-truncated-badge")).toHaveTextContent("Truncated");

    const pre = screen.getByTestId("terminal-stdout-pre");
    expect(pre.textContent?.length).toBe(INITIAL_RENDER_CAP_CHARS);

    const toggleBtn = screen.getByTestId("terminal-show-more-button");
    expect(toggleBtn).toHaveTextContent(/Show more/i);
    fireEvent.click(toggleBtn);

    expect(screen.getByTestId("terminal-stdout-pre").textContent?.length).toBe(
      bigStdout.length
    );
    expect(screen.getByTestId("terminal-show-more-button")).toHaveTextContent(
      /Show less/i
    );
  });

  it("strips ANSI/terminal escape sequences and renders HTML payloads as safe plain text", () => {
    const dirtyStdout =
      "\u001b[31mred\u001b[0m \u001b]0;evil\u0007<script>alert('xss')</script><img src=x onerror=alert(1)>";
    render(
      <TerminalConsole
        language="javascript"
        runState={makeFinishedState({ stdout: dirtyStdout })}
      />
    );

    const pre = screen.getByTestId("terminal-stdout-pre");
    expect(pre.textContent).toBe(
      "red <script>alert('xss')</script><img src=x onerror=alert(1)>"
    );
    expect(pre.querySelector("script")).toBeNull();
    expect(pre.querySelector("img")).toBeNull();
  });

  it("shows live 429 Retry-After countdown and disables Run until countdown expires", () => {
    vi.useFakeTimers();
    render(
      <TerminalConsole
        language="python"
        runState={{
          ...INITIAL_CONSOLE_RUN_STATE,
          status: "failed",
          errorKind: "rate_limit",
          retryAfterSec: 4,
          errorMessage: "Too many requests",
        }}
      />
    );

    expect(screen.getByTestId("terminal-error-banner")).toHaveTextContent("Retry in 4s");
    expect(screen.getByTestId("terminal-run-button")).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("terminal-error-banner")).toHaveTextContent("Retry in 2s");
    expect(screen.getByTestId("terminal-run-button")).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("terminal-run-button")).not.toBeDisabled();
  });

  it("shows friendly unavailable banner on 503 / runner down", () => {
    render(
      <TerminalConsole
        language="python"
        runState={{
          ...INITIAL_CONSOLE_RUN_STATE,
          status: "failed",
          errorKind: "unavailable",
          errorMessage: "Run is unavailable right now. You can keep editing.",
        }}
      />
    );

    expect(screen.getByTestId("terminal-error-banner")).toHaveTextContent(
      "Run is unavailable right now. You can keep editing."
    );
  });

  it("disables Run for viewers, ended rooms, and pending user runs with clear reason", () => {
    const { rerender } = render(<TerminalConsole language="python" isViewer={true} />);
    expect(screen.getByTestId("terminal-run-button")).toBeDisabled();
    expect(screen.getByTestId("terminal-disabled-reason")).toHaveTextContent(
      /viewers cannot run code/i
    );

    rerender(<TerminalConsole language="python" isRoomEnded={true} />);
    expect(screen.getByTestId("terminal-run-button")).toBeDisabled();
    expect(screen.getByTestId("terminal-disabled-reason")).toHaveTextContent(
      /Session ended/i
    );

    rerender(
      <TerminalConsole
        language="python"
        runState={{
          ...INITIAL_CONSOLE_RUN_STATE,
          status: "queued",
          runId: "r-q",
          queuePosition: 3,
        }}
      />
    );
    expect(screen.getByTestId("terminal-run-button")).toBeDisabled();
    expect(screen.getByTestId("terminal-status-pill")).toHaveTextContent("Queued (#3)");
  });

  it("announces completion in aria-live='polite' region and preserves scrolled-up position", () => {
    const { rerender } = render(
      <TerminalConsole
        language="python"
        runState={makeFinishedState({ stdout: "line1\n" })}
      />
    );

    const liveRegion = screen.getByTestId("terminal-live-region");
    expect(liveRegion).toHaveAttribute("aria-live", "polite");
    expect(liveRegion).toHaveTextContent("Run finished: Completed by Alice");

    const scroller = screen.getByTestId("terminal-output-scroll");
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 200 });
    scroller.scrollTop = 100; // Scrolled up manually
    fireEvent.scroll(scroller);

    rerender(
      <TerminalConsole
        language="python"
        runState={makeFinishedState({ stdout: "line1\nline2\n", runId: "run-2" })}
      />
    );
    // Should NOT jump to bottom while user scrolled up
    expect(scroller.scrollTop).toBe(100);
  });

  it("copies active output and toggles expanded height", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <TerminalConsole
        language="python"
        runState={makeFinishedState({ stdout: "copied-output\n" })}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("terminal-copy-button"));
    });
    expect(writeText).toHaveBeenCalledWith("copied-output\n");

    const container = screen.getByTestId("terminal-console");
    expect(container).toHaveClass("h-36");
    const expandBtn = screen.getByTestId("terminal-expand-button");
    expect(expandBtn).toHaveAttribute("aria-pressed", "false");
    expect(expandBtn).toHaveAttribute("aria-label", "Expand Console Height");
    fireEvent.click(expandBtn);
    expect(container).toHaveClass("h-64");
    expect(expandBtn).toHaveAttribute("aria-pressed", "true");
    expect(expandBtn).toHaveAttribute("aria-label", "Minimize Console Height");
  });

  it("supports controlled expand/minimize callback when fillContainer is true", () => {
    const onToggleExpand = vi.fn();
    const { rerender } = render(
      <TerminalConsole
        language="python"
        fillContainer={true}
        isExpanded={false}
        onToggleExpand={onToggleExpand}
      />
    );

    const container = screen.getByTestId("terminal-console");
    expect(container).toHaveClass("h-full");

    const expandBtn = screen.getByTestId("terminal-expand-button");
    expect(expandBtn).toHaveAttribute("aria-pressed", "false");
    expect(expandBtn).toHaveAttribute("aria-label", "Expand Console Height");
    expect(expandBtn).toHaveAttribute("title", "Expand Console");

    fireEvent.click(expandBtn);
    expect(onToggleExpand).toHaveBeenCalledTimes(1);

    rerender(
      <TerminalConsole
        language="python"
        fillContainer={true}
        isExpanded={true}
        onToggleExpand={onToggleExpand}
      />
    );

    expect(expandBtn).toHaveAttribute("aria-pressed", "true");
    expect(expandBtn).toHaveAttribute("aria-label", "Minimize Console Height");
    expect(expandBtn).toHaveAttribute("title", "Minimize Console");

    fireEvent.click(expandBtn);
    expect(onToggleExpand).toHaveBeenCalledTimes(2);
  });
});
