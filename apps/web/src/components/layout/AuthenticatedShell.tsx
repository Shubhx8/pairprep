import { useState, useEffect, useCallback, useMemo, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  BarChart3,
  Bookmark,
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  Command,
  Flame,
  FolderKanban,
  Layers,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  User,
  X,
  FilePlus2,
  Library,
  Sparkles,
  Target,
} from "lucide-react";
import { useAuth } from "../../lib/authContext.js";
import { useUserSettingsContext } from "../../lib/UserSettingsContext.js";
import { useCommandPalette } from "../../lib/CommandPaletteContext.js";
import { ThemeQuickToggle } from "../workspace/ThemeQuickToggle.js";
import { Button } from "../ui/Button.js";
import { ProfileModal } from "../ProfileModal.js";
import { cn } from "../../lib/utils.js";

const SIDEBAR_STORAGE_KEY = "pairprep:sidebar-collapsed";

export type SidebarTrackView = "pairprep-150" | "blind-75" | "all" | "custom" | "saved";

export interface AuthenticatedShellProps {
  children: ReactNode;
  rightRail?: ReactNode;
  streakCount?: number | null;
  activeToday?: boolean;
  onStreakClick?: () => void;
  onNewRoom: () => void;
  onOpenCustomProblem?: () => void;
  activeTrackView?: SidebarTrackView;
  onTrackViewChange?: (view: SidebarTrackView) => void;
}

/**
 * 3-column LeetCode-meets-Linear authenticated shell.
 * Imported ONLY by lazy route chunks (/problems, /dashboard) so App Entry JS stays flat.
 */
export function AuthenticatedShell({
  children,
  rightRail,
  streakCount = null,
  activeToday = false,
  onStreakClick,
  onNewRoom,
  onOpenCustomProblem,
  activeTrackView,
  onTrackViewChange,
}: AuthenticatedShellProps) {
  const { user, logout } = useAuth();
  const { openSettings } = useUserSettingsContext();
  const { openPalette } = useCommandPalette();
  const location = useLocation();

  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);

  const toggleSidebar = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Close mobile drawer automatically on route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.search]);

  const isProblemsRoute = location.pathname.startsWith("/problems");
  const isSessionsRoute = location.pathname.startsWith("/dashboard");
  const isAdminMetricsRoute = location.pathname.startsWith("/admin/metrics");

  const resolvedTrackView = useMemo<SidebarTrackView>(() => {
    if (activeTrackView) return activeTrackView;
    const params = new URLSearchParams(location.search);
    const t = params.get("track");
    if (
      t === "pairprep-150" ||
      t === "blind-75" ||
      t === "all" ||
      t === "custom" ||
      t === "saved"
    ) {
      return t;
    }
    return "all";
  }, [activeTrackView, location.search]);

  const navItemClass = (active: boolean, compact: boolean) =>
    cn(
      "group flex items-center gap-2.5 rounded-lg text-sm font-medium transition-[background-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
      compact ? "justify-center h-9 w-9 mx-auto" : "px-2.5 py-2 w-full",
      active
        ? "bg-primary/12 text-primary border border-primary/25"
        : "border border-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover"
    );

  const renderSidebarBody = (compact: boolean, onCloseMobile?: () => void) => (
    <div className="flex h-full flex-col">
      {/* Brand + Collapse Toggle */}
      <div
        className={cn(
          "h-14 border-b border-border-subtle flex items-center shrink-0",
          compact ? "justify-center px-2" : "justify-between px-3.5"
        )}
      >
        <Link
          to="/problems"
          onClick={onCloseMobile}
          className="inline-flex items-center gap-2.5 min-w-0 font-semibold text-sm tracking-tight text-text-primary hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
          title="PairPrep"
        >
          <img
            src="/images/pairprep-logo.png"
            alt=""
            className="h-6 w-6 rounded-md shrink-0"
            aria-hidden="true"
          />
          {!compact && <span className="truncate">PairPrep</span>}
        </Link>

        {!compact && !onCloseMobile && (
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            data-testid="sidebar-collapse-toggle"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Expand button when desktop sidebar collapsed */}
      {compact && !onCloseMobile && (
        <div className="pt-2.5 flex justify-center">
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            data-testid="sidebar-collapse-toggle"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Primary Nav ("Menu") */}
      <nav
        aria-label="Workspace navigation"
        className="flex-1 overflow-y-auto overscroll-contain px-2.5 py-3 space-y-5"
      >
        <div className="space-y-1">
          {!compact && (
            <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-[0.08em] text-text-subtle">
              Tracks
            </p>
          )}
          {(
            [
              { id: "pairprep-150", label: "PairPrep 150", Icon: Layers },
              { id: "blind-75", label: "Blind 75", Icon: Target },
              { id: "all", label: "All Problems", Icon: Library },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = isProblemsRoute && resolvedTrackView === id;
            return onTrackViewChange && isProblemsRoute ? (
              <button
                key={id}
                type="button"
                title={label}
                data-testid={`nav-track-${id}`}
                onClick={() => {
                  onTrackViewChange(id);
                  onCloseMobile?.();
                }}
                className={navItemClass(active, compact)}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <span className="truncate">{label}</span>}
              </button>
            ) : (
              <Link
                key={id}
                to={`/problems?track=${id}`}
                title={label}
                data-testid={`nav-track-${id}`}
                onClick={onCloseMobile}
                className={navItemClass(active, compact)}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <span className="truncate">{label}</span>}
              </Link>
            );
          })}
        </div>

        {/* Personal Library */}
        <div className="pt-3 border-t border-border-subtle space-y-1">
          {!compact && (
            <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-[0.08em] text-text-subtle">
              Library
            </p>
          )}
          {(
            [
              { id: "custom", label: "Custom Problems", Icon: Sparkles },
              { id: "saved", label: "Saved", Icon: Bookmark },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = isProblemsRoute && resolvedTrackView === id;
            return onTrackViewChange && isProblemsRoute ? (
              <button
                key={id}
                type="button"
                title={label}
                data-testid={`nav-track-${id}`}
                onClick={() => {
                  onTrackViewChange(id);
                  onCloseMobile?.();
                }}
                className={navItemClass(active, compact)}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <span className="truncate">{label}</span>}
              </button>
            ) : (
              <Link
                key={id}
                to={`/problems?track=${id}`}
                title={label}
                data-testid={`nav-track-${id}`}
                onClick={onCloseMobile}
                className={navItemClass(active, compact)}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <span className="truncate">{label}</span>}
              </Link>
            );
          })}

          {onOpenCustomProblem && (
            <button
              type="button"
              title="New custom problem"
              data-testid="sidebar-custom-problem-button"
              onClick={() => {
                onCloseMobile?.();
                onOpenCustomProblem();
              }}
              className={navItemClass(false, compact)}
            >
              <FilePlus2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              {!compact && <span className="truncate">New Custom</span>}
            </button>
          )}
        </div>

        {/* Workspace */}
        <div className="pt-3 border-t border-border-subtle space-y-1">
          {!compact && (
            <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-[0.08em] text-text-subtle">
              Workspace
            </p>
          )}
          <Link
            to="/problems"
            aria-current={isProblemsRoute ? "page" : undefined}
            title="Problems"
            data-testid="nav-problems"
            onClick={onCloseMobile}
            className={cn(
              navItemClass(false, compact),
              isProblemsRoute && "text-text-primary font-semibold"
            )}
          >
            <BookOpen
              className={cn("h-4 w-4 shrink-0", isProblemsRoute && "text-primary")}
              aria-hidden="true"
            />
            {!compact && <span>Problems</span>}
          </Link>
          <Link
            to="/dashboard"
            aria-current={isSessionsRoute ? "page" : undefined}
            title="My Rooms"
            data-testid="nav-sessions"
            onClick={onCloseMobile}
            className={navItemClass(isSessionsRoute, compact)}
          >
            <FolderKanban className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!compact && <span>My Rooms</span>}
          </Link>
          {user?.role === "owner-admin" && (
            <Link
              to="/admin/metrics"
              aria-current={isAdminMetricsRoute ? "page" : undefined}
              title="Metrics"
              data-testid="nav-admin-metrics"
              onClick={onCloseMobile}
              className={navItemClass(isAdminMetricsRoute, compact)}
            >
              <BarChart3 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!compact && <span>Metrics</span>}
            </Link>
          )}
        </div>
      </nav>

      {/* Bottom Utilities */}
      <div
        className={cn(
          "border-t border-border-subtle p-2.5 shrink-0",
          compact
            ? "flex flex-col items-center gap-2"
            : "flex items-center justify-between gap-1.5"
        )}
      >
        <div className={cn("flex items-center gap-1.5", compact && "flex-col")}>
          <ThemeQuickToggle />
          <button
            type="button"
            onClick={() => {
              onCloseMobile?.();
              openSettings();
            }}
            data-testid="settings-drawer-button"
            aria-label="Workspace settings"
            title="Workspace settings (Ctrl+,)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => void logout()}
          aria-label="Sign out"
          title="Sign out"
          className={cn(
            "inline-flex items-center justify-center rounded-lg text-text-subtle hover:text-destructive-text hover:bg-destructive/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            compact ? "h-8 w-8" : "h-8 px-2.5 gap-1.5 text-xs font-medium"
          )}
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!compact && <span>Sign out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex">
      {/* Desktop Left Sidebar (same canvas surface + whisper border per craft guidelines) */}
      <aside
        data-testid="app-sidebar"
        className={cn(
          "hidden lg:flex flex-col border-r border-border-subtle bg-canvas sticky top-0 h-screen shrink-0 transition-[width] duration-150 ease-out",
          isCollapsed ? "w-[60px]" : "w-[220px]"
        )}
      >
        {renderSidebarBody(isCollapsed)}
      </aside>

      {/* Mobile Slide-Over Drawer (< lg) */}
      <DialogPrimitive.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-xs lg:hidden" />
          <DialogPrimitive.Content
            aria-label="Navigation menu"
            data-testid="mobile-nav-drawer"
            className="fixed inset-y-0 left-0 z-50 w-[260px] max-w-[85vw] bg-surface border-r border-border-subtle shadow-2xl lg:hidden overscroll-contain focus-visible:outline-none"
          >
            <DialogPrimitive.Title className="sr-only">
              PairPrep Navigation
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Switch between Problems, Sessions, library filters, and workspace settings.
            </DialogPrimitive.Description>
            {renderSidebarBody(false, () => setMobileMenuOpen(false))}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Right side: Sticky Header + Center Column + Optional Right Utility Rail */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-border-subtle bg-canvas/90 backdrop-blur-md px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              data-testid="mobile-nav-trigger"
              className="lg:hidden inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <Link
              to="/problems"
              aria-label="PairPrep home"
              className="lg:hidden inline-flex items-center gap-2 font-semibold text-sm text-text-primary shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            >
              <img
                src="/images/pairprep-logo.png"
                alt=""
                className="h-6 w-6 rounded-md"
                aria-hidden="true"
              />
              <span className="hidden min-[400px]:inline">PairPrep</span>
            </Link>

            <button
              type="button"
              onClick={openPalette}
              data-testid="shell-command-trigger"
              title="Open command palette (Ctrl+Shift+P)"
              className="hidden sm:inline-flex items-center gap-2 h-8 w-56 md:w-64 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-text-subtle hover:text-text-secondary hover:border-border-input transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1 text-left truncate">Search commands...</span>
              <kbd className="inline-flex items-center gap-0.5 rounded border border-border-subtle bg-surface-subtle px-1 py-0.5 font-mono text-[10px] text-text-secondary">
                <Command className="h-2.5 w-2.5" aria-hidden="true" />K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Streak Flame Pill (real server data when loaded) */}
            {streakCount !== null && (
              <button
                type="button"
                onClick={onStreakClick}
                data-testid="header-streak-pill"
                aria-label={`${streakCount}-day streak${activeToday ? ", active today" : ""}`}
                title={`${streakCount}-day streak${activeToday ? " (active today)" : " — practice today to keep it alive"}`}
                className={cn(
                  "inline-flex items-center gap-1 h-8 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  streakCount > 0 && activeToday
                    ? "border-success/40 bg-success/12 text-success"
                    : streakCount > 0
                      ? "border-warning/40 bg-warning/12 text-warning"
                      : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
                )}
              >
                <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{streakCount}</span>
              </button>
            )}

            {/* Avatar / Profile Trigger */}
            {user && (
              <button
                type="button"
                onClick={() => setIsProfileOpen(true)}
                aria-label="Open profile settings"
                title={user.displayName}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-surface text-xs font-semibold text-primary hover:border-primary/40 hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {user.displayName ? (
                  user.displayName.charAt(0).toUpperCase()
                ) : (
                  <User className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}

            {/* Primary CTA — top-right */}
            <Button
              variant="primary"
              size="sm"
              onClick={onNewRoom}
              aria-label="New Room"
              data-testid="shell-new-room-button"
              className="h-8 gap-1.5 px-2.5 sm:px-3 text-xs enabled:active:scale-[0.96] motion-reduce:active:scale-100"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">New Room</span>
            </Button>
          </div>
        </header>

        {/* Body Grid: Center Column + Right Utility Rail (~300px on xl, stacked below on < xl) */}
        <div className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6 flex flex-col xl:flex-row gap-5 min-w-0">
          <main className="flex-1 min-w-0">{children}</main>
          {rightRail && (
            <aside
              aria-label="Progress and quick actions"
              className="w-full xl:w-[300px] shrink-0 space-y-4"
            >
              {rightRail}
            </aside>
          )}
        </div>
      </div>

      <ProfileModal open={isProfileOpen} onOpenChange={setIsProfileOpen} />
    </div>
  );
}
