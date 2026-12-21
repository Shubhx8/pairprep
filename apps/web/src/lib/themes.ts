import type * as monaco from "monaco-editor";
import type { ThemeId } from "@pairprep/shared";

export type ResolvedThemeId = Exclude<ThemeId, "system">;

export interface ThemeMeta {
  id: ResolvedThemeId;
  label: string;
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
  {
    id: "dark",
    label: "Dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#090d16",
      surface: "#0f172a",
      primary: "#10b981",
      syntaxAccent: "#38bdf8",
      text: "#f8fafc",
    },
  },
  {
    id: "light",
    label: "Light",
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
    id: "high-contrast-dark",
    label: "High-Contrast Dark",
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
    id: "high-contrast-light",
    label: "High-Contrast Light",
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
    id: "solarized-light",
    label: "Solarized Light",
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
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    isLight: false,
    isHighContrast: false,
    swatches: {
      canvas: "#002b36",
      surface: "#073642",
      primary: "#2aa198",
      syntaxAccent: "#268bd2",
      text: "#fdf6e3",
    },
  },
  {
    id: "dracula",
    label: "Dracula",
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
    id: "nord",
    label: "Nord",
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
] as const;

const LIGHT_THEME_SET = new Set<ResolvedThemeId>([
  "light",
  "high-contrast-light",
  "solarized-light",
]);

export function resolveThemeId(theme: ThemeId): ResolvedThemeId {
  if (theme !== "system") return theme;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

export function getMonacoThemeName(theme: ThemeId): string {
  return `pairprep-${resolveThemeId(theme)}`;
}

const MONACO_THEME_DEFINITIONS: Record<
  ResolvedThemeId,
  monaco.editor.IStandaloneThemeData
> = {
  dark: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "64748b", fontStyle: "italic" },
      { token: "keyword", foreground: "34d399" },
      { token: "string", foreground: "fbbf24" },
      { token: "number", foreground: "38bdf8" },
      { token: "type", foreground: "a78bfa" },
    ],
    colors: {
      "editor.background": "#0f172a",
      "editor.foreground": "#f8fafc",
      "editorLineNumber.foreground": "#64748b",
      "editorLineNumber.activeForeground": "#e2e8f0",
      "editor.selectionBackground": "#1e3a5f",
      "editor.lineHighlightBackground": "#1e293b80",
      "editorCursor.foreground": "#10b981",
      "editorGutter.background": "#0f172a",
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
      "editor.background": "#0a0a0a",
      "editor.foreground": "#ffffff",
      "editorLineNumber.foreground": "#cbd5e1",
      "editorLineNumber.activeForeground": "#ffffff",
      "editor.selectionBackground": "#065f46",
      "editor.lineHighlightBackground": "#1a1a1a",
      "editorCursor.foreground": "#34d399",
      "editorGutter.background": "#0a0a0a",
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
  "solarized-light": {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "657b83", fontStyle: "italic" },
      { token: "keyword", foreground: "859900" },
      { token: "string", foreground: "2aa198" },
      { token: "number", foreground: "d33682" },
      { token: "type", foreground: "268bd2" },
    ],
    colors: {
      "editor.background": "#eee8d5",
      "editor.foreground": "#073642",
      "editorLineNumber.foreground": "#586e75",
      "editorLineNumber.activeForeground": "#073642",
      "editor.selectionBackground": "#d3cbb7",
      "editor.lineHighlightBackground": "#e4ddc8",
      "editorCursor.foreground": "#0f625a",
      "editorGutter.background": "#eee8d5",
    },
  },
  "solarized-dark": {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "657b83", fontStyle: "italic" },
      { token: "keyword", foreground: "859900" },
      { token: "string", foreground: "2aa198" },
      { token: "number", foreground: "d33682" },
      { token: "type", foreground: "268bd2" },
    ],
    colors: {
      "editor.background": "#073642",
      "editor.foreground": "#fdf6e3",
      "editorLineNumber.foreground": "#839496",
      "editorLineNumber.activeForeground": "#fdf6e3",
      "editor.selectionBackground": "#0d4655",
      "editor.lineHighlightBackground": "#0d4655",
      "editorCursor.foreground": "#2aa198",
      "editorGutter.background": "#073642",
    },
  },
  dracula: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6272a4", fontStyle: "italic" },
      { token: "keyword", foreground: "ff79c6" },
      { token: "string", foreground: "f1fa8c" },
      { token: "number", foreground: "bd93f9" },
      { token: "type", foreground: "8be9fd" },
    ],
    colors: {
      "editor.background": "#282a36",
      "editor.foreground": "#f8f8f2",
      "editorLineNumber.foreground": "#6272a4",
      "editorLineNumber.activeForeground": "#f8f8f2",
      "editor.selectionBackground": "#44475a",
      "editor.lineHighlightBackground": "#383b4c",
      "editorCursor.foreground": "#50fa7b",
      "editorGutter.background": "#282a36",
    },
  },
  nord: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "616e88", fontStyle: "italic" },
      { token: "keyword", foreground: "81a1c1" },
      { token: "string", foreground: "a3be8c" },
      { token: "number", foreground: "b48ead" },
      { token: "type", foreground: "8fbcbb" },
    ],
    colors: {
      "editor.background": "#2e3440",
      "editor.foreground": "#eceff4",
      "editorLineNumber.foreground": "#616e88",
      "editorLineNumber.activeForeground": "#eceff4",
      "editor.selectionBackground": "#434c5e",
      "editor.lineHighlightBackground": "#3b4252",
      "editorCursor.foreground": "#88c0d0",
      "editorGutter.background": "#2e3440",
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

export function applyThemeToDom(theme: ThemeId, suppressTransitions = true): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolved = resolveThemeId(theme);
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
  root.style.colorScheme = LIGHT_THEME_SET.has(resolved) ? "light" : "dark";
}
