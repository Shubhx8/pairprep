import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from "react";
import { DEFAULT_APPEARANCE_SETTINGS } from "@pairprep/shared";
import { useUserSettingsContext } from "./UserSettingsContext.js";
import { THEME_CATALOG } from "./themes.js";
import { FONT_CATALOG } from "./fontLoader.js";

export type PaletteCommandCategory =
  "Theme" | "Typography" | "Editor" | "Panels" | "Code" | "Workspace";

export interface PaletteCommand {
  id: string;
  label: string;
  category: PaletteCommandCategory;
  keywords?: readonly string[];
  shortcut?: string;
  isActive?: boolean;
  disabled?: boolean;
  /**
   * Set true when running this command opens another dialog/panel focus target
   * so CommandPalette skips Radix's onCloseAutoFocus restoration.
   */
  transfersFocus?: boolean;
  run: () => void;
}

export interface CommandPaletteContextValue {
  isOpen: boolean;
  hasOpened: boolean;
  openPalette: () => void;
  closePalette: () => void;
  togglePalette: () => void;
  commands: readonly PaletteCommand[];
  registerCommands: (scopeId: string, cmds: readonly PaletteCommand[]) => () => void;
  markTransferFocusOnClose: () => void;
  consumeTransferFocusOnClose: () => boolean;
  consumeReturnFocusTarget: () => HTMLElement | null;
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

export const CommandPaletteProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const {
    settings,
    resolvedTheme,
    polarity,
    toggleDarkLight,
    updateAppearance,
    updateEditor,
    openSettings,
    resetAll,
  } = useUserSettingsContext();

  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [scopedCommands, setScopedCommands] = useState<
    Record<string, readonly PaletteCommand[]>
  >({});
  const isOpenRef = useRef(false);
  isOpenRef.current = isOpen;
  const transferFocusRef = useRef(false);
  const returnFocusTargetRef = useRef<HTMLElement | null>(null);

  const captureReturnFocus = useCallback(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !active.closest("[data-testid='command-palette']")
    ) {
      returnFocusTargetRef.current = active;
    }
  }, []);

  const openPalette = useCallback(() => {
    if (!isOpenRef.current) {
      captureReturnFocus();
    }
    setHasOpened(true);
    setIsOpen(true);
  }, [captureReturnFocus]);

  const closePalette = useCallback(() => {
    setIsOpen(false);
  }, []);

  const togglePalette = useCallback(() => {
    if (!isOpenRef.current) {
      captureReturnFocus();
    }
    setHasOpened(true);
    setIsOpen((prev) => !prev);
  }, [captureReturnFocus]);

  const markTransferFocusOnClose = useCallback(() => {
    transferFocusRef.current = true;
  }, []);

  const consumeTransferFocusOnClose = useCallback(() => {
    const val = transferFocusRef.current;
    transferFocusRef.current = false;
    return val;
  }, []);

  const consumeReturnFocusTarget = useCallback(() => {
    const target = returnFocusTargetRef.current;
    returnFocusTargetRef.current = null;
    return target;
  }, []);

  const registerCommands = useCallback(
    (scopeId: string, cmds: readonly PaletteCommand[]) => {
      setScopedCommands((prev) => ({ ...prev, [scopeId]: cmds }));
      return () => {
        setScopedCommands((prev) => {
          if (!(scopeId in prev)) return prev;
          const next = { ...prev };
          delete next[scopeId];
          return next;
        });
      };
    },
    []
  );

  // Global shortcut: Ctrl+Shift+P / Cmd+Shift+P everywhere (even inside Monaco / Vim)
  // Plus F1 outside Monaco (keeping F1 inside Monaco bound to Monaco's native UIX-2 widget)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      if (isMod && e.shiftKey && !e.altKey && keyLower === "p") {
        e.preventDefault();
        e.stopPropagation();
        togglePalette();
        return;
      }

      if (isMod && !e.shiftKey && !e.altKey && keyLower === "k") {
        const target = e.target as HTMLElement | null;
        if (!target?.closest?.(".monaco-editor")) {
          e.preventDefault();
          e.stopPropagation();
          togglePalette();
        }
        return;
      }

      if (!isMod && !e.shiftKey && !e.altKey && e.key === "F1") {
        const target = e.target as HTMLElement | null;
        if (!target?.closest?.(".monaco-editor")) {
          e.preventDefault();
          e.stopPropagation();
          openPalette();
        }
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown, { capture: true });
    };
  }, [togglePalette, openPalette]);

  const baseCommands = useMemo<PaletteCommand[]>(() => {
    const { appearance, editor } = settings;

    const themeCommands: PaletteCommand[] = [
      {
        id: "appearance.toggle-polarity",
        label: `Switch to ${polarity === "dark" ? "Light" : "Dark"} Theme`,
        category: "Theme",
        keywords: ["theme", "dark", "light", "mode", "polarity", "toggle"],
        isActive: false,
        run: toggleDarkLight,
      },
      {
        id: "appearance.theme.system",
        label: "Theme: Match System",
        category: "Theme",
        keywords: ["theme", "system", "os", "auto", "match"],
        isActive: appearance.theme === "system",
        run: () => updateAppearance({ theme: "system" }, true),
      },
      ...THEME_CATALOG.map((themeItem) => ({
        id: `appearance.theme.${themeItem.id}`,
        label: `Theme: ${themeItem.label}`,
        category: "Theme" as const,
        keywords: ["theme", "color", themeItem.id, themeItem.polarity],
        isActive: appearance.theme !== "system" && resolvedTheme === themeItem.id,
        run: () => updateAppearance({ theme: themeItem.id }, true),
      })),
    ];

    const fontCommands: PaletteCommand[] = FONT_CATALOG.map((font) => ({
      id: `appearance.font.${font.id}`,
      label: `Font: ${font.label}`,
      category: "Typography" as const,
      keywords: ["font", "fontfamily", "monospace", font.id, font.label],
      isActive: appearance.fontFamily === font.id,
      run: () => updateAppearance({ fontFamily: font.id }, true),
    }));

    const typographyCommands: PaletteCommand[] = [
      {
        id: "appearance.fontSize.increase",
        label: "Increase Editor Text Size",
        category: "Typography",
        keywords: ["text size", "font size", "zoom in", "bigger", "increase"],
        shortcut: "Ctrl++",
        disabled: appearance.fontSize >= 32,
        run: () =>
          updateAppearance({ fontSize: Math.min(32, appearance.fontSize + 1) }, true),
      },
      {
        id: "appearance.fontSize.decrease",
        label: "Decrease Editor Text Size",
        category: "Typography",
        keywords: ["text size", "font size", "zoom out", "smaller", "decrease"],
        shortcut: "Ctrl+-",
        disabled: appearance.fontSize <= 10,
        run: () =>
          updateAppearance({ fontSize: Math.max(10, appearance.fontSize - 1) }, true),
      },
      {
        id: "appearance.fontSize.reset",
        label: "Reset Editor Text Size (14px)",
        category: "Typography",
        keywords: ["text size", "font size", "reset", "default"],
        shortcut: "Ctrl+0",
        run: () =>
          updateAppearance({ fontSize: DEFAULT_APPEARANCE_SETTINGS.fontSize }, true),
      },
      {
        id: "appearance.ligatures.toggle",
        label: `${appearance.fontLigatures ? "Disable" : "Enable"} Font Ligatures`,
        category: "Typography",
        keywords: ["font", "ligatures", "typography"],
        isActive: appearance.fontLigatures,
        run: () => updateAppearance({ fontLigatures: !appearance.fontLigatures }, true),
      },
    ];

    const editorCommands: PaletteCommand[] = [
      {
        id: "editor.minimap.toggle",
        label: `${editor.minimap ? "Hide" : "Show"} Editor Minimap`,
        category: "Editor",
        keywords: ["minimap", "overview", "toggle"],
        isActive: editor.minimap,
        run: () => updateEditor({ minimap: !editor.minimap }, true),
      },
      {
        id: "editor.wordWrap.toggle",
        label: `${editor.wordWrap === "on" ? "Disable" : "Enable"} Word Wrap`,
        category: "Editor",
        keywords: ["wrap", "word wrap", "lines"],
        isActive: editor.wordWrap === "on",
        run: () =>
          updateEditor({ wordWrap: editor.wordWrap === "on" ? "off" : "on" }, true),
      },
      {
        id: "editor.lineNumbers.toggle",
        label: `${editor.lineNumbers === "on" ? "Hide" : "Show"} Line Numbers`,
        category: "Editor",
        keywords: ["line numbers", "gutter"],
        isActive: editor.lineNumbers === "on",
        run: () =>
          updateEditor({ lineNumbers: editor.lineNumbers === "on" ? "off" : "on" }, true),
      },
      {
        id: "editor.bracketPairs.toggle",
        label: `${editor.bracketPairColorization ? "Disable" : "Enable"} Bracket Pair Colors`,
        category: "Editor",
        keywords: ["brackets", "colorization", "pairs"],
        isActive: editor.bracketPairColorization,
        run: () =>
          updateEditor(
            { bracketPairColorization: !editor.bracketPairColorization },
            true
          ),
      },
      {
        id: "editor.liveHighlights.toggle",
        label: `${editor.liveHighlights ? "Hide" : "Show"} Live Edit Highlights`,
        category: "Editor",
        keywords: ["highlights", "live", "collaborators", "attribution"],
        isActive: editor.liveHighlights,
        run: () => updateEditor({ liveHighlights: !editor.liveHighlights }, true),
      },
      {
        id: "editor.keymap.toggleVim",
        label: `${editor.keymap === "vim" ? "Disable" : "Enable"} Vim Keymap Mode`,
        category: "Editor",
        keywords: ["vim", "keymap", "keybindings", "modal", "vscode"],
        isActive: editor.keymap === "vim",
        run: () =>
          updateEditor({ keymap: editor.keymap === "vim" ? "vscode" : "vim" }, true),
      },
    ];

    const workspaceCommands: PaletteCommand[] = [
      {
        id: "workspace.settings.open",
        label: "Open Workspace Settings",
        category: "Workspace",
        keywords: ["settings", "preferences", "drawer", "theme", "font"],
        shortcut: "Ctrl+,",
        transfersFocus: true,
        run: openSettings,
      },
      {
        id: "workspace.settings.resetAll",
        label: "Reset All Settings to Defaults",
        category: "Workspace",
        keywords: ["reset", "defaults", "theme", "layout"],
        run: resetAll,
      },
    ];

    return [
      ...workspaceCommands,
      ...editorCommands,
      ...typographyCommands,
      ...themeCommands,
      ...fontCommands,
    ];
  }, [
    settings,
    polarity,
    resolvedTheme,
    toggleDarkLight,
    updateAppearance,
    updateEditor,
    openSettings,
    resetAll,
  ]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const dynamicList = Object.values(scopedCommands).flat();
    return [...dynamicList, ...baseCommands];
  }, [scopedCommands, baseCommands]);

  return (
    <CommandPaletteContext.Provider
      value={{
        isOpen,
        hasOpened,
        openPalette,
        closePalette,
        togglePalette,
        commands,
        registerCommands,
        markTransferFocusOnClose,
        consumeTransferFocusOnClose,
        consumeReturnFocusTarget,
      }}
    >
      {children}
      <PaletteDialogHost hasOpened={hasOpened} />
    </CommandPaletteContext.Provider>
  );
};

const LazyCommandPalette = lazy(() =>
  import("../components/workspace/CommandPalette.js").then((m) => ({
    default: m.CommandPalette,
  }))
);

const PaletteDialogHost: FC<{ hasOpened: boolean }> = ({ hasOpened }) => {
  if (!hasOpened) return null;
  return (
    <Suspense fallback={null}>
      <LazyCommandPalette />
    </Suspense>
  );
};

/**
 * Helper hook to read CommandPaletteContext cleanly or fall back to safe no-ops in isolated tests.
 */
export function useCommandPalette(): CommandPaletteContextValue {
  const ctx = useContext(CommandPaletteContext);
  if (ctx) return ctx;

  return {
    isOpen: false,
    hasOpened: false,
    openPalette: () => {},
    closePalette: () => {},
    togglePalette: () => {},
    commands: [],
    registerCommands: () => () => {},
    markTransferFocusOnClose: () => {},
    consumeTransferFocusOnClose: () => false,
    consumeReturnFocusTarget: () => null,
  };
}
