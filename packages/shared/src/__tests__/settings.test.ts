import { describe, it, expect } from "vitest";
import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_MAX_BYTES,
  USER_SETTINGS_VERSION,
  ThemeIdSchema,
  UserSettingsSchema,
  mergeUserSettings,
} from "../settings/index.js";

describe("UserSettingsSchema & mergeUserSettings", () => {
  it("parses DEFAULT_USER_SETTINGS cleanly with version 1", () => {
    const parsed = UserSettingsSchema.parse(DEFAULT_USER_SETTINGS);
    expect(parsed.version).toBe(USER_SETTINGS_VERSION);
    expect(parsed.layout.problemCollapsed).toBe(true);
    expect(parsed.editor.minimap).toBe(false);
    expect(parsed.editor.tabSize).toBe(2);
    expect(parsed.editor.insertSpaces).toBe(true);
    expect(parsed.editor.bracketPairColorization).toBe(true);
    expect(parsed.editor.liveHighlights).toBe(true);
    expect(parsed.editor.keymap).toBe("vscode");
    expect(parsed.appearance.theme).toBe("dark");
    expect(parsed.appearance.fontFamily).toBe("jetbrains-mono");
    expect(parsed.appearance.fontSize).toBe(14);
    expect(parsed.appearance.fontLigatures).toBe(true);
    expect(parsed.appearance.lineSpacing).toBe("normal");
    expect(parsed.appearance.uiScale).toBe(100);
  });

  it("rejects unknown top-level keys and nested keys (including appearance) via strict()", () => {
    const badTop = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      extraKey: "nope",
    });
    expect(badTop.success).toBe(false);

    const invalidAppearanceTheme = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      appearance: { ...DEFAULT_USER_SETTINGS.appearance, theme: "midnight" },
    });
    expect(invalidAppearanceTheme.success).toBe(false);

    const extraAppearanceKey = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      appearance: { ...DEFAULT_USER_SETTINGS.appearance, evil: true },
    });
    expect(extraAppearanceKey.success).toBe(false);

    const badLayout = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      layout: { ...DEFAULT_USER_SETTINGS.layout, evil: true },
    });
    expect(badLayout.success).toBe(false);

    const badEditor = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      editor: { ...DEFAULT_USER_SETTINGS.editor, themeHack: "x" },
    });
    expect(badEditor.success).toBe(false);

    const badKeymap = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      editor: { ...DEFAULT_USER_SETTINGS.editor, keymap: "emacs" },
    });
    expect(badKeymap.success).toBe(false);
  });

  it("enforces bounds on tabSize and panel percentages", () => {
    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        editor: { ...DEFAULT_USER_SETTINGS.editor, tabSize: 3 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        layout: { ...DEFAULT_USER_SETTINGS.layout, problemWidthPct: 14 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        layout: { ...DEFAULT_USER_SETTINGS.layout, problemWidthPct: 99 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, fontSize: 9 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, fontSize: 33 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, uiScale: 75 },
      }).success
    ).toBe(false);

    expect(
      UserSettingsSchema.safeParse({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, uiScale: 155 },
      }).success
    ).toBe(false);
  });

  it("deep-merges field-by-field so T14 docs without appearance hydrate cleanly and invalid subfields fall back", () => {
    const merged = mergeUserSettings({
      layout: {
        problemCollapsed: false,
        problemWidthPct: 999, // invalid -> falls back to default 22
        rightActiveTab: "chat",
      },
      editor: {
        minimap: true,
        tabSize: 99, // invalid -> falls back to default 2
        wordWrap: "on",
        keymap: "emacs", // invalid -> falls back to vscode
      },
      appearance: {
        theme: "nord",
        fontSize: 999, // invalid -> falls back to 14
      },
    });
    expect(merged.version).toBe(1);
    expect(merged.layout.problemCollapsed).toBe(false);
    expect(merged.layout.problemWidthPct).toBe(
      DEFAULT_USER_SETTINGS.layout.problemWidthPct
    );
    expect(merged.layout.rightActiveTab).toBe("chat");
    expect(merged.editor.minimap).toBe(true);
    expect(merged.editor.tabSize).toBe(DEFAULT_USER_SETTINGS.editor.tabSize);
    expect(merged.editor.wordWrap).toBe("on");
    expect(merged.editor.insertSpaces).toBe(true);
    expect(merged.editor.bracketPairColorization).toBe(true);
    expect(merged.editor.keymap).toBe("vscode");
    expect(merged.appearance.theme).toBe("nord");
    expect(merged.appearance.fontSize).toBe(14);
    expect(merged.appearance.fontFamily).toBe("jetbrains-mono");
  });

  it("accepts all 14 curated themes plus system", () => {
    expect(ThemeIdSchema.options).toHaveLength(15);
    for (const themeId of ThemeIdSchema.options) {
      const parsed = UserSettingsSchema.parse({
        ...DEFAULT_USER_SETTINGS,
        appearance: { ...DEFAULT_USER_SETTINGS.appearance, theme: themeId },
      });
      expect(parsed.appearance.theme).toBe(themeId);
    }
  });

  it("keeps 16 KB max byte cap constant", () => {
    const vimParsed = UserSettingsSchema.parse({
      ...DEFAULT_USER_SETTINGS,
      editor: { ...DEFAULT_USER_SETTINGS.editor, keymap: "vim" },
    });
    expect(vimParsed.editor.keymap).toBe("vim");
    expect(USER_SETTINGS_MAX_BYTES).toBe(16 * 1024);
  });
});
