import type * as monaco from "monaco-editor";
import type { ThemeId } from "@pairprep/shared";

export type ResolvedThemeId = Exclude<ThemeId, "system">;
export type ThemePolarity = "dark" | "light";

export interface ThemeMeta {
  id: ResolvedThemeId;
  label: string;
  polarity: ThemePolarity;
  isLight: boolean;
  isHighContrast: boolean;
  swatches: {
    canvas: string;
    surface: string;
    primary: string;
    syntaxAccent: string;
    text: string;
  };
}

export const THEME_CATALOG: readonly ThemeMeta[] = [
  // Dark themes (9)
  {
    id: "dark",
    label: "Real Dark",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#050507",
      surface: "#0c0c0f",
      primary: "#10b981",
      syntaxAccent: "#38bdf8",
      text: "#f4f4f5",
    },
  },
  {
    id: "high-contrast-dark",
    label: "High-Contrast Dark",
    polarity: "dark",
    isLight: false,
    isHighContrast: true,
    swatches: {
      canvas: "#000000",
      surface: "#0a0a0a",
      primary: "#34d399",
      syntaxAccent: "#38bdf8",
      text: "#ffffff",
    },
  },
  {
    id: "one-dark-pro",
    label: "One Dark Pro",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#1e222a",
      surface: "#282c34",
      primary: "#61afef",
      syntaxAccent: "#c678dd",
      text: "#e5e9f0",
    },
  },
  {
    id: "dracula",
    label: "Dracula",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#1e1f29",
      surface: "#282a36",
      primary: "#50fa7b",
      syntaxAccent: "#bd93f9",
      text: "#f8f8f2",
    },
  },
  {
    id: "github-dark",
    label: "GitHub Dark",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#010409",
      surface: "#0d1117",
      primary: "#3fb950",
      syntaxAccent: "#79c0ff",
      text: "#e6edf3",
    },
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#16161e",
      surface: "#1a1b26",
      primary: "#7aa2f7",
      syntaxAccent: "#bb9af7",
      text: "#c0caf5",
    },
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#181825",
      surface: "#1e1e2e",
      primary: "#a6e3a1",
      syntaxAccent: "#cba6f7",
      text: "#cdd6f4",
    },
  },
  {
    id: "nord",
    label: "Nord",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#242933",
      surface: "#2e3440",
      primary: "#88c0d0",
      syntaxAccent: "#81a1c1",
      text: "#eceff4",
    },
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    polarity: "dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#002b36",
      surface: "#073642",
      primary: "#3cc7bc",
      syntaxAccent: "#268bd2",
      text: "#fdf6e3",
    },
  },
  // Light themes (5)
  {
    id: "light",
    label: "Light",
    polarity: "light",
    isLight: true,
    isHighContrast: false,
    swatches: {
      canvas: "#f8fafc",
      surface: "#ffffff",
      primary: "#047857",
      syntaxAccent: "#0284c7",
      text: "#0f172a",
    },
  },
  {
    id: "high-contrast-light",
    label: "High-Contrast Light",
    polarity: "light",
    isLight: true,
    isHighContrast: true,
    swatches: {
      canvas: "#ffffff",
      surface: "#f8fafc",
      primary: "#065f46",
      syntaxAccent: "#0369a1",
      text: "#000000",
    },
  },
  {
    id: "github-light",
    label: "GitHub Light",
    polarity: "light",
    isLight: true,
    isHighContrast: false,
    swatches: {
      canvas: "#f6f8fa",
      surface: "#ffffff",
      primary: "#0969da",
      syntaxAccent: "#8250df",
      text: "#1f2328",
    },
  },
  {
    id: "catppuccin-latte",
    label: "Catppuccin Latte",
    polarity: "light",
    isLight: true,
    isHighContrast: false,
    swatches: {
      canvas: "#e6e9ef",
      surface: "#eff1f5",
      primary: "#1554d1",
      syntaxAccent: "#8839ef",
      text: "#2d3047",
    },
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    polarity: "light",
    isLight: true,
    isHighContrast: false,
    swatches: {
      canvas: "#fdf6e3",
      surface: "#eee8d5",
      primary: "#0f625a",
      syntaxAccent: "#268bd2",
      text: "#073642",
    },
  },
] as const;

export const DARK_THEMES = THEME_CATALOG.filter((t) => t.polarity === "dark");
export const LIGHT_THEMES = THEME_CATALOG.filter((t) => t.polarity === "light");

const LIGHT_THEME_SET = new Set<ResolvedThemeId>(LIGHT_THEMES.map((t) => t.id));

export function resolveThemeId(
  theme: ThemeId,
  systemScheme?: ThemePolarity
): ResolvedThemeId {
  if (theme !== "system") return theme;
  if (systemScheme) return systemScheme;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

export function getThemePolarity(
  theme: ThemeId,
  systemScheme?: ThemePolarity
): ThemePolarity {
  return LIGHT_THEME_SET.has(resolveThemeId(theme, systemScheme)) ? "light" : "dark";
}

export function getThemeMeta(theme: ThemeId, systemScheme?: ThemePolarity): ThemeMeta {
  const resolved = resolveThemeId(theme, systemScheme);
  return THEME_CATALOG.find((t) => t.id === resolved) ?? THEME_CATALOG[0]!;
}

export function getThemeDisplayLabel(
  theme: ThemeId,
  systemScheme?: ThemePolarity
): string {
  if (theme === "system") {
    return `System (${getThemeMeta(theme, systemScheme).label})`;
  }
  return getThemeMeta(theme, systemScheme).label;
}

export function toggleDarkLightTheme(
  currentTheme: ThemeId,
  systemScheme?: ThemePolarity
): ResolvedThemeId {
  return getThemePolarity(currentTheme, systemScheme) === "dark" ? "light" : "dark";
}

export function getMonacoThemeName(theme: ThemeId, systemScheme?: ThemePolarity): string {
  return `pairprep-${resolveThemeId(theme, systemScheme)}`;
}

export const MONACO_THEME_DEFINITIONS: Record<
  ResolvedThemeId,
  monaco.editor.IStandaloneThemeData
> = {
  dark: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "858592", fontStyle: "italic" },
      { token: "keyword", foreground: "34d399" },
      { token: "string", foreground: "fbbf24" },
      { token: "number", foreground: "38bdf8" },
      { token: "type", foreground: "a78bfa" },
    ],
    colors: {
      "editor.background": "#050507",
      "editor.foreground": "#f4f4f5",
      "editorLineNumber.foreground": "#7a7a86",
      "editorLineNumber.activeForeground": "#f4f4f5",
      "editor.selectionBackground": "#164e3d",
      "editor.lineHighlightBackground": "#121216",
      "editorCursor.foreground": "#10b981",
      "editorGutter.background": "#050507",
    },
  },
  "high-contrast-dark": {
    base: "hc-black",
    inherit: true,
    rules: [
      { token: "comment", foreground: "94a3b8", fontStyle: "italic" },
      { token: "keyword", foreground: "34d399", fontStyle: "bold" },
      { token: "string", foreground: "fde047" },
      { token: "number", foreground: "38bdf8" },
      { token: "type", foreground: "e879f9" },
    ],
    colors: {
      "editor.background": "#000000",
      "editor.foreground": "#ffffff",
      "editorLineNumber.foreground": "#cbd5e1",
      "editorLineNumber.activeForeground": "#ffffff",
      "editor.selectionBackground": "#065f46",
      "editor.lineHighlightBackground": "#1a1a1a",
      "editorCursor.foreground": "#34d399",
      "editorGutter.background": "#000000",
    },
  },
  "one-dark-pro": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8f98ab", fontStyle: "italic" },
      { token: "keyword", foreground: "c678dd" },
      { token: "string", foreground: "98c379" },
      { token: "number", foreground: "d19a66" },
      { token: "type", foreground: "e5c07b" },
    ],
    colors: {
      "editor.background": "#282c34",
      "editor.foreground": "#abb2bf",
      "editorLineNumber.foreground": "#8a94a8",
      "editorLineNumber.activeForeground": "#abb2bf",
      "editor.selectionBackground": "#3e4451",
      "editor.lineHighlightBackground": "#2c313c",
      "editorCursor.foreground": "#528bff",
      "editorGutter.background": "#282c34",
    },
  },
  dracula: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8e9ccb", fontStyle: "italic" },
      { token: "keyword", foreground: "ff79c6" },
      { token: "string", foreground: "f1fa8c" },
      { token: "number", foreground: "bd93f9" },
      { token: "type", foreground: "8be9fd" },
    ],
    colors: {
      "editor.background": "#282a36",
      "editor.foreground": "#f8f8f2",
      "editorLineNumber.foreground": "#8b99c9",
      "editorLineNumber.activeForeground": "#f8f8f2",
      "editor.selectionBackground": "#44475a",
      "editor.lineHighlightBackground": "#383b4c",
      "editorCursor.foreground": "#50fa7b",
      "editorGutter.background": "#282a36",
    },
  },
  "github-dark": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8b949e", fontStyle: "italic" },
      { token: "keyword", foreground: "ff7b72" },
      { token: "string", foreground: "a5d6ff" },
      { token: "number", foreground: "79c0ff" },
      { token: "type", foreground: "ffa657" },
    ],
    colors: {
      "editor.background": "#0d1117",
      "editor.foreground": "#e6edf3",
      "editorLineNumber.foreground": "#7d8590",
      "editorLineNumber.activeForeground": "#e6edf3",
      "editor.selectionBackground": "#1f6feb4d",
      "editor.lineHighlightBackground": "#161b22",
      "editorCursor.foreground": "#58a6ff",
      "editorGutter.background": "#0d1117",
    },
  },
  "tokyo-night": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "828cc2", fontStyle: "italic" },
      { token: "keyword", foreground: "bb9af7" },
      { token: "string", foreground: "9ece6a" },
      { token: "number", foreground: "ff9e64" },
      { token: "type", foreground: "7dcfff" },
    ],
    colors: {
      "editor.background": "#1a1b26",
      "editor.foreground": "#c0caf5",
      "editorLineNumber.foreground": "#7c86b8",
      "editorLineNumber.activeForeground": "#c0caf5",
      "editor.selectionBackground": "#283457",
      "editor.lineHighlightBackground": "#24283b",
      "editorCursor.foreground": "#7aa2f7",
      "editorGutter.background": "#1a1b26",
    },
  },
  "catppuccin-mocha": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8b8fa9", fontStyle: "italic" },
      { token: "keyword", foreground: "cba6f7" },
      { token: "string", foreground: "a6e3a1" },
      { token: "number", foreground: "fab387" },
      { token: "type", foreground: "f9e2af" },
    ],
    colors: {
      "editor.background": "#1e1e2e",
      "editor.foreground": "#cdd6f4",
      "editorLineNumber.foreground": "#878ba6",
      "editorLineNumber.activeForeground": "#cdd6f4",
      "editor.selectionBackground": "#45475a",
      "editor.lineHighlightBackground": "#31324480",
      "editorCursor.foreground": "#a6e3a1",
      "editorGutter.background": "#1e1e2e",
    },
  },
  nord: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "97a3bb", fontStyle: "italic" },
      { token: "keyword", foreground: "81a1c1" },
      { token: "string", foreground: "a3be8c" },
      { token: "number", foreground: "b48ead" },
      { token: "type", foreground: "8fbcbb" },
    ],
    colors: {
      "editor.background": "#2e3440",
      "editor.foreground": "#eceff4",
      "editorLineNumber.foreground": "#939fb7",
      "editorLineNumber.activeForeground": "#eceff4",
      "editor.selectionBackground": "#434c5e",
      "editor.lineHighlightBackground": "#3b4252",
      "editorCursor.foreground": "#88c0d0",
      "editorGutter.background": "#2e3440",
    },
  },
  "solarized-dark": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8ea1a6", fontStyle: "italic" },
      { token: "keyword", foreground: "859900" },
      { token: "string", foreground: "2aa198" },
      { token: "number", foreground: "d33682" },
      { token: "type", foreground: "268bd2" },
    ],
    colors: {
      "editor.background": "#073642",
      "editor.foreground": "#fdf6e3",
      "editorLineNumber.foreground": "#899ca1",
      "editorLineNumber.activeForeground": "#fdf6e3",
      "editor.selectionBackground": "#0d4655",
      "editor.lineHighlightBackground": "#0d4655",
      "editorCursor.foreground": "#3cc7bc",
      "editorGutter.background": "#073642",
    },
  },
  light: {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "64748b", fontStyle: "italic" },
      { token: "keyword", foreground: "047857" },
      { token: "string", foreground: "b45309" },
      { token: "number", foreground: "0369a1" },
      { token: "type", foreground: "6d28d9" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#0f172a",
      "editorLineNumber.foreground": "#64748b",
      "editorLineNumber.activeForeground": "#0f172a",
      "editor.selectionBackground": "#bfdbfe",
      "editor.lineHighlightBackground": "#f1f5f9",
      "editorCursor.foreground": "#047857",
      "editorGutter.background": "#ffffff",
    },
  },
  "high-contrast-light": {
    base: "hc-light",
    inherit: true,
    rules: [
      { token: "comment", foreground: "334155", fontStyle: "italic" },
      { token: "keyword", foreground: "065f46", fontStyle: "bold" },
      { token: "string", foreground: "92400e" },
      { token: "number", foreground: "075985" },
      { token: "type", foreground: "5b21b6" },
    ],
    colors: {
      "editor.background": "#f8fafc",
      "editor.foreground": "#000000",
      "editorLineNumber.foreground": "#1e293b",
      "editorLineNumber.activeForeground": "#000000",
      "editor.selectionBackground": "#93c5fd",
      "editor.lineHighlightBackground": "#e2e8f0",
      "editorCursor.foreground": "#065f46",
      "editorGutter.background": "#f8fafc",
    },
  },
  "github-light": {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "57606a", fontStyle: "italic" },
      { token: "keyword", foreground: "cf222e" },
      { token: "string", foreground: "0a3069" },
      { token: "number", foreground: "0550ae" },
      { token: "type", foreground: "8250df" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#1f2328",
      "editorLineNumber.foreground": "#57606a",
      "editorLineNumber.activeForeground": "#1f2328",
      "editor.selectionBackground": "#ddf4ff",
      "editor.lineHighlightBackground": "#f6f8fa",
      "editorCursor.foreground": "#0969da",
      "editorGutter.background": "#ffffff",
    },
  },
  "catppuccin-latte": {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "595c70", fontStyle: "italic" },
      { token: "keyword", foreground: "8839ef" },
      { token: "string", foreground: "28751e" },
      { token: "number", foreground: "9c5308" },
      { token: "type", foreground: "1554d1" },
    ],
    colors: {
      "editor.background": "#eff1f5",
      "editor.foreground": "#2d3047",
      "editorLineNumber.foreground": "#595c70",
      "editorLineNumber.activeForeground": "#2d3047",
      "editor.selectionBackground": "#ccd0da",
      "editor.lineHighlightBackground": "#e6e9ef",
      "editorCursor.foreground": "#1554d1",
      "editorGutter.background": "#eff1f5",
    },
  },
  "solarized-light": {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "485c63", fontStyle: "italic" },
      { token: "keyword", foreground: "6b7d00" },
      { token: "string", foreground: "0f625a" },
      { token: "number", foreground: "b02067" },
      { token: "type", foreground: "1c6ea8" },
    ],
    colors: {
      "editor.background": "#eee8d5",
      "editor.foreground": "#073642",
      "editorLineNumber.foreground": "#485c63",
      "editorLineNumber.activeForeground": "#073642",
      "editor.selectionBackground": "#d3cbb7",
      "editor.lineHighlightBackground": "#e4ddc8",
      "editorCursor.foreground": "#0f625a",
      "editorGutter.background": "#eee8d5",
    },
  },
};

let themesRegistered = false;

export function registerPairPrepMonacoThemes(monacoApi: typeof monaco): void {
  if (themesRegistered || typeof monacoApi?.editor?.defineTheme !== "function") {
    return;
  }
  for (const [id, definition] of Object.entries(MONACO_THEME_DEFINITIONS)) {
    monacoApi.editor.defineTheme(`pairprep-${id}`, definition);
  }
  themesRegistered = true;
}

export function applyThemeToDom(
  theme: ThemeId,
  suppressTransitions = true,
  systemScheme?: ThemePolarity
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolved = resolveThemeId(theme, systemScheme);
  const polarity = getThemePolarity(resolved, systemScheme);
  const current = root.getAttribute("data-theme");

  if (suppressTransitions && current && current !== resolved) {
    root.setAttribute("data-theme-switching", "true");
    // Force style flush so transitions stay disabled during swap
    void root.offsetHeight;
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
    ) {
      window.requestAnimationFrame(() => {
        root.removeAttribute("data-theme-switching");
      });
    } else {
      root.removeAttribute("data-theme-switching");
    }
  }

  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-polarity", polarity);
  root.style.colorScheme = polarity;
}
