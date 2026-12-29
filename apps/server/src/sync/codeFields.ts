import type * as Y from "yjs";

export const SUPPORTED_CODE_LANGUAGES = ["python", "cpp", "javascript"] as const;
export type SupportedCodeLanguage = (typeof SUPPORTED_CODE_LANGUAGES)[number];

export const ROOM_CONFIG_MAP_NAME = "roomConfig";
export const LEGACY_CODE_TEXT_FIELD = "code";
export const LEGACY_MONACO_TEXT_FIELD = "monaco";

/**
 * Deterministic Y.Text root field name scoped by problem and language so each
 * language preserves its own independent CRDT history and true ATTR-1 clientIDs.
 */
export function buildCodeFieldName(
  problemId: string | null | undefined,
  language: string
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

/**
 * Reads the cosmetic `systemClientIds` hint stored in `roomConfig` when the server
 * seeds starter code. NEVER used for ATTR-1 security/authorship (which relies
 * strictly on the server-authoritative `client_map` collection).
 */
export function getSystemClientIdsFromDoc(doc: Y.Doc): number[] {
  if (!doc.share.has(ROOM_CONFIG_MAP_NAME)) return [];
  const raw = doc.getMap(ROOM_CONFIG_MAP_NAME).get("systemClientIds");
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

export function recordSystemClientIdInDoc(doc: Y.Doc, clientId: number): void {
  const configMap = doc.getMap(ROOM_CONFIG_MAP_NAME);
  const existing = getSystemClientIdsFromDoc(doc);
  if (!existing.includes(clientId)) {
    configMap.set("systemClientIds", [...existing, clientId]);
  }
}

/**
 * Resolves the active Y.Text field for a room document, preserving 100% backward
 * compatibility with legacy rooms that only store `doc.getText("code")` or `"monaco"`.
 */
export function resolveActiveCodeFieldName(
  doc: Y.Doc,
  problemId?: string | null,
  language?: string | null
): string {
  const configMap = doc.share.has(ROOM_CONFIG_MAP_NAME)
    ? doc.getMap(ROOM_CONFIG_MAP_NAME)
    : null;

  const effectiveProblemId =
    problemId !== undefined
      ? problemId
      : typeof configMap?.get("activeProblemId") === "string"
        ? (configMap.get("activeProblemId") as string)
        : null;

  const effectiveLanguage =
    typeof language === "string" && language.trim().length > 0
      ? language.trim()
      : typeof configMap?.get("language") === "string"
        ? (configMap.get("language") as string)
        : null;

  if (effectiveLanguage) {
    const scoped = buildCodeFieldName(effectiveProblemId, effectiveLanguage);
    if (doc.share.has(scoped)) {
      return scoped;
    }

    if (doc.share.has(LEGACY_CODE_TEXT_FIELD)) {
      const legacyCodeLang = configMap?.get("legacyCodeLang");
      if (typeof legacyCodeLang === "string") {
        if (legacyCodeLang === effectiveLanguage) {
          return LEGACY_CODE_TEXT_FIELD;
        }
        return scoped;
      }
      if (!hasAnyScopedCodeField(doc, effectiveProblemId)) {
        return LEGACY_CODE_TEXT_FIELD;
      }
      return scoped;
    }

    if (doc.share.has(LEGACY_MONACO_TEXT_FIELD)) {
      return LEGACY_MONACO_TEXT_FIELD;
    }

    return scoped;
  }

  // Fallback when language is unknown (e.g. generic snapshot helper call)
  for (const lang of SUPPORTED_CODE_LANGUAGES) {
    const scoped = buildCodeFieldName(effectiveProblemId, lang);
    if (doc.share.has(scoped)) return scoped;
  }
  if (doc.share.has(LEGACY_CODE_TEXT_FIELD)) return LEGACY_CODE_TEXT_FIELD;
  if (doc.share.has(LEGACY_MONACO_TEXT_FIELD)) return LEGACY_MONACO_TEXT_FIELD;
  return LEGACY_CODE_TEXT_FIELD;
}

/**
 * Seeds all 3 language starter Y.Text buffers for the given problem using the
 * caller's server Y.Doc (whose clientID is registered as SYSTEM_ACTOR_ID).
 */
export function seedAllProblemStarterBuffers(
  doc: Y.Doc,
  problemId: string | null,
  starterCode: Partial<Record<SupportedCodeLanguage, string>> | null | undefined,
  activeLanguage: string
): void {
  const configMap = doc.getMap(ROOM_CONFIG_MAP_NAME);
  for (const lang of SUPPORTED_CODE_LANGUAGES) {
    const fieldName = buildCodeFieldName(problemId, lang);
    const nextStarter = typeof starterCode?.[lang] === "string" ? starterCode[lang]! : "";
    const ytext = doc.getText(fieldName);
    if (ytext.length > 0) {
      ytext.delete(0, ytext.length);
    }
    if (nextStarter.length > 0) {
      ytext.insert(0, nextStarter);
    }
  }
  configMap.set("language", activeLanguage);
  if (problemId) {
    configMap.set("activeProblemId", problemId);
  } else {
    configMap.delete("activeProblemId");
  }
  configMap.delete("legacyCodeLang");
  recordSystemClientIdInDoc(doc, doc.clientID);
}
