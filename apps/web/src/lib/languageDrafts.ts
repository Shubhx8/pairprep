import type * as Y from "yjs";
import type { ProblemStarterCode } from "@pairprep/shared/problems";
import type { SupportedEditorLanguage } from "../components/CodeEditor.js";

export const LANGUAGE_DRAFTS_MAP_NAME = "languageDrafts";
export const ROOM_CONFIG_MAP_NAME = "roomConfig";
export const CODE_TEXT_FIELD_NAME = "code";
export const LANGUAGE_SWITCH_ORIGIN = "local:language_switch";

/**
 * Normalize line endings and strip trailing whitespace for starter-code equality checks
 * so untouched starter stubs (e.g., with a trailing newline or CRLF) aren't saved as drafts.
 */
export function normalizeCodeForCompare(value: string): string {
  return value.replace(/\r\n/g, "\n").trimEnd();
}

export function buildLanguageDraftKey(
  problemId: string | null | undefined,
  language: SupportedEditorLanguage
): string {
  return `${problemId ?? "freeform"}:${language}`;
}

export function resolveStarterCode(
  starterCode: Partial<ProblemStarterCode> | null | undefined,
  language: SupportedEditorLanguage
): string {
  const value = starterCode?.[language];
  return typeof value === "string" ? value : "";
}

export interface SwapLanguageCodeOptions {
  doc: Y.Doc;
  prevLang: SupportedEditorLanguage;
  nextLang: SupportedEditorLanguage;
  problemId?: string | null;
  starterCode?: Partial<ProblemStarterCode> | null;
}

/**
 * Atomically persist the current language's user draft (when non-empty and modified from
 * its starter template), load the target language's saved draft or starter template into
 * `Y.Text("code")`, and update `Y.Map("roomConfig").language` in ONE `doc.transact(...)`.
 *
 * Remote peers ONLY observe `roomConfig` for language state and rely on Yjs CRDT sync to
 * receive the single writer's atomic text swap (zero duplication).
 */
export function swapLanguageCodeInDoc({
  doc,
  prevLang,
  nextLang,
  problemId = null,
  starterCode = null,
}: SwapLanguageCodeOptions): { nextText: string; savedPrevDraft: boolean } {
  if (prevLang === nextLang) {
    return {
      nextText: doc.getText(CODE_TEXT_FIELD_NAME).toString(),
      savedPrevDraft: false,
    };
  }

  let nextText = "";
  let savedPrevDraft = false;

  doc.transact(() => {
    const configMap = doc.getMap(ROOM_CONFIG_MAP_NAME);

    // If a problem is attached but starterCode hasn't loaded yet, switch language metadata
    // only so we never misclassify an untouched starter stub as a custom draft or wipe it.
    if (problemId && !starterCode) {
      configMap.set("language", nextLang);
      nextText = doc.getText(CODE_TEXT_FIELD_NAME).toString();
      return;
    }

    const draftsMap = doc.getMap<string>(LANGUAGE_DRAFTS_MAP_NAME);
    const yText = doc.getText(CODE_TEXT_FIELD_NAME);
    const currentText = yText.toString();

    const prevKey = buildLanguageDraftKey(problemId, prevLang);
    const nextKey = buildLanguageDraftKey(problemId, nextLang);
    const prevStarter = resolveStarterCode(starterCode, prevLang);
    const nextStarter = resolveStarterCode(starterCode, nextLang);

    const hasUserDraft =
      currentText.trim().length > 0 &&
      normalizeCodeForCompare(currentText) !== normalizeCodeForCompare(prevStarter);

    if (hasUserDraft) {
      draftsMap.set(prevKey, currentText);
      savedPrevDraft = true;
    } else {
      draftsMap.delete(prevKey);
    }

    const savedNextDraft = draftsMap.get(nextKey);
    nextText = typeof savedNextDraft === "string" ? savedNextDraft : nextStarter;

    if (currentText !== nextText) {
      if (yText.length > 0) {
        yText.delete(0, yText.length);
      }
      if (nextText.length > 0) {
        yText.insert(0, nextText);
      }
    }

    configMap.set("language", nextLang);
  }, LANGUAGE_SWITCH_ORIGIN);

  return { nextText, savedPrevDraft };
}
