import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StreakCalendarCard } from "../problems/StreakCalendarCard.js";
import type { MeActivityResponse } from "../../lib/apiClient.js";

const mockActivity: MeActivityResponse = {
  currentStreak: 2,
  longestStreak: 5,
  activeToday: false,
  totalSolved: 3,
  solvedProblemIds: ["p1", "p2", "p3"],
  month: "2026-12",
  tz: "UTC",
  today: "2026-12-26",
  recentWeek: Array.from({ length: 7 }, (_, i) => ({
    date: `2026-12-${20 + i}`,
    status: i === 5 ? "solved" : i === 4 ? "practiced" : "none",
  })),
  days: Array.from({ length: 31 }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    return {
      date: `2026-12-${day}`,
      solvedCount: i + 1 === 25 ? 2 : 0,
      attemptCount: i + 1 === 24 ? 1 : 0,
      sessionCount: i + 1 === 25 ? 1 : 0,
      status: i + 1 === 25 ? "solved" : i + 1 === 24 ? "practiced" : "none",
    };
  }),
};

describe("StreakCalendarCard", () => {
  it("renders streak stats, inline day detail on click, and disables next month at current month", () => {
    const onMonthChange = vi.fn();
    const onExtendStreak = vi.fn();

    render(
      <StreakCalendarCard
        activity={mockActivity}
        isLoading={false}
        error={null}
        selectedMonth="2026-12"
        onMonthChange={onMonthChange}
        onExtendStreak={onExtendStreak}
      />
    );

    expect(screen.getByTestId("calendar-month-label")).toHaveTextContent("December 2026");
    expect(screen.getByTestId("calendar-current-streak")).toHaveTextContent("2");
    expect(screen.getByTestId("calendar-next-month")).toBeDisabled();

    fireEvent.click(screen.getByTestId("calendar-day-2026-12-25"));
    expect(screen.getByTestId("calendar-day-detail")).toHaveTextContent(
      "2 solved · 1 session"
    );

    fireEvent.click(screen.getByTestId("calendar-prev-month"));
    expect(onMonthChange).toHaveBeenCalledWith("2026-11");

    fireEvent.click(screen.getByTestId("extend-streak-button"));
    expect(onExtendStreak).toHaveBeenCalledTimes(1);
  });
});
