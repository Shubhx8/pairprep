import { z } from "zod";

export const USER_SETTINGS_VERSION = 1 as const;
export const USER_SETTINGS_MAX_BYTES = 16 * 1024;

export const RightPanelTabSchema = z.enum(["members", "chat"]);
export type RightPanelTab = z.infer<typeof RightPanelTabSchema>;

export const TabSizeSchema = z.union([z.literal(2), z.literal(4), z.literal(8)]);
export type TabSize = z.infer<typeof TabSizeSchema>;

export const WordWrapSchema = z.enum(["off", "on"]);
export type WordWrap = z.infer<typeof WordWrapSchema>;

export const LineNumbersSchema = z.enum(["on", "off"]);
export type LineNumbers = z.infer<typeof LineNumbersSchema>;

export const EditorKeymapSchema = z.enum(["vscode", "vim"]);
export type EditorKeymap = z.infer<typeof EditorKeymapSchema>;

export const ThemeIdSchema = z.enum([
  "system",
  "dark",
  "high-contrast-dark",
  "one-dark-pro",
  "dracula",
  "github-dark",
  "tokyo-night",
  "catppuccin-mocha",
  "nord",
  "solarized-dark",
  "light",
  "high-contrast-light",
  "github-light",
  "catppuccin-latte",
  "solarized-light",
]);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

export const FontFamilySchema = z.enum([
  "jetbrains-mono",
  "fira-code",
  "source-code-pro",
  "cascadia-code",
  "roboto-mono",
  "ibm-plex-mono",
  "system",
]);
export type FontFamily = z.infer<typeof FontFamilySchema>;

export const LineSpacingSchema = z.enum(["compact", "normal", "relaxed"]);
export type LineSpacing = z.infer<typeof LineSpacingSchema>;

export const DEFAULT_LAYOUT_SETTINGS = {
  problemWidthPct: 22,
  problemCollapsed: true,
  rightWidthPct: 26,
  rightCollapsed: false,
  rightActiveTab: "members" as RightPanelTab,
  consoleHeightPct: 22,
  consoleCollapsed: false,
};

export const DEFAULT_EDITOR_SETTINGS = {
  minimap: false,
  wordWrap: "off" as WordWrap,
  tabSize: 2 as TabSize,
  insertSpaces: true,
  lineNumbers: "on" as LineNumbers,
  bracketPairColorization: true,
  liveHighlights: true,
  showAuthors: false,
  keymap: "vscode" as EditorKeymap,
};

export const DEFAULT_APPEARANCE_SETTINGS = {
  theme: "dark" as ThemeId,
  fontFamily: "jetbrains-mono" as FontFamily,
  fontSize: 14,
  fontLigatures: true,
  lineSpacing: "normal" as LineSpacing,
  uiScale: 100,
};

export const UserLayoutSettingsSchema = z
  .object({
    problemWidthPct: z
      .number()
      .finite()
      .min(15)
      .max(45)
      .default(DEFAULT_LAYOUT_SETTINGS.problemWidthPct),
    problemCollapsed: z.boolean().default(DEFAULT_LAYOUT_SETTINGS.problemCollapsed),
    rightWidthPct: z
      .number()
      .finite()
      .min(15)
      .max(50)
      .default(DEFAULT_LAYOUT_SETTINGS.rightWidthPct),
    rightCollapsed: z.boolean().default(DEFAULT_LAYOUT_SETTINGS.rightCollapsed),
    rightActiveTab: RightPanelTabSchema.default(DEFAULT_LAYOUT_SETTINGS.rightActiveTab),
    consoleHeightPct: z
      .number()
      .finite()
      .min(12)
      .max(65)
      .default(DEFAULT_LAYOUT_SETTINGS.consoleHeightPct),
    consoleCollapsed: z.boolean().default(DEFAULT_LAYOUT_SETTINGS.consoleCollapsed),
  })
  .strict();

export type UserLayoutSettings = z.infer<typeof UserLayoutSettingsSchema>;

export const UserEditorSettingsSchema = z
  .object({
    minimap: z.boolean().default(DEFAULT_EDITOR_SETTINGS.minimap),
    wordWrap: WordWrapSchema.default(DEFAULT_EDITOR_SETTINGS.wordWrap),
    tabSize: TabSizeSchema.default(DEFAULT_EDITOR_SETTINGS.tabSize),
    insertSpaces: z.boolean().default(DEFAULT_EDITOR_SETTINGS.insertSpaces),
    lineNumbers: LineNumbersSchema.default(DEFAULT_EDITOR_SETTINGS.lineNumbers),
    bracketPairColorization: z
      .boolean()
      .default(DEFAULT_EDITOR_SETTINGS.bracketPairColorization),
    liveHighlights: z.boolean().default(DEFAULT_EDITOR_SETTINGS.liveHighlights),
    showAuthors: z.boolean().default(DEFAULT_EDITOR_SETTINGS.showAuthors),
    keymap: EditorKeymapSchema.default(DEFAULT_EDITOR_SETTINGS.keymap),
  })
  .strict();

export type UserEditorSettings = z.infer<typeof UserEditorSettingsSchema>;

export const UserAppearanceSettingsSchema = z
  .object({
    theme: ThemeIdSchema.default(DEFAULT_APPEARANCE_SETTINGS.theme),
    fontFamily: FontFamilySchema.default(DEFAULT_APPEARANCE_SETTINGS.fontFamily),
    fontSize: z
      .number()
      .int()
      .min(10)
      .max(32)
      .default(DEFAULT_APPEARANCE_SETTINGS.fontSize),
    fontLigatures: z.boolean().default(DEFAULT_APPEARANCE_SETTINGS.fontLigatures),
    lineSpacing: LineSpacingSchema.default(DEFAULT_APPEARANCE_SETTINGS.lineSpacing),
    uiScale: z
      .number()
      .int()
      .min(80)
      .max(150)
      .default(DEFAULT_APPEARANCE_SETTINGS.uiScale),
  })
  .strict();

export type UserAppearanceSettings = z.infer<typeof UserAppearanceSettingsSchema>;

export const UserSettingsSchema = z
  .object({
    version: z.literal(USER_SETTINGS_VERSION).default(USER_SETTINGS_VERSION),
    layout: UserLayoutSettingsSchema.default({ ...DEFAULT_LAYOUT_SETTINGS }),
    editor: UserEditorSettingsSchema.default({ ...DEFAULT_EDITOR_SETTINGS }),
    appearance: UserAppearanceSettingsSchema.default({ ...DEFAULT_APPEARANCE_SETTINGS }),
  })
  .strict();

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  version: USER_SETTINGS_VERSION,
  layout: { ...DEFAULT_LAYOUT_SETTINGS },
  editor: { ...DEFAULT_EDITOR_SETTINGS },
  appearance: { ...DEFAULT_APPEARANCE_SETTINGS },
};

function pickValidField<T>(schema: z.ZodType<T>, rawValue: unknown, fallback: T): T {
  if (rawValue === undefined) return fallback;
  const parsed = schema.safeParse(rawValue);
  return parsed.success ? parsed.data : fallback;
}

/**
 * Deep-merges a stored or partial settings payload over DEFAULT_USER_SETTINGS field-by-field.
 * An invalid or unknown subfield falls back to its default without wiping valid sibling preferences.
 */
export function mergeUserSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      version: USER_SETTINGS_VERSION,
      layout: { ...DEFAULT_LAYOUT_SETTINGS },
      editor: { ...DEFAULT_EDITOR_SETTINGS },
      appearance: { ...DEFAULT_APPEARANCE_SETTINGS },
    };
  }

  const record = raw as Record<string, unknown>;
  const rawLayout =
    record["layout"] &&
    typeof record["layout"] === "object" &&
    !Array.isArray(record["layout"])
      ? (record["layout"] as Record<string, unknown>)
      : {};
  const rawEditor =
    record["editor"] &&
    typeof record["editor"] === "object" &&
    !Array.isArray(record["editor"])
      ? (record["editor"] as Record<string, unknown>)
      : {};
  const rawAppearance =
    record["appearance"] &&
    typeof record["appearance"] === "object" &&
    !Array.isArray(record["appearance"])
      ? (record["appearance"] as Record<string, unknown>)
      : {};

  const layoutShape = UserLayoutSettingsSchema.shape;
  const editorShape = UserEditorSettingsSchema.shape;
  const appearanceShape = UserAppearanceSettingsSchema.shape;

  return {
    version: USER_SETTINGS_VERSION,
    layout: {
      problemWidthPct: pickValidField(
        layoutShape.problemWidthPct,
        rawLayout["problemWidthPct"],
        DEFAULT_LAYOUT_SETTINGS.problemWidthPct
      ),
      problemCollapsed: pickValidField(
        layoutShape.problemCollapsed,
        rawLayout["problemCollapsed"],
        DEFAULT_LAYOUT_SETTINGS.problemCollapsed
      ),
      rightWidthPct: pickValidField(
        layoutShape.rightWidthPct,
        rawLayout["rightWidthPct"],
        DEFAULT_LAYOUT_SETTINGS.rightWidthPct
      ),
      rightCollapsed: pickValidField(
        layoutShape.rightCollapsed,
        rawLayout["rightCollapsed"],
        DEFAULT_LAYOUT_SETTINGS.rightCollapsed
      ),
      rightActiveTab: pickValidField(
        layoutShape.rightActiveTab,
        rawLayout["rightActiveTab"],
        DEFAULT_LAYOUT_SETTINGS.rightActiveTab
      ),
      consoleHeightPct: pickValidField(
        layoutShape.consoleHeightPct,
        rawLayout["consoleHeightPct"],
        DEFAULT_LAYOUT_SETTINGS.consoleHeightPct
      ),
      consoleCollapsed: pickValidField(
        layoutShape.consoleCollapsed,
        rawLayout["consoleCollapsed"],
        DEFAULT_LAYOUT_SETTINGS.consoleCollapsed
      ),
    },
    editor: {
      minimap: pickValidField(
        editorShape.minimap,
        rawEditor["minimap"],
        DEFAULT_EDITOR_SETTINGS.minimap
      ),
      wordWrap: pickValidField(
        editorShape.wordWrap,
        rawEditor["wordWrap"],
        DEFAULT_EDITOR_SETTINGS.wordWrap
      ),
      tabSize: pickValidField(
        editorShape.tabSize,
        rawEditor["tabSize"],
        DEFAULT_EDITOR_SETTINGS.tabSize
      ),
      insertSpaces: pickValidField(
        editorShape.insertSpaces,
        rawEditor["insertSpaces"],
        DEFAULT_EDITOR_SETTINGS.insertSpaces
      ),
      lineNumbers: pickValidField(
        editorShape.lineNumbers,
        rawEditor["lineNumbers"],
        DEFAULT_EDITOR_SETTINGS.lineNumbers
      ),
      bracketPairColorization: pickValidField(
        editorShape.bracketPairColorization,
        rawEditor["bracketPairColorization"],
        DEFAULT_EDITOR_SETTINGS.bracketPairColorization
      ),
      liveHighlights: pickValidField(
        editorShape.liveHighlights,
        rawEditor["liveHighlights"],
        DEFAULT_EDITOR_SETTINGS.liveHighlights
      ),
      showAuthors: pickValidField(
        editorShape.showAuthors,
        rawEditor["showAuthors"],
        DEFAULT_EDITOR_SETTINGS.showAuthors
      ),
      keymap: pickValidField(
        editorShape.keymap,
        rawEditor["keymap"],
        DEFAULT_EDITOR_SETTINGS.keymap
      ),
    },
    appearance: {
      theme: pickValidField(
        appearanceShape.theme,
        rawAppearance["theme"],
        DEFAULT_APPEARANCE_SETTINGS.theme
      ),
      fontFamily: pickValidField(
        appearanceShape.fontFamily,
        rawAppearance["fontFamily"],
        DEFAULT_APPEARANCE_SETTINGS.fontFamily
      ),
      fontSize: pickValidField(
        appearanceShape.fontSize,
        rawAppearance["fontSize"],
        DEFAULT_APPEARANCE_SETTINGS.fontSize
      ),
      fontLigatures: pickValidField(
        appearanceShape.fontLigatures,
        rawAppearance["fontLigatures"],
        DEFAULT_APPEARANCE_SETTINGS.fontLigatures
      ),
      lineSpacing: pickValidField(
        appearanceShape.lineSpacing,
        rawAppearance["lineSpacing"],
        DEFAULT_APPEARANCE_SETTINGS.lineSpacing
      ),
      uiScale: pickValidField(
        appearanceShape.uiScale,
        rawAppearance["uiScale"],
        DEFAULT_APPEARANCE_SETTINGS.uiScale
      ),
    },
  };
}
