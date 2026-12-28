import { useEffect, type FC } from "react";
import type * as Y from "yjs";
import type * as monaco from "monaco-editor";
import type { AuthorJoinedPayload } from "@pairprep/shared/authorship";
import type { SupportedEditorLanguage } from "../CodeEditor.js";
import { useAuthorship, type ActiveAuthorReadout } from "../../hooks/useAuthorship.js";
import { AuthorshipLegend } from "./AuthorshipLegend.js";

export interface AuthorshipLayerProps {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  monacoApi: typeof monaco | null;
  doc: Y.Doc | null;
  roomSlug?: string | null;
  language: SupportedEditorLanguage;
  fieldName?: string;
  latestAuthorJoined?: AuthorJoinedPayload | null;
  onActiveAuthorChange?: (readout: ActiveAuthorReadout | null) => void;
}

/**
 * Lazy-loaded authorship bundle boundary.
 * Mounted ONLY when `showAuthors === true` so `useAuthorship`,
 * `@pairprep/shared/authorship`, and `AuthorshipLegend` add 0 B to the
 * default Room Non-Editor JS bundle.
 */
export const AuthorshipLayer: FC<AuthorshipLayerProps> = ({
  editor,
  monacoApi,
  doc,
  roomSlug = null,
  language,
  fieldName = "code",
  latestAuthorJoined = null,
  onActiveAuthorChange,
}) => {
  const authorship = useAuthorship({
    editor,
    monacoApi,
    doc,
    roomSlug,
    language,
    fieldName,
    showAuthors: true,
    latestAuthorJoined,
  });

  useEffect(() => {
    onActiveAuthorChange?.(authorship.activeAuthorReadout);
  }, [authorship.activeAuthorReadout, onActiveAuthorChange]);

  useEffect(() => {
    return () => {
      onActiveAuthorChange?.(null);
    };
  }, [onActiveAuthorChange]);

  return (
    <AuthorshipLegend
      authors={authorship.authors}
      breakdown={authorship.breakdown}
      isLoading={authorship.isLoading}
      error={authorship.error}
    />
  );
};

export default AuthorshipLayer;
