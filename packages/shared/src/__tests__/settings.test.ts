import { describe, it, expect } from "vitest";
import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_MAX_BYTES,
  USER_SETTINGS_VERSION,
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
    expect(parsed.editor.liveHighlights).toBe(true);
  });

  it("rejects unknown top-level keys (including unvalidated appearance) and nested keys via strict()", () => {
    const badTop = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      extraKey: "nope",
    });
    expect(badTop.success).toBe(false);

    const unvalidatedAppearance = UserSettingsSchema.safeParse({
      ...DEFAULT_USER_SETTINGS,
      appearance: { theme: "midnight" },
    });
    expect(unvalidatedAppearance.success).toBe(false);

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
  });

  it("deep-merges field-by-field so one invalid subfield falls back without wiping valid siblings", () => {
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
  });

  it("keeps 16 KB max byte cap constant", () => {
    expect(USER_SETTINGS_MAX_BYTES).toBe(16 * 1024);
  });
});
