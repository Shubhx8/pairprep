import { useState, type FC } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  DEFAULT_APPEARANCE_SETTINGS,
  type FontFamily,
  type LineSpacing,
  type TabSize,
  type ThemeId,
} from "@pairprep/shared";
import {
  Check,
  ChevronDown,
  Monitor,
  Moon,
  RotateCcw,
  Settings2,
  Sun,
  X,
} from "lucide-react";
import { useUserSettingsContext } from "../../lib/UserSettingsContext.js";
import { DARK_THEMES, LIGHT_THEMES, type ThemeMeta } from "../../lib/themes.js";
import {
  FONT_CATALOG,
  computeEditorLineHeight,
  getFontStack,
} from "../../lib/fontLoader.js";

const TAB_SIZES: readonly TabSize[] = [2, 4, 8];
const LINE_SPACINGS: readonly { id: LineSpacing; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "normal", label: "Normal" },
  { id: "relaxed", label: "Relaxed" },
];

export const SettingsDrawer: FC = () => {
  const {
    settings,
    polarity,
    updateAppearance,
    updateEditor,
    resetAll,
    isSettingsOpen,
    setSettingsOpen,
  } = useUserSettingsContext();

  const [fontMenuOpen, setFontMenuOpen] = useState(false);

  const { appearance, editor } = settings;
  const activeFontMeta =
    FONT_CATALOG.find((item) => item.id === appearance.fontFamily) ?? FONT_CATALOG[0]!;

  const previewLineHeight = computeEditorLineHeight(
    appearance.fontSize,
    appearance.lineSpacing
  );

  const renderThemeCard = (themeItem: ThemeMeta) => {
    const selected = appearance.theme === themeItem.id;
    return (
      <button
        key={themeItem.id}
        type="button"
        role="radio"
        aria-checked={selected}
        data-testid={`theme-option-${themeItem.id}`}
        onClick={() => updateAppearance({ theme: themeItem.id as ThemeId }, true)}
        className={`group flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          selected
            ? "border-primary bg-primary/10"
            : "border-border-subtle bg-canvas hover:bg-surface-hover"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5 w-full">
          <div className="flex items-center gap-1">
            <span
              className="h-3 w-3 rounded-full border border-border-subtle"
              style={{ backgroundColor: themeItem.swatches.canvas }}
              aria-hidden="true"
            />
            <span
              className="h-3 w-3 rounded-full border border-border-subtle"
              style={{ backgroundColor: themeItem.swatches.surface }}
              aria-hidden="true"
            />
            <span
              className="h-3 w-3 rounded-full"
              style={{ backgroundColor: themeItem.swatches.primary }}
              aria-hidden="true"
            />
            <span
              className="h-3 w-3 rounded-full"
              style={{ backgroundColor: themeItem.swatches.syntaxAccent }}
              aria-hidden="true"
            />
          </div>
          {selected && (
            <Check className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
          )}
        </div>
        <span className="text-[11px] font-medium text-text-primary truncate w-full">
          {themeItem.label}
        </span>
      </button>
    );
  };

  return (
    <Dialog.Root open={isSettingsOpen} onOpenChange={setSettingsOpen} modal={true}>
      <Dialog.Portal>
        {/* Non-obscuring transparent click-away backdrop so users preview live changes on the editor */}
        <Dialog.Overlay
          data-testid="settings-drawer-overlay"
          className="fixed inset-0 z-40 bg-transparent"
        />

        <Dialog.Content
          data-testid="settings-drawer"
          aria-describedby="settings-drawer-description"
          className="fixed top-0 right-0 z-50 h-full w-full sm:max-w-[410px] bg-surface border-l border-border-subtle shadow-2xl flex flex-col focus:outline-none overscroll-contain"
        >
          {/* Drawer Header */}
          <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Settings2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
              <Dialog.Title className="text-sm font-semibold text-text-primary truncate">
                Workspace Settings
              </Dialog.Title>
            </div>
            <Dialog.Description id="settings-drawer-description" className="sr-only">
              Personalize theme, font, text size, and editor options. Changes preview live
              and are saved automatically for your account.
            </Dialog.Description>
            <Dialog.Close asChild>
              <button
                type="button"
                data-testid="settings-drawer-close"
                aria-label="Close settings"
                className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {/* Sticky Live Preview Snippet */}
          <div className="px-4 py-3 border-b border-border-subtle bg-canvas shrink-0">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-text-subtle">
                Live Preview
              </span>
              <span className="text-[11px] font-mono text-text-subtle tabular-nums">
                {activeFontMeta.label} · {appearance.fontSize}px
              </span>
            </div>
            <pre
              data-testid="settings-live-preview"
              style={{
                fontFamily: getFontStack(appearance.fontFamily),
                fontSize: `${Math.min(appearance.fontSize, 20)}px`,
                lineHeight: `${Math.round(Math.min(appearance.fontSize, 20) * (previewLineHeight / appearance.fontSize))}px`,
                fontVariantLigatures: appearance.fontLigatures ? "normal" : "none",
              }}
              className="rounded-md border border-border-subtle bg-surface px-3 py-2 text-text-primary overflow-x-auto whitespace-pre"
            >
              <code>
                <span className="text-primary">def</span> <span>two_sum</span>(nums,
                target):{"\n"}
                {"  "}seen = {"{}"}
                {"  "}
                <span className="text-text-subtle"># != =&gt; &lt;= === -&gt;</span>
                {"\n"}
                {"  "}
                <span className="text-primary">return</span> seen
              </code>
            </pre>
          </div>

          {/* Scrollable Sections */}
          <div className="flex-1 overflow-y-auto custom-scroll px-4 py-4 space-y-6 overscroll-contain">
            {/* 1. THEME SECTION */}
            <section aria-labelledby="settings-theme-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="settings-theme-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-text-secondary"
                >
                  Theme
                </h3>

                {/* Top Quick Polarity Switcher: Light | Dark | System */}
                <div
                  className="inline-flex rounded-lg border border-border-subtle bg-canvas p-0.5"
                  role="group"
                  aria-label="Quick polarity"
                >
                  <button
                    type="button"
                    data-testid="polarity-switch-light"
                    aria-pressed={appearance.theme !== "system" && polarity === "light"}
                    onClick={() => updateAppearance({ theme: "light" }, true)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      appearance.theme !== "system" && polarity === "light"
                        ? "bg-primary text-primary-fg"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <Sun className="h-3 w-3" aria-hidden="true" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    data-testid="polarity-switch-dark"
                    aria-pressed={appearance.theme !== "system" && polarity === "dark"}
                    onClick={() => updateAppearance({ theme: "dark" }, true)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      appearance.theme !== "system" && polarity === "dark"
                        ? "bg-primary text-primary-fg"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <Moon className="h-3 w-3" aria-hidden="true" />
                    <span>Dark</span>
                  </button>
                  <button
                    type="button"
                    data-testid="theme-option-system"
                    aria-pressed={appearance.theme === "system"}
                    onClick={() => updateAppearance({ theme: "system" }, true)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      appearance.theme === "system"
                        ? "bg-primary text-primary-fg"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <Monitor className="h-3 w-3" aria-hidden="true" />
                    <span>System</span>
                  </button>
                </div>
              </div>

              <div role="radiogroup" aria-label="Color themes" className="space-y-3">
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-text-subtle block">
                    Dark themes ({DARK_THEMES.length})
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {DARK_THEMES.map(renderThemeCard)}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-text-subtle block">
                    Light themes ({LIGHT_THEMES.length})
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {LIGHT_THEMES.map(renderThemeCard)}
                  </div>
                </div>
              </div>
            </section>

            {/* 2. FONT SECTION */}
            <section aria-labelledby="settings-font-heading" className="space-y-2.5">
              <h3
                id="settings-font-heading"
                className="text-xs font-semibold uppercase tracking-wider text-text-secondary"
              >
                Font
              </h3>

              {/* Custom Font Picker (no raw <select>, does not preload unselected fonts) */}
              <div className="relative">
                <button
                  type="button"
                  data-testid="font-picker-trigger"
                  aria-expanded={fontMenuOpen}
                  aria-haspopup="listbox"
                  onClick={() => setFontMenuOpen((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 rounded-lg border border-border-input bg-canvas px-3 py-2 text-xs text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-medium truncate">{activeFontMeta.label}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-text-secondary transition-transform ${
                      fontMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {fontMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="Editor font family"
                    data-testid="font-picker-listbox"
                    className="mt-1.5 rounded-lg border border-border-subtle bg-canvas p-1 space-y-0.5 max-h-56 overflow-y-auto custom-scroll"
                  >
                    {FONT_CATALOG.map((font) => {
                      const isSelected = appearance.fontFamily === font.id;
                      return (
                        <button
                          key={font.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-testid={`font-option-${font.id}`}
                          onClick={() => {
                            updateAppearance({ fontFamily: font.id as FontFamily }, true);
                            setFontMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            isSelected
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-text-primary hover:bg-surface-hover"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate">{font.label}</div>
                            <div className="text-[11px] font-mono text-text-subtle truncate">
                              {font.specimen}
                            </div>
                          </div>
                          {isSelected && (
                            <Check
                              className="h-3.5 w-3.5 text-primary shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-canvas px-3 py-2 cursor-pointer hover:bg-surface-hover transition-colors">
                <span className="text-xs font-medium text-text-primary">
                  Font ligatures
                </span>
                <input
                  type="checkbox"
                  data-testid="settings-ligatures-toggle"
                  checked={appearance.fontLigatures}
                  onChange={(e) =>
                    updateAppearance({ fontLigatures: e.target.checked }, true)
                  }
                  className="h-4 w-4 accent-primary cursor-pointer"
                />
              </label>
            </section>

            {/* 3. SIZE & SPACING SECTION */}
            <section aria-labelledby="settings-size-heading" className="space-y-3">
              <h3
                id="settings-size-heading"
                className="text-xs font-semibold uppercase tracking-wider text-text-secondary"
              >
                Size &amp; Spacing
              </h3>

              {/* Editor Font Size */}
              <div className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-font-size-slider"
                    className="text-xs font-medium text-text-primary"
                  >
                    Editor font size
                  </label>
                  <div className="inline-flex items-center rounded-md border border-border-subtle overflow-hidden">
                    <button
                      type="button"
                      data-testid="settings-font-size-decrease"
                      aria-label="Decrease editor font size"
                      onClick={() =>
                        updateAppearance({
                          fontSize: Math.max(10, appearance.fontSize - 1),
                        })
                      }
                      className="px-2 py-0.5 text-xs font-mono text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer border-r border-border-subtle"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      data-testid="settings-font-size-reset"
                      title="Reset font size to 14px (Ctrl+0)"
                      onClick={() =>
                        updateAppearance({
                          fontSize: DEFAULT_APPEARANCE_SETTINGS.fontSize,
                        })
                      }
                      className="px-2 py-0.5 text-xs font-mono text-text-primary tabular-nums hover:bg-surface-hover cursor-pointer"
                    >
                      {appearance.fontSize}px
                    </button>
                    <button
                      type="button"
                      data-testid="settings-font-size-increase"
                      aria-label="Increase editor font size"
                      onClick={() =>
                        updateAppearance({
                          fontSize: Math.min(32, appearance.fontSize + 1),
                        })
                      }
                      className="px-2 py-0.5 text-xs font-mono text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer border-l border-border-subtle"
                    >
                      +
                    </button>
                  </div>
                </div>
                <input
                  id="settings-font-size-slider"
                  data-testid="settings-font-size-slider"
                  type="range"
                  min={10}
                  max={32}
                  step={1}
                  value={appearance.fontSize}
                  onChange={(e) => updateAppearance({ fontSize: Number(e.target.value) })}
                  className="w-full accent-primary cursor-pointer"
                />
              </div>

              {/* Line Spacing */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-text-primary block">
                  Line spacing
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {LINE_SPACINGS.map((item) => {
                    const selected = appearance.lineSpacing === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`line-spacing-${item.id}`}
                        aria-pressed={selected}
                        onClick={() => updateAppearance({ lineSpacing: item.id }, true)}
                        className={`px-2 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          selected
                            ? "bg-primary/15 border-primary text-primary"
                            : "bg-canvas border-border-subtle text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Interface Scale */}
              <div className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="settings-ui-scale-slider"
                    className="text-xs font-medium text-text-primary"
                  >
                    Interface scale
                  </label>
                  <span
                    data-testid="settings-ui-scale-value"
                    className="text-xs font-mono text-text-primary tabular-nums"
                  >
                    {appearance.uiScale}%
                  </span>
                </div>
                <input
                  id="settings-ui-scale-slider"
                  data-testid="settings-ui-scale-slider"
                  type="range"
                  min={80}
                  max={150}
                  step={5}
                  value={appearance.uiScale}
                  onChange={(e) => updateAppearance({ uiScale: Number(e.target.value) })}
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
            </section>

            {/* 4. EDITOR SECTION */}
            <section aria-labelledby="settings-editor-heading" className="space-y-2.5">
              <h3
                id="settings-editor-heading"
                className="text-xs font-semibold uppercase tracking-wider text-text-secondary"
              >
                Editor
              </h3>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-border-subtle bg-canvas p-2.5 space-y-1.5">
                  <span className="text-[11px] font-medium text-text-secondary block">
                    Tab size
                  </span>
                  <div className="flex gap-1">
                    {TAB_SIZES.map((size) => (
                      <button
                        key={size}
                        type="button"
                        data-testid={`drawer-tabsize-${size}`}
                        aria-pressed={editor.tabSize === size}
                        onClick={() => updateEditor({ tabSize: size }, true)}
                        className={`flex-1 py-1 rounded text-xs font-mono border cursor-pointer ${
                          editor.tabSize === size
                            ? "bg-primary/15 border-primary text-primary font-semibold"
                            : "border-border-subtle text-text-secondary hover:bg-surface-hover"
                        }`}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-border-subtle bg-canvas p-2.5 space-y-1.5">
                  <span className="text-[11px] font-medium text-text-secondary block">
                    Indentation
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      data-testid="drawer-indent-spaces"
                      aria-pressed={editor.insertSpaces}
                      onClick={() => updateEditor({ insertSpaces: true }, true)}
                      className={`flex-1 py-1 rounded text-xs border cursor-pointer ${
                        editor.insertSpaces
                          ? "bg-primary/15 border-primary text-primary font-medium"
                          : "border-border-subtle text-text-secondary hover:bg-surface-hover"
                      }`}
                    >
                      Spaces
                    </button>
                    <button
                      type="button"
                      data-testid="drawer-indent-tabs"
                      aria-pressed={!editor.insertSpaces}
                      onClick={() => updateEditor({ insertSpaces: false }, true)}
                      className={`flex-1 py-1 rounded text-xs border cursor-pointer ${
                        !editor.insertSpaces
                          ? "bg-primary/15 border-primary text-primary font-medium"
                          : "border-border-subtle text-text-secondary hover:bg-surface-hover"
                      }`}
                    >
                      Tabs
                    </button>
                  </div>
                </div>
              </div>

              {/* Keymap Selector: VS Code vs Lazy Vim */}
              <div className="rounded-lg border border-border-subtle bg-canvas p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-text-primary">Keymap</span>
                  <span className="text-[11px] text-text-subtle">
                    Vim loads on demand
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="drawer-keymap-vscode"
                    aria-pressed={editor.keymap === "vscode"}
                    onClick={() => updateEditor({ keymap: "vscode" }, true)}
                    className={`py-1.5 px-2 rounded text-xs border cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      editor.keymap === "vscode"
                        ? "bg-primary/15 border-primary text-primary font-medium"
                        : "border-border-subtle text-text-secondary hover:bg-surface-hover"
                    }`}
                  >
                    VS Code (Default)
                  </button>
                  <button
                    type="button"
                    data-testid="drawer-keymap-vim"
                    aria-pressed={editor.keymap === "vim"}
                    onClick={() => updateEditor({ keymap: "vim" }, true)}
                    className={`py-1.5 px-2 rounded text-xs border cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      editor.keymap === "vim"
                        ? "bg-primary/15 border-primary text-primary font-medium"
                        : "border-border-subtle text-text-secondary hover:bg-surface-hover"
                    }`}
                  >
                    Vim Mode
                  </button>
                </div>
              </div>

              {(
                [
                  {
                    key: "wordWrap",
                    label: "Word wrap",
                    checked: editor.wordWrap === "on",
                    onChange: (checked: boolean) =>
                      updateEditor({ wordWrap: checked ? "on" : "off" }, true),
                  },
                  {
                    key: "minimap",
                    label: "Minimap",
                    checked: editor.minimap,
                    onChange: (checked: boolean) =>
                      updateEditor({ minimap: checked }, true),
                  },
                  {
                    key: "lineNumbers",
                    label: "Line numbers",
                    checked: editor.lineNumbers === "on",
                    onChange: (checked: boolean) =>
                      updateEditor({ lineNumbers: checked ? "on" : "off" }, true),
                  },
                  {
                    key: "bracketPairColorization",
                    label: "Bracket pair colors",
                    checked: editor.bracketPairColorization,
                    onChange: (checked: boolean) =>
                      updateEditor({ bracketPairColorization: checked }, true),
                  },
                  {
                    key: "liveHighlights",
                    label: "Live edit highlights",
                    checked: editor.liveHighlights,
                    onChange: (checked: boolean) =>
                      updateEditor({ liveHighlights: checked }, true),
                  },
                ] as const
              ).map((toggle) => (
                <label
                  key={toggle.key}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-canvas px-3 py-2 cursor-pointer hover:bg-surface-hover transition-colors"
                >
                  <span className="text-xs font-medium text-text-primary">
                    {toggle.label}
                  </span>
                  <input
                    type="checkbox"
                    data-testid={`drawer-toggle-${toggle.key}`}
                    checked={toggle.checked}
                    onChange={(e) => toggle.onChange(e.target.checked)}
                    className="h-4 w-4 accent-primary cursor-pointer"
                  />
                </label>
              ))}
            </section>
          </div>

          {/* Drawer Footer */}
          <div className="px-4 py-3 border-t border-border-subtle bg-canvas flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              data-testid="settings-reset-defaults"
              onClick={resetAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border-subtle text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset to defaults</span>
            </button>

            <Dialog.Close asChild>
              <button
                type="button"
                className="px-3 py-1.5 rounded-md bg-primary text-primary-fg text-xs font-semibold hover:bg-primary-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Done
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
