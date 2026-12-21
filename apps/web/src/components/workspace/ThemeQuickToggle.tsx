import type { FC } from "react";
import { Moon, Sun } from "lucide-react";
import { useUserSettingsContext } from "../../lib/UserSettingsContext.js";

export interface ThemeQuickToggleProps {
  className?: string;
}

/**
 * Full-app 1-click Dark / Light quick toggle synced with UserSettingsProvider
 * (persists to MongoDB for signed-in users and localStorage for guests).
 */
export const ThemeQuickToggle: FC<ThemeQuickToggleProps> = ({ className = "" }) => {
  const { polarity, toggleDarkLight } = useUserSettingsContext();
  const isDark = polarity === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <button
      type="button"
      data-testid="theme-quick-toggle"
      aria-label={label}
      title={label}
      onClick={toggleDarkLight}
      className={`inline-flex items-center justify-center rounded-lg border border-border-subtle bg-surface/80 text-text-secondary hover:text-text-primary hover:bg-surface-hover h-8 w-8 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    >
      {isDark ? (
        <Sun className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
};
