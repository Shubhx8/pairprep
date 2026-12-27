import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProblemsPage from "../ProblemsPage.js";
import { apiClient } from "../../lib/apiClient.js";
import * as authContextModule from "../../lib/authContext.js";
import type { ProblemSummaryDto } from "@pairprep/shared/problems";

const mockProblems: ProblemSummaryDto[] = [
  {
    id: "p1",
    slug: "two-target-sum",
    title: "Two Target Sum",
    difficulty: "easy",
    topics: ["arrays", "hash-map"],
    testCount: 7,
    hiddenTestCount: 5,
    visibility: "bank",
    source: "pairprep-original-mit",
    license: "MIT",
  },
  {
    id: "p2",
    slug: "min-covering-segment",
    title: "Required Signal Window",
    difficulty: "hard",
    topics: ["strings", "sliding-window"],
    testCount: 7,
    hiddenTestCount: 5,
    visibility: "bank",
    source: "pairprep-original-mit",
    license: "MIT",
  },
];

describe("ProblemsPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(authContextModule, "useAuth").mockReturnValue({
      user: {
        id: "usr_alice",
        provider: "github",
        displayName: "Alice",
        email: "alice@example.com",
        role: "user",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      status: "authenticated",
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      refreshMe: vi.fn(),
    });
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.startsWith("/problems")) {
        return { items: mockProblems, nextCursor: null };
      }
      if (url.startsWith("/rooms")) {
        return { rooms: [], nextCursor: undefined };
      }
      if (url.startsWith("/me/activity")) {
        return {
          currentStreak: 3,
          longestStreak: 5,
          activeToday: true,
          totalSolved: 1,
          solvedProblemIds: ["p1"],
          month: "2026-12",
          tz: "UTC",
          today: "2026-12-26",
          recentWeek: [],
          days: [],
        };
      }
      return {};
    });
  });

  it("renders problems, solved count, streak pill, and filters by difficulty and search", async () => {
    render(
      <MemoryRouter initialEntries={["/problems"]}>
        <ProblemsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Two Target Sum")).toBeInTheDocument();
      expect(screen.getByText("Required Signal Window")).toBeInTheDocument();
    });

    expect(screen.getByTestId("problems-solved-counter")).toHaveTextContent(
      "1 / 2 Solved"
    );
    expect(screen.getByTestId("header-streak-pill")).toHaveTextContent("3");

    fireEvent.click(screen.getByTestId("difficulty-filter-hard"));
    expect(screen.queryByText("Two Target Sum")).toBeNull();
    expect(screen.getByText("Required Signal Window")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("difficulty-filter-all"));
    fireEvent.change(screen.getByTestId("problems-search-input"), {
      target: { value: "two" },
    });
    expect(screen.getByText("Two Target Sum")).toBeInTheDocument();
    expect(screen.queryByText("Required Signal Window")).toBeNull();
  });
});
