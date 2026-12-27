import { useState, useMemo, useEffect, type RefObject } from "react";
import { ChevronLeft, ChevronRight, Flame, Check, ArrowRight } from "lucide-react";
import type { MeActivityDay, MeActivityResponse } from "../../lib/apiClient.js";
import { Skeleton } from "../ui/Skeleton.js";
import { cn } from "../../lib/utils.js";

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function formatDayShort(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  return `${MONTH_NAMES[m - 1]!.slice(0, 3)} ${d}`;
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getLeadingEmptySlots(monthKey: string): number {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).getUTCDay();
}

function formatUtcCountdown(): string {
  const now = new Date();
  const nextUtcMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0
  );
  const diffSec = Math.max(0, Math.floor((nextUtcMidnight - now.getTime()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)} left`;
}

export interface StreakCalendarCardProps {
  cardRef?: RefObject<HTMLElement>;
  activity: MeActivityResponse | null;
  isLoading: boolean;
  error: string | null;
  selectedMonth: string;
  onMonthChange: (nextMonth: string) => void;
  onExtendStreak?: () => void;
}

/**
 * Pure TypeScript timezone-aware Streak & Activity Calendar (0 extra dependencies).
 * Uses real MongoDB `submissions` + `room_members` aggregates from GET /api/v1/me/activity.
 */
export function StreakCalendarCard({
  cardRef,
  activity,
  isLoading,
  error,
  selectedMonth,
  onMonthChange,
  onExtendStreak,
}: StreakCalendarCardProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<string>(() => formatUtcCountdown());

  useEffect(() => {
    const id = setInterval(() => {
      setCountdown(formatUtcCountdown());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const currentMonthKey = activity?.today.slice(0, 7) ?? selectedMonth;
  const isAtCurrentMonth = selectedMonth >= currentMonthKey;

  const leadingBlanks = useMemo(
    () => getLeadingEmptySlots(selectedMonth),
    [selectedMonth]
  );

  const activeDay: MeActivityDay | null = useMemo(() => {
    if (!activity || activity.days.length === 0) return null;
    if (selectedDate) {
      const hit = activity.days.find((d) => d.date === selectedDate);
      if (hit) return hit;
    }
    const todayHit = activity.days.find((d) => d.date === activity.today);
    return todayHit ?? activity.days[activity.days.length - 1] ?? null;
  }, [activity, selectedDate]);

  const handleSelectMonth = (delta: number) => {
    setSelectedDate(null);
    onMonthChange(shiftMonth(selectedMonth, delta));
  };

  if (isLoading && !activity) {
    return (
      <section
        ref={cardRef}
        data-testid="streak-calendar-card"
        className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
        <Skeleton className="h-[196px] w-full rounded-lg" />
        <Skeleton className="h-8 w-full rounded-lg" />
      </section>
    );
  }

  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      data-testid="streak-calendar-card"
      aria-label="Practice streak and activity calendar"
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* Header: Month switcher + Streak stats */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => handleSelectMonth(-1)}
            aria-label="Previous month"
            data-testid="calendar-prev-month"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            data-testid="calendar-month-label"
            className="text-xs font-semibold text-text-primary tracking-tight tabular-nums truncate"
          >
            {formatMonthLabel(selectedMonth)}
          </span>
          <button
            type="button"
            onClick={() => handleSelectMonth(1)}
            disabled={isAtCurrentMonth}
            aria-label="Next month"
            data-testid="calendar-next-month"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            data-testid="calendar-current-streak"
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
              (activity?.currentStreak ?? 0) > 0 && activity?.activeToday
                ? "border-success/35 bg-success/12 text-success"
                : (activity?.currentStreak ?? 0) > 0
                  ? "border-warning/35 bg-warning/12 text-warning"
                  : "border-border-subtle bg-surface-subtle text-text-secondary"
            )}
          >
            <Flame className="h-3 w-3 shrink-0" aria-hidden="true" />
            {activity?.currentStreak ?? 0}
          </span>
          <span className="text-[11px] text-text-subtle tabular-nums">
            Best: {activity?.longestStreak ?? 0}d
          </span>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive-text">
          {error}
        </p>
      )}

      {/* Day N + UTC daily countdown (aria-live="off" so screen readers never spam ticks) */}
      {activity?.today && (
        <div className="flex items-center justify-between text-[11px] text-text-secondary tabular-nums px-0.5">
          <span className="font-semibold text-text-primary">
            Day {Number(activity.today.slice(8, 10))}
          </span>
          <span
            aria-live="off"
            title="Time remaining until UTC day reset"
            className="font-mono text-[10px] text-text-subtle"
          >
            {countdown}
          </span>
        </div>
      )}

      {/* 7-column calendar grid */}
      <div className="space-y-1">
        <div className="grid grid-cols-7 text-center" aria-hidden="true">
          {WEEKDAY_LABELS.map((lbl, idx) => (
            <span
              key={idx}
              className="py-1 text-[10px] font-medium uppercase text-text-subtle"
            >
              {lbl}
            </span>
          ))}
        </div>

        <div
          role="group"
          aria-label={formatMonthLabel(selectedMonth)}
          className="grid grid-cols-7 gap-y-1 text-center"
        >
          {Array.from({ length: leadingBlanks }).map((_, idx) => (
            <span key={`blank-${idx}`} className="h-8" aria-hidden="true" />
          ))}

          {(activity?.days ?? []).map((day) => {
            const dayNum = Number(day.date.slice(8, 10));
            const isToday = day.date === activity?.today;
            const isSelected = activeDay?.date === day.date;
            const needsNudge =
              isToday && (activity?.currentStreak ?? 0) > 0 && !activity?.activeToday;
            const statusText =
              day.status === "solved"
                ? `${day.solvedCount} solved`
                : day.status === "practiced"
                  ? `${day.attemptCount + day.sessionCount} practice events`
                  : "No activity";

            return (
              <button
                key={day.date}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${formatDayShort(day.date)}: ${statusText}`}
                data-testid={`calendar-day-${day.date}`}
                onClick={() => setSelectedDate(day.date)}
                className={cn(
                  "relative mx-auto flex h-7 w-7 items-center justify-center rounded-full text-[11px] tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  day.status === "solved" && "bg-success text-success-fg font-semibold",
                  day.status === "practiced" &&
                    "border border-primary/55 bg-primary/12 text-text-primary font-medium",
                  day.status === "none" &&
                    "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                  isToday && "ring-2 ring-ring ring-offset-1 ring-offset-surface",
                  isSelected && !isToday && "ring-1 ring-text-primary/60"
                )}
              >
                <span>{dayNum}</span>
                {needsNudge && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-warning ring-1 ring-surface"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline selected-day detail footer (no clipped floating tooltips) */}
      {activeDay && (
        <div
          data-testid="calendar-day-detail"
          className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-[11px] text-text-secondary flex items-center justify-between gap-2 tabular-nums"
        >
          <span className="font-medium text-text-primary shrink-0">
            {formatDayShort(activeDay.date)}
          </span>
          <span className="truncate text-right">
            {activeDay.solvedCount === 0 &&
            activeDay.attemptCount === 0 &&
            activeDay.sessionCount === 0
              ? "No activity"
              : [
                  activeDay.solvedCount > 0 ? `${activeDay.solvedCount} solved` : null,
                  activeDay.attemptCount > 0
                    ? `${activeDay.attemptCount} attempts`
                    : null,
                  activeDay.sessionCount > 0
                    ? `${activeDay.sessionCount} session${activeDay.sessionCount === 1 ? "" : "s"}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </span>
        </div>
      )}

      {/* 7-day momentum strip + nudge CTA */}
      <div className="pt-2 border-t border-border-subtle flex items-center justify-between gap-2">
        <div className="flex items-center gap-1" aria-label="Last 7 days activity">
          {(activity?.recentWeek ?? []).map((entry) => (
            <span
              key={entry.date}
              title={`${formatDayShort(entry.date)}: ${entry.status}`}
              className={cn(
                "inline-flex h-4 w-4 items-center justify-center rounded-full border",
                entry.status === "solved"
                  ? "border-success/50 bg-success text-success-fg"
                  : entry.status === "practiced"
                    ? "border-primary/50 bg-primary/20 text-primary"
                    : "border-border-subtle bg-surface-subtle text-text-subtle"
              )}
            >
              {entry.status === "solved" ? (
                <Check className="h-2.5 w-2.5" aria-hidden="true" />
              ) : entry.status === "practiced" ? (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-primary"
                  aria-hidden="true"
                />
              ) : null}
            </span>
          ))}
        </div>

        {activity?.activeToday ? (
          <span className="text-[11px] font-medium text-success">Streak safe</span>
        ) : onExtendStreak ? (
          <button
            type="button"
            onClick={onExtendStreak}
            data-testid="extend-streak-button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:text-primary-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            <span>
              {(activity?.currentStreak ?? 0) > 0 ? "Extend streak" : "Start streak"}
            </span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </section>
  );
}
