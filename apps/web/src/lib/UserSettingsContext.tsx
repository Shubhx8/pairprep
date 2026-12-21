import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type FC,
  type ReactNode,
} from "react";
import {
  DEFAULT_USER_SETTINGS,
  type UserAppearanceSettings,
  type UserEditorSettings,
  type UserLayoutSettings,
  type UserSettings,
} from "@pairprep/shared";
import { useAuth } from "./authContext.js";
import { useUserSettings } from "../hooks/useUserSettings.js";
import {
  applyThemeToDom,
  getThemePolarity,
  resolveThemeId,
  toggleDarkLightTheme,
  type ResolvedThemeId,
  type ThemePolarity,
} from "./themes.js";
import { getFontStack, loadEditorFont } from "./fontLoader.js";
import {
  applyAppearancePatch,
  applyEditorPatch,
  applyLayoutPatch,
  createResetAllSettings,
  createResetLayoutSettings,
  syncBootAppearanceCache,
} from "./settingsClient.js";

function readSystemScheme(): ThemePolarity {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

export interface UserSettingsContextValue {
  settings: UserSettings;
  isAppearanceHydrated: boolean;
  updateLayout: (patch: Partial<UserLayoutSettings>, immediate?: boolean) => void;
  updateEditor: (patch: Partial<UserEditorSettings>, immediate?: boolean) => void;
  updateAppearance: (patch: Partial<UserAppearanceSettings>, immediate?: boolean) => void;
  resetLayout: () => void;
  resetAll: () => void;
  systemScheme: ThemePolarity;
  resolvedTheme: ResolvedThemeId;
  polarity: ThemePolarity;
  toggleDarkLight: () => void;
  isSettingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  setSettingsOpen: (open: boolean) => void;
}

const UserSettingsContext = createContext<UserSettingsContextValue | null>(null);

export const UserSettingsProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const { user, status } = useAuth();
  const isAuthenticated = status === "authenticated";
  const isAuthLoading = status === "loading";
  const userSettings = useUserSettings({
    userId: user?.id ?? null,
    isAuthenticated,
    isAuthLoading,
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [systemScheme, setSystemScheme] = useState<ThemePolarity>(readSystemScheme);

  const openSettings = useCallback(() => setIsSettingsOpen(true), []);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);

  // Track reactive OS prefers-color-scheme changes
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = (matches: boolean) => setSystemScheme(matches ? "dark" : "light");
    sync(mql.matches);
    const onChange = (e: MediaQueryListEvent) =>
      sync(typeof e?.matches === "boolean" ? e.matches : mql.matches);
    mql.addEventListener?.("change", onChange);
    return () => {
      mql.removeEventListener?.("change", onChange);
    };
  }, []);

  // Apply theme, UI scale, font CSS variable, and boot cache whenever appearance or systemScheme changes
  const { theme, fontFamily, uiScale } = userSettings.settings.appearance;
  const resolvedTheme = resolveThemeId(theme, systemScheme);
  const polarity = getThemePolarity(theme, systemScheme);

  const toggleDarkLight = useCallback(() => {
    const nextTheme = toggleDarkLightTheme(
      userSettings.settings.appearance.theme,
      systemScheme
    );
    userSettings.updateAppearance({ theme: nextTheme }, true);
  }, [userSettings, systemScheme]);

  useEffect(() => {
    if (!userSettings.isAppearanceHydrated) return;
    applyThemeToDom(theme, true, systemScheme);
    syncBootAppearanceCache(userSettings.settings.appearance);
  }, [
    theme,
    systemScheme,
    userSettings.settings.appearance,
    userSettings.isAppearanceHydrated,
  ]);

  useEffect(() => {
    if (!userSettings.isAppearanceHydrated) return;
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.style.fontSize = uiScale === 100 ? "" : `${(uiScale / 100) * 16}px`;
    root.style.setProperty("--font-mono", getFontStack(fontFamily));
  }, [uiScale, fontFamily, userSettings.isAppearanceHydrated]);

  useEffect(() => {
    if (!userSettings.isAppearanceHydrated) return;
    void loadEditorFont(fontFamily);
  }, [fontFamily, userSettings.isAppearanceHydrated]);

  return (
    <UserSettingsContext.Provider
      value={{
        ...userSettings,
        systemScheme,
        resolvedTheme,
        polarity,
        toggleDarkLight,
        isSettingsOpen,
        openSettings,
        closeSettings,
        setSettingsOpen: setIsSettingsOpen,
      }}
    >
      {children}
    </UserSettingsContext.Provider>
  );
};

/**
 * Safe hook that returns the app-wide UserSettingsContext, or a local fallback
 * when components are rendered standalone in unit tests without UserSettingsProvider.
 */
export function useUserSettingsContext(): UserSettingsContextValue {
  const ctx = useContext(UserSettingsContext);
  const [fallbackSettings, setFallbackSettings] =
    useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  const fallbackTheme = fallbackSettings.appearance.theme;
  useEffect(() => {
    if (ctx) return;
    applyThemeToDom(fallbackTheme, true);
  }, [ctx, fallbackTheme]);

  if (ctx) return ctx;

  const fallbackResolvedTheme = resolveThemeId(fallbackTheme);
  const fallbackPolarity = getThemePolarity(fallbackResolvedTheme);

  return {
    settings: fallbackSettings,
    isAppearanceHydrated: true,
    updateLayout: (patch) => setFallbackSettings((prev) => applyLayoutPatch(prev, patch)),
    updateEditor: (patch) => setFallbackSettings((prev) => applyEditorPatch(prev, patch)),
    updateAppearance: (patch) =>
      setFallbackSettings((prev) => applyAppearancePatch(prev, patch)),
    resetLayout: () => setFallbackSettings((prev) => createResetLayoutSettings(prev)),
    resetAll: () => setFallbackSettings(() => createResetAllSettings()),
    systemScheme: "dark",
    resolvedTheme: fallbackResolvedTheme,
    polarity: fallbackPolarity,
    toggleDarkLight: () =>
      setFallbackSettings((prev) =>
        applyAppearancePatch(prev, {
          theme: toggleDarkLightTheme(prev.appearance.theme),
        })
      ),
    isSettingsOpen: fallbackOpen,
    openSettings: () => setFallbackOpen(true),
    closeSettings: () => setFallbackOpen(false),
    setSettingsOpen: setFallbackOpen,
  };
}
