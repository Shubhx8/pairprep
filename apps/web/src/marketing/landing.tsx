import { useEffect, useRef } from "react";
import { useUserSettingsContext } from "../lib/UserSettingsContext.js";

/**
 * Same-origin isolated landing page wrapper (Option A — 1:1 Lovable port).
 *
 * Renders the self-hosted static bundle at `/landing-page/index.html` full-viewport
 * inside a same-origin iframe so zero landing CSS/JS (GSAP, Lenis, SplitText) leaks
 * into the app bundle or workspace routes (`/login`, `/dashboard`, `/problems`, `/r/*`).
 *
 * Framing is permitted ONLY on `/landing-page/*` via `X-Frame-Options: SAMEORIGIN`
 * and `frame-ancestors 'self'`; all app and API routes keep `DENY` / `'none'`.
 */
export default function LandingPage() {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const settingsCtx = useUserSettingsContext();
  const polarityRef = useRef(settingsCtx.polarity);
  polarityRef.current = settingsCtx.polarity;

  const updateAppearanceRef = useRef(settingsCtx.updateAppearance);
  updateAppearanceRef.current = settingsCtx.updateAppearance;

  useEffect(() => {
    const origin = window.location.origin;

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;

      const data = event.data as { type?: unknown; theme?: unknown } | null;
      if (!data || data.type !== "pairprep:landing-theme") return;
      if (data.theme !== "light" && data.theme !== "dark") return;

      const nextTheme = data.theme;
      try {
        localStorage.setItem("pairprep_theme", nextTheme);
      } catch {
        // Ignore storage errors
      }

      if (polarityRef.current !== nextTheme) {
        updateAppearanceRef.current({ theme: nextTheme === "light" ? "light" : "dark" });
      }
      document.documentElement.setAttribute("data-theme", nextTheme);
      document.documentElement.setAttribute("data-theme-polarity", nextTheme);
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  return (
    <main className="h-dvh w-full overflow-hidden bg-canvas">
      <iframe
        ref={iframeRef}
        src="/landing-page/index.html"
        title="PairPrep"
        className="block h-full w-full border-0"
      />
    </main>
  );
}
