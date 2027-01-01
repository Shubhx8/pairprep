import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/authContext.js";
import { UserSettingsProvider } from "./lib/UserSettingsContext.js";
import { CommandPaletteProvider } from "./lib/CommandPaletteContext.js";
import { Skeleton } from "./components/ui/Skeleton.js";
import { AppErrorBoundary } from "./components/AppErrorBoundary.js";
import { installGlobalErrorReporter } from "./observability/errorReporter.js";

installGlobalErrorReporter();

const LandingPage = lazy(() => import("./marketing/landing.js"));
const LoginPage = lazy(() => import("./marketing/login.js"));
const InterviewPage = lazy(() => import("./marketing/interview.js"));
const ProblemsPage = lazy(() => import("./pages/ProblemsPage.js"));
const DashboardPage = lazy(() => import("./pages/DashboardPage.js"));
const RoomPage = lazy(() => import("./pages/RoomPage.js"));
const ReplayPage = lazy(() => import("./pages/ReplayPage.js"));
const SummaryPage = lazy(() => import("./pages/SummaryPage.js"));
const OwnerMetricsPage = lazy(() => import("./pages/OwnerMetricsPage.js"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage.js"));
const PrivacyPage = lazy(() => import("./marketing/privacy.js"));
const TermsPage = lazy(() => import("./marketing/terms.js"));
const ContactPage = lazy(() => import("./marketing/contact.js"));

const LazyToaster = lazy(() =>
  import("./components/ui/Toast.js").then((m) => ({ default: m.Toaster }))
);
const LazySettingsDrawer = lazy(() =>
  import("./components/workspace/SettingsDrawer.js").then((m) => ({
    default: m.SettingsDrawer,
  }))
);

export function AppShellSkeleton() {
  return (
    <main
      data-testid="app-loading-skeleton"
      aria-label="Loading workspace"
      className="min-h-screen bg-canvas text-text-primary flex flex-col"
    >
      <span className="sr-only">Loading PairPrep...</span>
      <div className="h-14 border-b border-border-subtle bg-surface px-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Skeleton className="h-7 w-7 rounded-lg" />
          <Skeleton className="h-5 w-28" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-8 rounded-md" />
          <Skeleton className="h-8 w-24 rounded-md" />
        </div>
      </div>
      <div className="flex-1 mx-auto max-w-7xl w-full p-6 grid grid-cols-1 md:grid-cols-3 gap-4 content-start">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    </main>
  );
}

export function RootRoute() {
  const { status } = useAuth();
  if (status === "loading") {
    return <AppShellSkeleton />;
  }
  if (status === "authenticated") {
    return <Navigate to="/problems" replace />;
  }
  return <LandingPage />;
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "loading") {
    return <AppShellSkeleton />;
  }
  if (status !== "authenticated") {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <UserSettingsProvider>
        <CommandPaletteProvider>
          <BrowserRouter>
            <Suspense fallback={null}>
              <LazyToaster />
              <LazySettingsDrawer />
            </Suspense>

            <AppErrorBoundary>
              <Suspense fallback={<AppShellSkeleton />}>
                <Routes>
                  <Route path="/" element={<RootRoute />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/signup" element={<Navigate to="/login" replace />} />
                  <Route path="/interview" element={<InterviewPage />} />
                  <Route
                    path="/problems"
                    element={
                      <ProtectedRoute>
                        <ProblemsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/dashboard"
                    element={
                      <ProtectedRoute>
                        <DashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/admin/metrics"
                    element={
                      <ProtectedRoute>
                        <OwnerMetricsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/r/:slug" element={<RoomPage />} />
                  <Route path="/r/:slug/replay" element={<ReplayPage />} />
                  <Route path="/r/:slug/summary" element={<SummaryPage />} />
                  <Route path="/s/:shareToken" element={<SummaryPage />} />
                  <Route path="/privacy" element={<PrivacyPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/contact" element={<ContactPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </AppErrorBoundary>
          </BrowserRouter>
        </CommandPaletteProvider>
      </UserSettingsProvider>
    </AuthProvider>
  );
}
