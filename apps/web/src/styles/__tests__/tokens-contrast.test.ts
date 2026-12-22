import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PARTICIPANT_PALETTE, getReadableForeground } from "@pairprep/shared";
import { MONACO_THEME_DEFINITIONS } from "../../lib/themes.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALL_THEMES = [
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
] as const;

function parseVariables(blockBody: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const variableRegex = /--([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let match: RegExpExecArray | null;
  while ((match = variableRegex.exec(blockBody)) !== null) {
    const name = `--${match[1]}`;
    const value = match[2]?.trim();
    if (value) {
      tokens[name] = value;
    }
  }
  return tokens;
}

function parseThemeBlocks(cssContent: string): Record<string, Record<string, string>> {
  const themes: Record<string, Record<string, string>> = {};
  const blockRegex = /([^{}]+)\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(cssContent)) !== null) {
    const selector = match[1]?.trim() ?? "";
    const body = match[2] ?? "";
    const vars = parseVariables(body);
    for (const themeId of ALL_THEMES) {
      if (selector.includes(`[data-theme="${themeId}"]`)) {
        themes[themeId] = { ...(themes[themeId] ?? {}), ...vars };
      }
    }
  }
  return themes;
}

function hexToRgb(hex: string): [number, number, number] {
  let cleanHex = hex.replace("#", "");
  if (cleanHex.length === 3) {
    cleanHex = cleanHex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  const num = parseInt(cleanHex, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(hex1: string, hex2: string): number {
  const lum1 = relativeLuminance(hexToRgb(hex1));
  const lum2 = relativeLuminance(hexToRgb(hex2));
  const brightest = Math.max(lum1, lum2);
  const darkest = Math.min(lum1, lum2);
  return (brightest + 0.05) / (darkest + 0.05);
}

describe("TOKENS-CONTRAST: Multi-Theme Design Tokens & WCAG Contrast Ratios", () => {
  const tokensPath = path.resolve(__dirname, "../tokens.css");
  const cssContent = fs.readFileSync(tokensPath, "utf-8");
  const themeMap = parseThemeBlocks(cssContent);
  const allVars = parseVariables(cssContent);

  it("tokens: defines font stacks and all 14 theme palettes", () => {
    expect(allVars["--font-sans"]).toBeDefined();
    expect(allVars["--font-mono"]).toBeDefined();

    for (const themeId of ALL_THEMES) {
      const t = themeMap[themeId];
      expect(t, `Missing theme block for ${themeId}`).toBeDefined();
      expect(t!["--bg-canvas"]).toBeDefined();
      expect(t!["--bg-surface"]).toBeDefined();
      expect(t!["--bg-surface-subtle"]).toBeDefined();
      expect(t!["--bg-surface-hover"]).toBeDefined();
      expect(t!["--overlay"]).toBeDefined();
      expect(t!["--border-subtle"]).toBeDefined();
      expect(t!["--border-input"]).toBeDefined();
      expect(t!["--primary"]).toBeDefined();
      expect(t!["--primary-hover"]).toBeDefined();
      expect(t!["--primary-fg"]).toBeDefined();
      expect(t!["--success"]).toBeDefined();
      expect(t!["--success-fg"]).toBeDefined();
      expect(t!["--destructive"]).toBeDefined();
      expect(t!["--destructive-fg"]).toBeDefined();
      expect(t!["--destructive-text"]).toBeDefined();
      expect(t!["--warning"]).toBeDefined();
      expect(t!["--warning-fg"]).toBeDefined();
      expect(t!["--text-primary"]).toBeDefined();
      expect(t!["--text-secondary"]).toBeDefined();
      expect(t!["--text-subtle"]).toBeDefined();
      expect(t!["--ring"]).toBeDefined();
    }
  });

  for (const themeId of ALL_THEMES) {
    const isHighContrast = themeId.startsWith("high-contrast");
    const minTextRatio = isHighContrast ? 7.0 : 4.5;

    it(`contrast [${themeId}]: text, accents, buttons, borders, and focus rings meet WCAG ${isHighContrast ? "AAA (>= 7.0:1)" : "AA (>= 4.5:1)"}`, () => {
      const tokens = themeMap[themeId]!;
      const backgrounds = [
        { name: "--bg-canvas", hex: tokens["--bg-canvas"]! },
        { name: "--bg-surface", hex: tokens["--bg-surface"]! },
        { name: "--bg-surface-subtle", hex: tokens["--bg-surface-subtle"]! },
        { name: "--bg-surface-hover", hex: tokens["--bg-surface-hover"]! },
      ];

      for (const textToken of ["--text-primary", "--text-secondary", "--text-subtle"]) {
        for (const bg of backgrounds) {
          const ratio = contrastRatio(tokens[textToken]!, bg.hex);
          expect(
            ratio,
            `${themeId} ${textToken} (${tokens[textToken]}) on ${bg.name} (${bg.hex})`
          ).toBeGreaterThanOrEqual(minTextRatio);
        }
      }

      for (const accentToken of ["--destructive-text", "--primary", "--success"]) {
        for (const bg of backgrounds) {
          const ratio = contrastRatio(tokens[accentToken]!, bg.hex);
          expect(
            ratio,
            `${themeId} ${accentToken} (${tokens[accentToken]}) on ${bg.name} (${bg.hex})`
          ).toBeGreaterThanOrEqual(4.5);
        }
      }

      expect(
        contrastRatio(tokens["--primary-fg"]!, tokens["--primary"]!)
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens["--destructive-fg"]!, tokens["--destructive"]!)
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens["--warning-fg"]!, tokens["--warning"]!)
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(tokens["--success-fg"]!, tokens["--success"]!)
      ).toBeGreaterThanOrEqual(4.5);

      for (const uiToken of ["--border-input", "--ring"]) {
        for (const bg of backgrounds) {
          const ratio = contrastRatio(tokens[uiToken]!, bg.hex);
          expect(
            ratio,
            `${themeId} ${uiToken} (${tokens[uiToken]}) on ${bg.name} (${bg.hex})`
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    });
  }

  it("contrast: all Okabe-Ito PARTICIPANT_PALETTE colors achieve >= 5.0:1 with getReadableForeground", () => {
    expect(PARTICIPANT_PALETTE).toHaveLength(6);
    for (const color of PARTICIPANT_PALETTE) {
      const fg = getReadableForeground(color);
      const ratio = contrastRatio(fg, color);
      expect(ratio).toBeGreaterThanOrEqual(5.0);
    }
  });

  it("contrast: all 14 Monaco editor definitions meet >= 4.5:1 (HC >= 7.0:1) for text, line numbers, and comments", () => {
    for (const [id, def] of Object.entries(MONACO_THEME_DEFINITIONS)) {
      const minRatio = id.startsWith("high-contrast") ? 7.0 : 4.5;
      const bg = def.colors["editor.background"]!;
      const fg = def.colors["editor.foreground"]!;
      const lineNo = def.colors["editorLineNumber.foreground"]!;
      const commentRule = def.rules.find((r) => r.token === "comment");
      expect(commentRule?.foreground).toBeDefined();

      expect(contrastRatio(fg, bg), `${id} editor.foreground`).toBeGreaterThanOrEqual(
        minRatio
      );
      expect(
        contrastRatio(lineNo, bg),
        `${id} editorLineNumber.foreground`
      ).toBeGreaterThanOrEqual(minRatio);
      expect(
        contrastRatio(`#${commentRule!.foreground!}`, bg),
        `${id} comment`
      ).toBeGreaterThanOrEqual(minRatio);
    }
  });
});
