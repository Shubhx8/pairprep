import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/authContext.js";
import {
  activityApi,
  apiClient,
  ApiClientError,
  roomApi,
  type MeActivityResponse,
} from "../lib/apiClient.js";
import type { RoomDto, RoomListResponse, RoomType } from "@pairprep/shared";
import { AuthenticatedShell } from "../components/layout/AuthenticatedShell.js";
import { StreakCalendarCard } from "../components/problems/StreakCalendarCard.js";
import { QuickLaunchCard } from "../components/problems/QuickLaunchCard.js";
import { CreateRoomDialog } from "../components/CreateRoomDialog.js";
import { Button } from "../components/ui/Button.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { EmptyState } from "../components/ui/EmptyState.js";
import { ErrorState } from "../components/ui/ErrorState.js";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from "../components/ui/Modal.js";
import { ArrowRight, Check, Copy, FolderCode, Plus, Trash2 } from "lucide-react";
import { cn } from "../lib/utils.js";

type SessionFilter = "all" | "active" | "interview" | "practice" | "ended";

function detectTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function currentMonthInTz(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value ?? "2026";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    return `${y}-${m}`;
  } catch {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  }
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { user, status } = useAuth();
  const tz = useMemo(() => detectTimeZone(), []);
  const calendarRef = useRef<HTMLElement | null>(null);

  const [rooms, setRooms] = useState<RoomDto[]>([]);
  const [problemTitles, setProblemTitles] = useState<Record<string, string>>({});
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(
    null
  );
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<RoomDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState(() => currentMonthInTz(tz));
  const [activity, setActivity] = useState<MeActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  const [createDialog, setCreateDialog] = useState<{
    open: boolean;
    roomType: RoomType;
    timeLimitMin: number;
  }>({ open: false, roomType: "practice", timeLimitMin: 45 });

  useEffect(() => {
    document.title = "Sessions · PairPrep";
    let meta = document.querySelector('meta[name="robots"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "noindex, nofollow");
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta) {
        meta.setAttribute("content", "index, follow");
      }
    };
  }, []);

  const fetchRooms = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await apiClient.get<RoomListResponse>("/rooms?limit=12");
      setRooms(data.rooms);
      setNextCursor(data.nextCursor);
      if (data.problemMeta) {
        const titles: Record<string, string> = {};
        for (const [id, meta] of Object.entries(data.problemMeta)) {
          titles[id] = meta.title;
        }
        setProblemTitles(titles);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ message: err.message, requestId: err.requestId });
      } else {
        setError({ message: "Failed to load rooms. Please try again." });
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated") {
      void fetchRooms();
    } else if (status === "anonymous") {
      setIsLoading(false);
    }
  }, [status, fetchRooms]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    setActivityLoading(true);
    setActivityError(null);
    activityApi
      .get({ month: selectedMonth, tz })
      .then((res) => {
        if (!cancelled) setActivity(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setActivityError(
          err instanceof ApiClientError ? err.message : "Failed to load activity."
        );
      })
      .finally(() => {
        if (!cancelled) setActivityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, selectedMonth, tz]);

  const handleLoadMore = async () => {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const data = await apiClient.get<RoomListResponse>(
        `/rooms?limit=12&cursor=${encodeURIComponent(nextCursor)}`
      );
      setRooms((prev) => [...prev, ...data.rooms]);
      setNextCursor(data.nextCursor);
      if (data.problemMeta) {
        setProblemTitles((prev) => {
          const next = { ...prev };
          for (const [id, meta] of Object.entries(data.problemMeta!)) {
            next[id] = meta.title;
          }
          return next;
        });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ message: err.message, requestId: err.requestId });
      }
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleCopyInvite = async (slug: string) => {
    const url = `${window.location.origin}/r/${slug}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedSlug(slug);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedSlug(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      await roomApi.deleteRoom(deleteTarget.slug);
      setRooms((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setError({
        message: err instanceof ApiClientError ? err.message : "Failed to delete room.",
      });
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredRooms = useMemo(() => {
    return rooms.filter((r) => {
      if (filter === "active") return r.status === "open" || r.status === "live";
      if (filter === "interview") return r.type === "interview";
      if (filter === "practice") return r.type === "practice";
      if (filter === "ended") return r.status === "ended" || r.status === "archived";
      return true;
    });
  }, [rooms, filter]);

  if (status === "anonymous") {
    return (
      <main className="min-h-screen bg-canvas text-text-primary flex flex-col justify-center items-center px-4">
        <div className="max-w-md w-full bg-surface border border-border-subtle rounded-2xl p-8 text-center shadow-xl">
          <div className="inline-flex p-3 rounded-xl bg-primary/10 text-primary mb-4">
            <FolderCode className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Sign in to your Sessions</h1>
          <p className="mt-2 text-sm text-text-secondary leading-relaxed">
            Access your practice history, active collaborative sessions, and shared
            workspaces.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <Button asChild variant="primary" className="w-full">
              <Link to="/login?returnTo=/dashboard">Sign In with OAuth</Link>
            </Button>
            <Button asChild variant="ghost" className="w-full">
              <Link to="/">Back to Homepage</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const rightRail = (
    <>
      <StreakCalendarCard
        cardRef={calendarRef}
        activity={activity}
        isLoading={activityLoading}
        error={activityError}
        selectedMonth={selectedMonth}
        onMonthChange={setSelectedMonth}
        onExtendStreak={() => navigate("/problems")}
      />
      <QuickLaunchCard
        onStartInterview={(durationMin) =>
          setCreateDialog({
            open: true,
            roomType: "interview",
            timeLimitMin: durationMin,
          })
        }
      />
    </>
  );

  return (
    <AuthenticatedShell
      rightRail={rightRail}
      streakCount={activity ? activity.currentStreak : null}
      activeToday={activity?.activeToday ?? false}
      onStreakClick={() => {
        calendarRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        calendarRef.current?.focus({ preventScroll: true });
      }}
      onNewRoom={() =>
        setCreateDialog({ open: true, roomType: "practice", timeLimitMin: 45 })
      }
    >
      <div className="space-y-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-text-primary">
            Sessions
          </h1>
          <p className="text-xs sm:text-sm text-text-secondary mt-0.5">
            Your collaborative practice rooms and mock interview rounds.
          </p>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "interview", label: "Interview" },
              { id: "practice", label: "Practice" },
              { id: "ended", label: "Ended" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                "h-8 rounded-full border px-3 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filter === tab.id
                  ? "border-primary/40 bg-primary/12 text-primary"
                  : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        )}

        {!isLoading && error && (
          <ErrorState
            title="Unable to load your rooms"
            message={error.message}
            requestId={error.requestId}
            onRetry={() => void fetchRooms()}
          />
        )}

        {!isLoading && !error && rooms.length === 0 && (
          <EmptyState
            title="No rooms created yet"
            description="Create your first practice room or mock interview to collaborate in real-time and evaluate solutions in the sandbox."
            icon={<FolderCode className="h-10 w-10 text-primary" />}
            action={
              <Button
                variant="primary"
                onClick={() =>
                  setCreateDialog({ open: true, roomType: "practice", timeLimitMin: 45 })
                }
              >
                <Plus className="h-4 w-4 mr-1.5" /> Create a Practice Room
              </Button>
            }
          />
        )}

        {!isLoading && !error && rooms.length > 0 && filteredRooms.length === 0 && (
          <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-xs text-text-secondary">
            No sessions match this filter.
          </div>
        )}

        {/* Hairline-divided session ledger */}
        {!isLoading && !error && filteredRooms.length > 0 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border-subtle bg-surface overflow-hidden">
              <ul className="divide-y divide-border-subtle">
                {filteredRooms.map((room, idx) => {
                  const isOwner = user?.id === room.ownerId;
                  const isClosed = room.status === "ended" || room.status === "archived";
                  const attachedTitle = room.problemId
                    ? problemTitles[room.problemId]
                    : undefined;
                  const dateStr = new Date(room.createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  });
                  const statusLabel =
                    room.status === "live"
                      ? "Live"
                      : room.status === "open"
                        ? "Lobby"
                        : room.status === "ended"
                          ? "Ended"
                          : "Archived";

                  return (
                    <li
                      key={room.id}
                      className={cn(
                        "px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors hover:bg-surface-hover",
                        idx % 2 === 1 && "bg-surface-subtle/50"
                      )}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-text-primary truncate">
                            {room.title}
                          </span>
                          <span className="inline-flex items-center rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium capitalize text-text-secondary">
                            {room.type}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
                              isClosed
                                ? "bg-surface-subtle text-text-subtle"
                                : room.status === "live"
                                  ? "bg-success/12 text-success"
                                  : "bg-primary/12 text-primary"
                            )}
                          >
                            <span
                              className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                isClosed
                                  ? "bg-text-subtle"
                                  : room.status === "live"
                                    ? "bg-success"
                                    : "bg-primary"
                              )}
                              aria-hidden="true"
                            />
                            {statusLabel}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-text-subtle tabular-nums">
                          <span className="font-mono">{room.language}</span>
                          <span>
                            {room.memberCount}/{room.type === "interview" ? 2 : 6} seats
                          </span>
                          <span>{dateStr}</span>
                          {attachedTitle && (
                            <span className="text-text-secondary truncate max-w-[200px]">
                              · {attachedTitle}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCopyInvite(room.slug)}
                          aria-label={`Copy invite link for ${room.title}`}
                          title="Copy invite link"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {copiedSlug === room.slug ? (
                            <Check
                              className="h-3.5 w-3.5 text-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>

                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(room)}
                            aria-label={`Delete ${room.title}`}
                            title="Delete room"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-subtle bg-surface text-text-subtle hover:text-destructive-text hover:border-destructive/40 hover:bg-destructive/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}

                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => navigate(`/r/${room.slug}`)}
                          className="h-8 gap-1 text-xs"
                        >
                          {isClosed ? "View" : "Resume"}
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            {nextCursor && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="outline"
                  onClick={() => void handleLoadMore()}
                  isLoading={isLoadingMore}
                  className="px-6"
                >
                  Load More Rooms
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <CreateRoomDialog
        open={createDialog.open}
        onOpenChange={(open) => setCreateDialog((prev) => ({ ...prev, open }))}
        initialRoomType={createDialog.roomType}
        initialTimeLimitMin={createDialog.timeLimitMin}
        onCreated={(newRoom) => setRooms((prev) => [newRoom, ...prev])}
      />

      <Modal
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <ModalContent className="sm:max-w-sm">
          <ModalHeader>
            <ModalTitle>Delete session?</ModalTitle>
            <ModalDescription>
              This permanently removes{" "}
              <span className="font-medium text-text-primary">{deleteTarget?.title}</span>{" "}
              and its messages, code history, and submissions.
            </ModalDescription>
          </ModalHeader>
          <ModalFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              isLoading={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </AuthenticatedShell>
  );
}
