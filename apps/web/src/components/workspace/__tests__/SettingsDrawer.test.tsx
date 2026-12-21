import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../lib/authContext.js";
import {
  UserSettingsProvider,
  useUserSettingsContext,
} from "../../../lib/UserSettingsContext.js";
import { SettingsDrawer } from "../SettingsDrawer.js";

function DrawerHarness() {
  const { openSettings } = useUserSettingsContext();
  return (
    <div>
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

describe("SettingsDrawer", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.fontSize = "";
  });

  it("opens from trigger, renders all sections, switches theme/font/size/editor options, and resets to defaults", () => {
    renderSettingsDrawer();

    expect(screen.queryByTestId("settings-drawer")).toBeNull();
    fireEvent.click(screen.getByTestId("settings-drawer-button"));

    expect(screen.getByTestId("settings-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("settings-live-preview")).toBeInTheDocument();

    // Switch theme to Dracula
    fireEvent.click(screen.getByTestId("theme-option-dracula"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dracula");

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

    // Adjust font size and UI scale
    fireEvent.click(screen.getByTestId("settings-font-size-increase"));
    expect(screen.getByTestId("settings-font-size-reset")).toHaveTextContent("15px");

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
    expect(screen.getByTestId("settings-font-size-reset")).toHaveTextContent("14px");
    expect(screen.getByTestId("settings-ui-scale-value")).toHaveTextContent("100%");
    expect(bracketToggle.checked).toBe(true);
    expect(ligaturesToggle.checked).toBe(true);

    // Close drawer
    fireEvent.click(screen.getByTestId("settings-drawer-close"));
    expect(screen.queryByTestId("settings-drawer")).toBeNull();
  });
});
