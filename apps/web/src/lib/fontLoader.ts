import type { FontFamily, LineSpacing } from "@pairprep/shared";

export interface FontMeta {
  id: FontFamily;
  label: string;
  cssFamily: string;
  specimen: string;
}

export const FONT_CATALOG: readonly FontMeta[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    cssFamily:
      '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "fn(x) => x != 0",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    cssFamily:
      '"Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "a === b && c <= d",
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    cssFamily:
      '"Source Code Pro", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "let n = arr.len()",
  },
  {
    id: "cascadia-code",
    label: "Cascadia Code",
    cssFamily:
      '"Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "x -> y != null",
  },
  {
    id: "roboto-mono",
    label: "Roboto Mono",
    cssFamily:
      '"Roboto Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "for i in 0..n",
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    cssFamily:
      '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    specimen: "return idx >= 0",
  },
  {
    id: "system",
    label: "System Monospace",
    cssFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    specimen: "0123456789 {}",
  },
] as const;

export const LINE_SPACING_MULTIPLIER: Record<LineSpacing, number> = {
  compact: 1.15,
  normal: 1.36,
  relaxed: 1.72,
};

export function computeEditorLineHeight(
  fontSize: number,
  lineSpacing: LineSpacing
): number {
  return Math.round(fontSize * (LINE_SPACING_MULTIPLIER[lineSpacing] ?? 1.5));
}

export function getFontStack(fontFamily: FontFamily): string {
  return (
    FONT_CATALOG.find((item) => item.id === fontFamily)?.cssFamily ??
    FONT_CATALOG[0]!.cssFamily
  );
}

const loadedFonts = new Set<FontFamily>(["system"]);

/**
 * Dynamically imports ONLY the requested self-hosted font package CSS so unselected
 * webfonts are never downloaded over the network.
 */
export async function loadEditorFont(fontFamily: FontFamily): Promise<void> {
  if (fontFamily === "system") return;
  if (!loadedFonts.has(fontFamily)) {
    switch (fontFamily) {
      case "jetbrains-mono":
        await Promise.all([
          import("@fontsource/jetbrains-mono/latin-400.css"),
          import("@fontsource/jetbrains-mono/latin-500.css"),
        ]);
        break;
      case "fira-code":
        await Promise.all([
          import("@fontsource/fira-code/latin-400.css"),
          import("@fontsource/fira-code/latin-500.css"),
        ]);
        break;
      case "source-code-pro":
        await Promise.all([
          import("@fontsource/source-code-pro/latin-400.css"),
          import("@fontsource/source-code-pro/latin-500.css"),
        ]);
        break;
      case "cascadia-code":
        await Promise.all([
          import("@fontsource/cascadia-code/latin-400.css"),
          import("@fontsource/cascadia-code/latin-500.css"),
        ]);
        break;
      case "roboto-mono":
        await Promise.all([
          import("@fontsource/roboto-mono/latin-400.css"),
          import("@fontsource/roboto-mono/latin-500.css"),
        ]);
        break;
      case "ibm-plex-mono":
        await Promise.all([
          import("@fontsource/ibm-plex-mono/latin-400.css"),
          import("@fontsource/ibm-plex-mono/latin-500.css"),
        ]);
        break;
    }
    loadedFonts.add(fontFamily);
  }

  if (typeof document !== "undefined" && document.fonts) {
    const meta = FONT_CATALOG.find((item) => item.id === fontFamily);
    if (meta && typeof document.fonts.load === "function") {
      try {
        await Promise.allSettled([
          document.fonts.load(`400 14px "${meta.label}"`),
          document.fonts.load(`500 14px "${meta.label}"`),
        ]);
      } catch {
        // Ignore font load errors in headless/jsdom environments
      }
    }
    if (document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch {
        // Ignore font readiness errors in headless/jsdom environments
      }
    }
  }
}
