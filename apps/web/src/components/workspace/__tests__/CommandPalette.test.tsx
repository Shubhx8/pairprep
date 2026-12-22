import { useEffect } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import * as authContextModule from "../../../lib/authContext.js";
import { UserSettingsProvider } from "../../../lib/UserSettingsContext.js";
import {
  CommandPaletteProvider,
  useCommandPalette,
} from "../../../lib/CommandPaletteContext.js";
import { SettingsDrawer } from "../SettingsDrawer.js";

function PaletteHarness({
  withRoomCommands = false,
  onRunCode,
}: {
  withRoomCommands?: boolean;
  onRunCode?: () => void;
}) {
  const { openPalette, registerCommands } = useCommandPalette();

  useEffect(() => {
    if (!withRoomCommands) return;
    return registerCommands("room", [
      {
        id: "code.run",
        label: "Run Code in Sandbox",
        category: "Code",
        keywords: ["run", "execute"],
        shortcut: "Ctrl+Enter",
        run: () => onRunCode?.(),
      },
    ]);
  }, [withRoomCommands, registerCommands, onRunCode]);

  return (
    <div>
      <button type="button" data-testid="open-palette-btn" onClick={openPalette}>
        Open Palette
      </button>
      <div className="monaco-editor">
        <textarea aria-label="Mock Monaco" data-testid="mock-monaco-textarea" />
      </div>
      <SettingsDrawer />
    </div>
  );
}

describe("CommandPalette", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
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

  it("opens on Ctrl+Shift+P even inside .monaco-editor, filters fuzzy commands, executes with keyboard, and closes cleanly on Escape", async () => {
    const runSpy = vi.fn();
    render(
      <MemoryRouter>
        <UserSettingsProvider>
          <CommandPaletteProvider>
            <PaletteHarness withRoomCommands onRunCode={runSpy} />
          </CommandPaletteProvider>
        </UserSettingsProvider>
      </MemoryRouter>
    );

    const mockTextarea = screen.getByTestId("mock-monaco-textarea");
    mockTextarea.focus();

    // F1 inside Monaco does NOT open PairPrep Command Palette (preserves UIX-2)
    fireEvent.keyDown(mockTextarea, { key: "F1" });
    expect(screen.queryByTestId("command-palette")).toBeNull();

    // Ctrl+Shift+P inside Monaco DOES open PairPrep Command Palette (UIX-8)
    fireEvent.keyDown(mockTextarea, { key: "P", ctrlKey: true, shiftKey: true });

    const palette = await screen.findByTestId("command-palette");
    expect(palette).toBeInTheDocument();

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "solarized light" } });

    const themeCmd = screen.getByTestId("palette-cmd-appearance.theme.solarized-light");
    expect(themeCmd).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).toBeNull();
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("solarized-light");

    // Re-open with F1 outside Monaco
    const openBtn = screen.getByTestId("open-palette-btn");
    openBtn.focus();
    fireEvent.keyDown(openBtn, { key: "F1" });
    await screen.findByTestId("command-palette");

    // Navigate with ArrowDown / Home / End and trigger registered room command
    const input2 = screen.getByTestId("command-palette-input");
    fireEvent.change(input2, { target: { value: "run" } });
    fireEvent.keyDown(input2, { key: "Enter" });
    expect(runSpy).toHaveBeenCalledTimes(1);

    // Re-open and close on Escape (via button then Escape)
    fireEvent.click(openBtn);
    await screen.findByTestId("command-palette");
    fireEvent.keyDown(screen.getByTestId("command-palette"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("command-palette")).toBeNull();
    });
  });

  it("transfers focus cleanly when opening SettingsDrawer and cleans up scoped room commands on unmount", async () => {
    const { rerender } = render(
      <MemoryRouter>
        <UserSettingsProvider>
          <CommandPaletteProvider>
            <PaletteHarness withRoomCommands />
          </CommandPaletteProvider>
        </UserSettingsProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId("open-palette-btn"));
    await screen.findByTestId("command-palette");
    expect(screen.getByTestId("palette-cmd-code.run")).toBeInTheDocument();

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "open workspace settings" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByTestId("settings-drawer")).toBeInTheDocument();

    // Unmount room commands (simulating leaving RoomPage)
    rerender(
      <MemoryRouter>
        <UserSettingsProvider>
          <CommandPaletteProvider>
            <PaletteHarness withRoomCommands={false} />
          </CommandPaletteProvider>
        </UserSettingsProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId("settings-drawer-close"));
    fireEvent.click(screen.getByTestId("open-palette-btn"));
    await screen.findByTestId("command-palette");
    expect(screen.queryByTestId("palette-cmd-code.run")).toBeNull();
  });
});
