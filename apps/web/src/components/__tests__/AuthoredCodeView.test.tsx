import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  SYSTEM_ACTOR_ID,
  computeContributionBreakdown,
  type AuthorInfo,
} from "@pairprep/shared/authorship";
import { AuthoredCodeView } from "../workspace/AuthoredCodeView.js";

const AUTHORS: AuthorInfo[] = [
  {
    actorId: "u-1",
    displayName: "Alice",
    isGuest: false,
    color: "#0072B2",
    initial: "A",
  },
  {
    actorId: "u-2",
    displayName: "Sam",
    isGuest: true,
    color: "#E69F00",
    initial: "S",
    labelSuffix: "#1",
  },
];

describe("AuthoredCodeView (ATTR-4, ATTR-5)", () => {
  it("renders per-line author initials, Starter badge, Mixed label, and breakdown summing to 100%", () => {
    const breakdown = computeContributionBreakdown(
      [
        { actorId: SYSTEM_ACTOR_ID, startOffset: 0, length: 13, text: "def solve():\n" },
        { actorId: "u-1", startOffset: 13, length: 8, text: "  x = 1\n" },
        { actorId: "u-1", startOffset: 21, length: 4, text: "  y=" },
        { actorId: "u-2", startOffset: 25, length: 4, text: "x+2\n" },
      ],
      AUTHORS
    );

    const { container } = render(
      <AuthoredCodeView authors={AUTHORS} breakdown={breakdown} />
    );

    expect(screen.getByTestId("authored-code-view")).toBeInTheDocument();
    expect(screen.getByTestId("authorship-breakdown-u-1")).toHaveTextContent("Alice");
    expect(screen.getByTestId("authorship-breakdown-u-2")).toHaveTextContent("Sam #1");
    expect(screen.getByLabelText("Starter code")).toBeInTheDocument();
    expect(screen.getByLabelText(/Mixed authors/i)).toBeInTheDocument();

    const sumChars = breakdown.entries.reduce((s, e) => s + e.charPct, 0);
    expect(Math.abs(sumChars - 100)).toBeLessThanOrEqual(1);

    // Ensure zero script/HTML injection
    expect(container.querySelector("script")).toBeNull();
  });

  it("renders clean empty state when there is no code", () => {
    render(
      <AuthoredCodeView
        authors={[]}
        breakdown={{ totalChars: 0, totalLines: 0, entries: [], lineAuthors: [] }}
      />
    );
    expect(screen.getByText("No code recorded.")).toBeInTheDocument();
  });
});
