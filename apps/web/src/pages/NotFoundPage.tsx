import type { FC } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Compass, Home } from "lucide-react";
import { ThemeQuickToggle } from "../components/workspace/ThemeQuickToggle.js";

/**
 * Semantic, accessible 404 screen for unknown client routes (PRD UI-2 / §21.1).
 */
export const NotFoundPage: FC = () => {
  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      <header className="h-14 border-b border-border-subtle bg-surface/90 px-4 sm:px-6 flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-text-primary hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md px-1"
        >
          <img
            src="/images/pairprep-logo.png"
            alt=""
            className="h-6 w-6 rounded-md"
            aria-hidden="true"
          />
          <span>PairPrep</span>
        </Link>
        <ThemeQuickToggle />
      </header>

      <main
        data-testid="not-found-page"
        className="flex-1 flex items-center justify-center px-4 py-16"
      >
        <section className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-8 text-center shadow-sm">
          <div className="mx-auto mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-text-secondary">
            <Compass className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="text-xs font-mono uppercase tracking-widest text-text-muted mb-2">
            Error 404
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-text-primary mb-2">
            Page not found
          </h1>
          <p className="text-sm text-text-secondary leading-relaxed mb-7">
            The page you requested does not exist or may have been moved. Check the URL or
            return to your workspace.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/dashboard"
              data-testid="not-found-dashboard-link"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm font-medium hover:opacity-95 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Dashboard
            </Link>
            <Link
              to="/"
              data-testid="not-found-home-link"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-canvas text-text-primary hover:bg-surface-hover px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              Home
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
};

export default NotFoundPage;
