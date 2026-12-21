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
  toggleDarkLightTheme,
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

export interface UserSettingsContextValue {
  settings: UserSettings;
  updateLayout: (patch: Partial<UserLayoutSettings>, immediate?: boolean) => void;
  updateEditor: (patch: Partial<UserEditorSettings>, immediate?: boolean) => void;
  updateAppearance: (patch: Partial<UserAppearanceSettings>, immediate?: boolean) => void;
  resetLayout: () => void;
  resetAll: () => void;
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
  const userSettings = useUserSettings({
    userId: user?.id ?? null,
    isAuthenticated,
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const openSettings = useCallback(() => setIsSettingsOpen(true), []);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);

  // Apply theme, UI scale, font CSS variable, and boot cache whenever appearance changes
  const { theme, fontFamily, uiScale } = userSettings.settings.appearance;
  const polarity = getThemePolarity(theme);

  const toggleDarkLight = useCallback(() => {
    const nextTheme = toggleDarkLightTheme(userSettings.settings.appearance.theme);
    userSettings.updateAppearance({ theme: nextTheme }, true);
  }, [userSettings]);

  useEffect(() => {
    applyThemeToDom(theme, true);
    syncBootAppearanceCache(userSettings.settings.appearance);
  }, [theme, userSettings.settings.appearance]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.style.fontSize = `${(uiScale / 100) * 16}px`;
    root.style.setProperty("--font-mono", getFontStack(fontFamily));
  }, [uiScale, fontFamily]);

  useEffect(() => {
    void loadEditorFont(fontFamily);
  }, [fontFamily]);

  // Listen to OS prefers-color-scheme changes when theme === "system"
  useEffect(() => {
    if (theme !== "system" || typeof window === "undefined") return;
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeToDom("system", true);
    mql.addEventListener?.("change", onChange);
    return () => {
      mql.removeEventListener?.("change", onChange);
    };
  }, [theme]);

  return (
    <UserSettingsContext.Provider
      value={{
        ...userSettings,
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

  if (ctx) return ctx;

  const fallbackPolarity = getThemePolarity(fallbackSettings.appearance.theme);

  return {
    settings: fallbackSettings,
    updateLayout: (patch) => setFallbackSettings((prev) => applyLayoutPatch(prev, patch)),
    updateEditor: (patch) => setFallbackSettings((prev) => applyEditorPatch(prev, patch)),
    updateAppearance: (patch) => {
      setFallbackSettings((prev) => {
        const next = applyAppearancePatch(prev, patch);
        applyThemeToDom(next.appearance.theme, true);
        return next;
      });
    },
    resetLayout: () => setFallbackSettings((prev) => createResetLayoutSettings(prev)),
    resetAll: () => setFallbackSettings(() => createResetAllSettings()),
    polarity: fallbackPolarity,
    toggleDarkLight: () => {
      setFallbackSettings((prev) => {
        const next = applyAppearancePatch(prev, {
          theme: toggleDarkLightTheme(prev.appearance.theme),
        });
        applyThemeToDom(next.appearance.theme, true);
        return next;
      });
    },
    isSettingsOpen: fallbackOpen,
    openSettings: () => setFallbackOpen(true),
    closeSettings: () => setFallbackOpen(false),
    setSettingsOpen: setFallbackOpen,
  };
}
