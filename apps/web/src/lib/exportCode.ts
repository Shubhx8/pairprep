import type { SupportedEditorLanguage } from "../components/CodeEditor.js";

export const LANGUAGE_EXTENSIONS: Record<SupportedEditorLanguage, string> = {
  python: "py",
  cpp: "cpp",
  javascript: "js",
};

const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/**
 * Builds a safe, cross-platform download filename from the room title and language.
 */
export function buildExportFilename(
  roomTitle: string,
  language: SupportedEditorLanguage
): string {
  const ext = LANGUAGE_EXTENSIONS[language] ?? "txt";
  const cleaned = roomTitle
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);

  let base = cleaned || "pairprep-code";
  if (WINDOWS_RESERVED_NAMES.has(base.toLowerCase())) {
    base = `${base}-code`;
  }

  return `${base}.${ext}`;
}

/**
 * Triggers a browser file download of the current editor code.
 * Defers ObjectURL revocation to avoid racing browser download stream reads.
 */
export function downloadCodeFile(
  code: string,
  roomTitle: string,
  language: SupportedEditorLanguage
): string {
  const filename = buildExportFilename(roomTitle, language);
  const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);

  return filename;
}
