import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/authContext.js";
import { UserSettingsProvider } from "./lib/UserSettingsContext.js";
import { CommandPaletteProvider } from "./lib/CommandPaletteContext.js";

const LandingPage = lazy(() => import("./marketing/landing.js"));
const LoginPage = lazy(() => import("./marketing/login.js"));
const InterviewPage = lazy(() => import("./marketing/interview.js"));
const DashboardPage = lazy(() => import("./pages/DashboardPage.js"));
const RoomPage = lazy(() => import("./pages/RoomPage.js"));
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

export function RootRoute() {
  const { status } = useAuth();
  if (status === "loading") {
    return (
      <div className="bg-canvas text-text-secondary flex min-h-screen items-center justify-center font-mono text-sm">
        Loading PairPrep...
      </div>
    );
  }
  if (status === "authenticated") {
    return <Navigate to="/dashboard" replace />;
  }
  return <LandingPage />;
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "loading") {
    return (
      <div className="bg-canvas text-text-secondary flex min-h-screen items-center justify-center font-mono text-sm">
        Loading PairPrep...
      </div>
    );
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

            <Suspense
              fallback={
                <div className="bg-canvas text-text-secondary flex min-h-screen items-center justify-center font-mono text-sm">
                  Loading PairPrep...
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<RootRoute />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<Navigate to="/login" replace />} />
                <Route path="/interview" element={<InterviewPage />} />
                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute>
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/r/:slug" element={<RoomPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </CommandPaletteProvider>
      </UserSettingsProvider>
    </AuthProvider>
  );
}
