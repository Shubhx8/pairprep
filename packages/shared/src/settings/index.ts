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
  liveHighlights: true,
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
    liveHighlights: z.boolean().default(DEFAULT_EDITOR_SETTINGS.liveHighlights),
  })
  .strict();

export type UserEditorSettings = z.infer<typeof UserEditorSettingsSchema>;

export const UserSettingsSchema = z
  .object({
    version: z.literal(USER_SETTINGS_VERSION).default(USER_SETTINGS_VERSION),
    layout: UserLayoutSettingsSchema.default({ ...DEFAULT_LAYOUT_SETTINGS }),
    editor: UserEditorSettingsSchema.default({ ...DEFAULT_EDITOR_SETTINGS }),
  })
  .strict();

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  version: USER_SETTINGS_VERSION,
  layout: { ...DEFAULT_LAYOUT_SETTINGS },
  editor: { ...DEFAULT_EDITOR_SETTINGS },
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

  const layoutShape = UserLayoutSettingsSchema.shape;
  const editorShape = UserEditorSettingsSchema.shape;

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
      liveHighlights: pickValidField(
        editorShape.liveHighlights,
        rawEditor["liveHighlights"],
        DEFAULT_EDITOR_SETTINGS.liveHighlights
      ),
    },
  };
}
