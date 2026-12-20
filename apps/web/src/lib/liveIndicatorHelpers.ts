export const NEUTRAL_AUTHOR_COLOR = "#8190a6";
export const NEUTRAL_AUTHOR_NAME = "Someone";
export const NEUTRAL_AUTHOR_INITIAL = "?";
export const LIVE_HIGHLIGHTS_STORAGE_KEY = "pairprep:live-highlights";

/**
 * Escapes characters for safe inclusion inside CSS `content: "..."` strings.
 * Neutralizes quotes, braces, newlines, and early </style> termination.
 */
export function escapeCssContent(str: string): string {
  return str
    .replace(/<\/style/gi, "<\\/style")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[{}]/g, "")
    .replace(/[\r\n\t]/g, " ");
}

/**
 * Converts a 6-digit hex color to an rgba() CSS string.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(129, 144, 166, ${alpha})`;
  }
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Returns a single display initial from a participant name using grapheme segmentation.
 */
export function getInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === NEUTRAL_AUTHOR_NAME) return NEUTRAL_AUTHOR_INITIAL;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next();
    if (!first.done && first.value.segment) {
      return first.value.segment.toUpperCase();
    }
  }
  return Array.from(trimmed)[0]?.toUpperCase() ?? NEUTRAL_AUTHOR_INITIAL;
}

/**
 * Formats active typing participant names per PRD LIVE-3:
 * - 0 -> ""
 * - 1 -> "Meera is typing"
 * - 2 -> "Meera and Rohan are typing"
 * - 3+ -> "Meera, Rohan and 1 other are typing" (or "N others")
 */
export function formatTypingLabel(names: readonly string[]): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      unique.push(trimmed);
    }
  }

  if (unique.length === 0) return "";
  if (unique.length === 1) return `${unique[0]} is typing`;
  if (unique.length === 2) return `${unique[0]} and ${unique[1]} are typing`;
  const remaining = unique.length - 2;
  return `${unique[0]}, ${unique[1]} and ${remaining} ${remaining === 1 ? "other" : "others"} are typing`;
}

/**
 * Loads the user's personal remote edit highlight preference from localStorage.
 * Defaults to true when unset or when localStorage is unavailable.
 */
export function loadHighlightsEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(LIVE_HIGHLIGHTS_STORAGE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Saves the user's personal remote edit highlight preference to localStorage.
 */
export function saveHighlightsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LIVE_HIGHLIGHTS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}
