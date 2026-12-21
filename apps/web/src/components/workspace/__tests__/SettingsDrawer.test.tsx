import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../lib/authContext.js";
import {
  UserSettingsProvider,
  useUserSettingsContext,
} from "../../../lib/UserSettingsContext.js";
import { DARK_THEMES, LIGHT_THEMES } from "../../../lib/themes.js";
import { SettingsDrawer } from "../SettingsDrawer.js";
import { ThemeQuickToggle } from "../ThemeQuickToggle.js";

function DrawerHarness() {
  const { openSettings } = useUserSettingsContext();
  return (
    <div>
      <ThemeQuickToggle />
      <button type="button" data-testid="settings-drawer-button" onClick={openSettings}>
        Open Settings
      </button>
      <SettingsDrawer />
    </div>
  );
}

function renderSettingsDrawer() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <UserSettingsProvider>
          <DrawerHarness />
        </UserSettingsProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("SettingsDrawer & ThemeQuickToggle", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-theme-polarity");
    document.documentElement.style.fontSize = "";
  });

  it("toggles polarity cleanly via 1-click quick toggle and opens drawer with all 14 grouped themes, fonts, sizes, and reset", () => {
    renderSettingsDrawer();

    // 1-click quick toggle flips dark <-> light
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme-polarity")).toBe("dark");
    fireEvent.click(screen.getByTestId("theme-quick-toggle"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme-polarity")).toBe("light");

    expect(screen.queryByTestId("settings-drawer")).toBeNull();
    fireEvent.click(screen.getByTestId("settings-drawer-button"));

    expect(screen.getByTestId("settings-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("settings-live-preview")).toBeInTheDocument();

    // Verify all 14 grouped theme cards exist (9 dark + 5 light) + quick polarity switcher
    for (const t of [...DARK_THEMES, ...LIGHT_THEMES]) {
      expect(screen.getByTestId(`theme-option-${t.id}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("polarity-switch-dark")).toBeInTheDocument();
    expect(screen.getByTestId("polarity-switch-light")).toBeInTheDocument();
    expect(screen.getByTestId("theme-option-system")).toBeInTheDocument();

    // Switch theme to Catppuccin Mocha via grouped grid
    fireEvent.click(screen.getByTestId("theme-option-catppuccin-mocha"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("catppuccin-mocha");
    expect(document.documentElement.getAttribute("data-theme-polarity")).toBe("dark");

    // Open custom font picker and select Fira Code
    fireEvent.click(screen.getByTestId("font-picker-trigger"));
    expect(screen.getByTestId("font-picker-listbox")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("font-option-fira-code"));
    expect(screen.getByTestId("settings-live-preview").style.fontFamily).toContain(
      "Fira Code"
    );

    // Toggle ligatures off
    const ligaturesToggle = screen.getByTestId(
      "settings-ligatures-toggle"
    ) as HTMLInputElement;
    expect(ligaturesToggle.checked).toBe(true);
    fireEvent.click(ligaturesToggle);
    expect(ligaturesToggle.checked).toBe(false);

    // Adjust font size, line spacing (distinct), and UI scale
    fireEvent.click(screen.getByTestId("settings-font-size-increase"));
    expect(screen.getByTestId("settings-font-size-reset")).toHaveTextContent("15px");

    fireEvent.click(screen.getByTestId("line-spacing-compact"));
    expect(screen.getByTestId("line-spacing-compact")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    fireEvent.change(screen.getByTestId("settings-ui-scale-slider"), {
      target: { value: "120" },
    });
    expect(screen.getByTestId("settings-ui-scale-value")).toHaveTextContent("120%");
    expect(document.documentElement.style.fontSize).toBe("19.2px");

    // Toggle bracket pair colors
    const bracketToggle = screen.getByTestId(
      "drawer-toggle-bracketPairColorization"
    ) as HTMLInputElement;
    expect(bracketToggle.checked).toBe(true);
    fireEvent.click(bracketToggle);
    expect(bracketToggle.checked).toBe(false);

    // Reset to defaults restores everything
    fireEvent.click(screen.getByTestId("settings-reset-defaults"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(screen.getByTestId("settings-font-size-reset")).toHaveTextContent("14px");
    expect(screen.getByTestId("settings-ui-scale-value")).toHaveTextContent("100%");
    expect(bracketToggle.checked).toBe(true);
    expect(ligaturesToggle.checked).toBe(true);

    // Close drawer
    fireEvent.click(screen.getByTestId("settings-drawer-close"));
    expect(screen.queryByTestId("settings-drawer")).toBeNull();
  });
});
