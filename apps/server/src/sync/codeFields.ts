import type * as Y from "yjs";
import {
  SUPPORTED_CODE_LANGUAGES,
  ROOM_CONFIG_MAP_NAME,
  LEGACY_CODE_TEXT_FIELD,
  LEGACY_MONACO_TEXT_FIELD,
  buildCodeFieldName,
  hasAnyScopedCodeField,
  resolveActiveCodeFieldName,
  type SupportedCodeLanguage,
} from "@pairprep/shared/replay";

export {
  SUPPORTED_CODE_LANGUAGES,
  ROOM_CONFIG_MAP_NAME,
  LEGACY_CODE_TEXT_FIELD,
  LEGACY_MONACO_TEXT_FIELD,
  buildCodeFieldName,
  hasAnyScopedCodeField,
  resolveActiveCodeFieldName,
  type SupportedCodeLanguage,
};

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
