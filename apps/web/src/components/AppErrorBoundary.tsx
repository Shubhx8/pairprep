import React, { type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "../observability/errorReporter.js";

const RELOAD_STORAGE_KEY = "pairprep:error_reload_at";
const REPEAT_CRASH_WINDOW_MS = 10_000;

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  reloadedRecently: boolean;
}

function isChunkLoadError(err: Error): boolean {
  if (err.name === "ChunkLoadError") return true;
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed/i.test(
    err.message || ""
  );
}

function hasReloadedRecently(): boolean {
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < REPEAT_CRASH_WINDOW_MS;
  } catch {
    return false;
  }
}

function markManualReload(): void {
  try {
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
  } catch {
    // Private mode / disabled storage
  }
}

/**
 * Top-level React ErrorBoundary capturing render crashes via Option B relay.
 * Never auto-reloads; checks sessionStorage inside try/catch so repeat crashes
 * within 10s surface a calm "Go to home" recovery path immediately.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      isChunkError: false,
      reloadedRecently: false,
    };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
      reloadedRecently: hasReloadedRecently(),
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError({
      kind: "react_boundary",
      name: error.name || "Error",
      message: error.message || error.name || "React render error",
      ...(typeof error.stack === "string" ? { stack: error.stack } : {}),
      ...(typeof info.componentStack === "string"
        ? { componentStack: info.componentStack }
        : {}),
    });
  }

  private handleReload = (): void => {
    markManualReload();
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const heading = this.state.isChunkError
      ? "A new version of PairPrep is available"
      : "Something went wrong";
    const description = this.state.reloadedRecently
      ? "This page encountered a repeated error. Return home to continue safely."
      : this.state.isChunkError
        ? "Reload this page to load the latest version."
        : "An unexpected error occurred while rendering this page.";

    return (
      <main
        role="alert"
        data-testid="app-error-boundary"
        className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-xl border border-border-subtle bg-surface p-6 space-y-4 text-center">
          <h1 className="text-lg font-semibold text-text-primary">{heading}</h1>
          <p className="text-sm text-text-secondary">{description}</p>
          <div className="flex items-center justify-center gap-3 pt-1">
            {!this.state.reloadedRecently && (
              <button
                type="button"
                onClick={this.handleReload}
                className="px-4 py-2 rounded-lg bg-text-primary text-canvas text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer"
              >
                Reload page
              </button>
            )}
            <a
              href="/"
              className="px-4 py-2 rounded-lg border border-border-subtle bg-canvas text-text-primary text-sm font-medium hover:bg-surface-hover transition-colors"
            >
              Go to home
            </a>
          </div>
        </div>
      </main>
    );
  }
}
