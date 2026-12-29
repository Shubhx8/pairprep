import type * as Y from "yjs";
import type { ProblemStarterCode } from "@pairprep/shared/problems";
import type { SupportedEditorLanguage } from "../components/CodeEditor.js";

export const SUPPORTED_CODE_LANGUAGES: readonly SupportedEditorLanguage[] = [
  "python",
  "cpp",
  "javascript",
];
export const LANGUAGE_DRAFTS_MAP_NAME = "languageDrafts";
export const ROOM_CONFIG_MAP_NAME = "roomConfig";
export const CODE_TEXT_FIELD_NAME = "code";
export const LEGACY_MONACO_TEXT_FIELD_NAME = "monaco";
export const LANGUAGE_SWITCH_ORIGIN = "local:language_switch";

/**
 * Normalize line endings and strip trailing whitespace for starter-code equality checks.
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

/**
 * Deterministic Y.Text root field name scoped by problem and language so each
 * language preserves its own independent CRDT history and true ATTR-1 clientIDs.
 */
export function buildCodeFieldName(
  problemId: string | null | undefined,
  language: SupportedEditorLanguage
): string {
  const scope =
    typeof problemId === "string" && problemId.trim().length > 0
      ? problemId.trim()
      : "freeform";
  return `code:${scope}:${language}`;
}

export function hasAnyScopedCodeField(
  doc: Y.Doc,
  problemId: string | null | undefined
): boolean {
  return SUPPORTED_CODE_LANGUAGES.some((lang) =>
    doc.share.has(buildCodeFieldName(problemId, lang))
  );
}

export function resolveStarterCode(
  starterCode: Partial<ProblemStarterCode> | null | undefined,
  language: SupportedEditorLanguage
): string {
  const value = starterCode?.[language];
  return typeof value === "string" ? value : "";
}

/**
 * Resolves the active Y.Text field for `(problemId, language)`, keeping full
 * backward compatibility with legacy rooms that only store `doc.getText("code")`
 * or `"monaco"`.
 */
export function resolveActiveCodeFieldName(
  doc: Y.Doc | null | undefined,
  problemId: string | null | undefined,
  language: SupportedEditorLanguage
): string {
  const scoped = buildCodeFieldName(problemId, language);
  if (!doc) return scoped;
  if (doc.share.has(scoped)) return scoped;

  if (doc.share.has(CODE_TEXT_FIELD_NAME)) {
    const configMap = doc.share.has(ROOM_CONFIG_MAP_NAME)
      ? doc.getMap(ROOM_CONFIG_MAP_NAME)
      : null;
    const legacyCodeLang = configMap?.get("legacyCodeLang");
    if (typeof legacyCodeLang === "string") {
      return legacyCodeLang === language ? CODE_TEXT_FIELD_NAME : scoped;
    }
    if (!hasAnyScopedCodeField(doc, problemId)) {
      return CODE_TEXT_FIELD_NAME;
    }
    return scoped;
  }

  if (doc.share.has(LEGACY_MONACO_TEXT_FIELD_NAME)) {
    return LEGACY_MONACO_TEXT_FIELD_NAME;
  }

  return scoped;
}

/**
 * Reads the code text for the currently active `(problemId, language)` buffer.
 */
export function readActiveDocCode(
  doc: Y.Doc | null | undefined,
  problemId: string | null | undefined,
  language: SupportedEditorLanguage
): string {
  if (!doc) return "";
  const fieldName = resolveActiveCodeFieldName(doc, problemId, language);
  if (!doc.share.has(fieldName)) return "";
  return doc.getText(fieldName).toString();
}

export interface SwitchLanguageInDocOptions {
  doc: Y.Doc;
  prevLang: SupportedEditorLanguage;
  nextLang: SupportedEditorLanguage;
  problemId?: string | null;
}

/**
 * Non-destructively switches the room's shared active language by updating only
 * `Y.Map("roomConfig").language` (and recording `legacyCodeLang` once if leaving
 * a legacy single-buffer `"code"` room). Zero delete/insert on any `Y.Text` so
 * server `SYSTEM_ACTOR_ID` starter attribution and multi-peer edits stay intact!
 */
export function switchLanguageInDoc({
  doc,
  prevLang,
  nextLang,
  problemId = null,
}: SwitchLanguageInDocOptions): { nextFieldName: string } {
  if (prevLang === nextLang) {
    return { nextFieldName: resolveActiveCodeFieldName(doc, problemId, nextLang) };
  }

  doc.transact(() => {
    const configMap = doc.getMap(ROOM_CONFIG_MAP_NAME);
    if (
      doc.share.has(CODE_TEXT_FIELD_NAME) &&
      !hasAnyScopedCodeField(doc, problemId) &&
      typeof configMap.get("legacyCodeLang") !== "string"
    ) {
      configMap.set("legacyCodeLang", prevLang);
    }
    configMap.set("language", nextLang);
  }, LANGUAGE_SWITCH_ORIGIN);

  return { nextFieldName: resolveActiveCodeFieldName(doc, problemId, nextLang) };
}
