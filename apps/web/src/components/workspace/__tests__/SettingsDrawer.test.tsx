import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import * as authContextModule from "../../../lib/authContext.js";
import { settingsApi } from "../../../lib/settingsClient.js";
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
      <UserSettingsProvider>
        <DrawerHarness />
      </UserSettingsProvider>
    </MemoryRouter>
  );
}

describe("SettingsDrawer & ThemeQuickToggle", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-theme-polarity");
    document.documentElement.style.fontSize = "";
    vi.spyOn(authContextModule, "useAuth").mockReturnValue({
      user: null,
      status: "anonymous",
      isLoading: false,
      isAuthenticated: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshMe: vi.fn(async () => null),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

    // Toggle bracket pair colors and Vim keymap
    const bracketToggle = screen.getByTestId(
      "drawer-toggle-bracketPairColorization"
    ) as HTMLInputElement;
    expect(bracketToggle.checked).toBe(true);
    fireEvent.click(bracketToggle);
    expect(bracketToggle.checked).toBe(false);

    const vscodeBtn = screen.getByTestId("drawer-keymap-vscode");
    const vimBtn = screen.getByTestId("drawer-keymap-vim");
    expect(vscodeBtn).toHaveAttribute("aria-pressed", "true");
    expect(vimBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(vimBtn);
    expect(vimBtn).toHaveAttribute("aria-pressed", "true");

    // Reset to defaults restores everything
    fireEvent.click(screen.getByTestId("settings-reset-defaults"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.style.fontSize).toBe("");
    expect(screen.getByTestId("settings-font-size-reset")).toHaveTextContent("14px");
    expect(screen.getByTestId("settings-ui-scale-value")).toHaveTextContent("100%");
    expect(bracketToggle.checked).toBe(true);
    expect(ligaturesToggle.checked).toBe(true);
    expect(vscodeBtn).toHaveAttribute("aria-pressed", "true");

    // Close drawer
    fireEvent.click(screen.getByTestId("settings-drawer-close"));
    expect(screen.queryByTestId("settings-drawer")).toBeNull();
  });

  it("does not overwrite pre-boot theme/cache while auth is loading, and hydrates even if GET /me/settings rejects", async () => {
    const preBoot = JSON.stringify({
      theme: "solarized-light",
      uiScale: 110,
      fontFamily: "fira-code",
    });
    window.localStorage.setItem("pairprep:appearance-boot", preBoot);
    document.documentElement.setAttribute("data-theme", "solarized-light");
    document.documentElement.setAttribute("data-theme-polarity", "light");
    document.documentElement.style.fontSize = "17.6px";

    vi.spyOn(authContextModule, "useAuth").mockReturnValue({
      user: null,
      status: "loading",
      isLoading: true,
      isAuthenticated: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshMe: vi.fn(async () => null),
    });

    const { rerender } = renderSettingsDrawer();
    expect(document.documentElement.getAttribute("data-theme")).toBe("solarized-light");
    expect(document.documentElement.style.fontSize).toBe("17.6px");
    expect(window.localStorage.getItem("pairprep:appearance-boot")).toBe(preBoot);

    const getSpy = vi
      .spyOn(settingsApi, "getSettings")
      .mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(authContextModule, "useAuth").mockReturnValue({
      user: {
        id: "user_offline_1",
        email: "offline@example.com",
        displayName: "Offline User",
        role: "user",
        avatarUrl: undefined,
        provider: "github",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      status: "authenticated",
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      refreshMe: vi.fn(async () => null),
    });

    rerender(
      <MemoryRouter>
        <UserSettingsProvider>
          <DrawerHarness />
        </UserSettingsProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledTimes(1);
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    });
  });
});
