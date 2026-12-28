import { useCallback, useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import {
  NEUTRAL_AUTHOR_COLOR_HEX,
  SYSTEM_ACTOR_ID,
  UNKNOWN_ACTOR_ID,
  computeContributionBreakdown,
  formatAuthorDisplayLabel,
  resolveAuthorInfo,
  type AuthorInfo,
  type AuthorJoinedPayload,
  type AuthorshipSegment,
  type ContributionBreakdown,
  type RoomAuthorshipResponse,
} from "@pairprep/shared/authorship";
import { getReadableForeground } from "@pairprep/shared";
import type { SupportedEditorLanguage } from "../components/CodeEditor.js";
import { escapeCssContent, hexToRgba } from "../lib/liveIndicatorHelpers.js";

const WALK_DEBOUNCE_MS = 120;
const REFETCH_COOLDOWN_MS = 2000;
const CARET_DEBOUNCE_MS = 50;

const LIGHT_THEME_SELECTORS = [
  '[data-theme="light"]',
  '[data-theme="high-contrast-light"]',
  '[data-theme="github-light"]',
  '[data-theme="catppuccin-latte"]',
  '[data-theme="solarized-light"]',
];

export interface ActiveAuthorReadout {
  actorId: string;
  label: string;
  color: string;
  initial: string;
  line: number;
  isMixed: boolean;
  isStarter: boolean;
}

export interface UseAuthorshipOptions {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  monacoApi: typeof monaco | null;
  doc: Y.Doc | null;
  roomSlug?: string | null;
  language: SupportedEditorLanguage;
  fieldName?: string;
  showAuthors: boolean;
  shareToken?: string | null;
  latestAuthorJoined?: AuthorJoinedPayload | null;
}

export interface UseAuthorshipResult {
  authors: AuthorInfo[];
  breakdown: ContributionBreakdown;
  activeAuthorReadout: ActiveAuthorReadout | null;
  isLoading: boolean;
  error: string | null;
}

interface InternalItem {
  id: { client: number };
  deleted: boolean;
  length: number;
  content?: { str?: unknown };
  right: InternalItem | null;
}

interface InternalYText {
  _start: InternalItem | null;
}

const EMPTY_BREAKDOWN: ContributionBreakdown = {
  totalChars: 0,
  totalLines: 0,
  entries: [],
  lineAuthors: [],
};

/**
 * Walks the non-deleted items in a `Y.Text` linked list and coalesces adjacent
 * characters belonging to the same verified `actorId` (via server `clientMap`).
 * Also reports any unmapped `clientId`s (excluding `SYSTEM_ACTOR_ID`).
 */
export function buildAuthorshipSegments(
  ytext: Y.Text,
  clientMap: ReadonlyMap<number, string>
): { segments: AuthorshipSegment[]; unknownClientIds: number[] } {
  const segments: AuthorshipSegment[] = [];
  const unknownSet = new Set<number>();
  let offset = 0;

  let item = (ytext as unknown as InternalYText)._start;
  while (item) {
    if (!item.deleted && typeof item.content?.str === "string" && item.length > 0) {
      const text = item.content.str;
      const clientId = item.id.client;
      const mapped = clientMap.get(clientId);
      let actorId: string;
      if (mapped !== undefined) {
        actorId = mapped;
      } else {
        unknownSet.add(clientId);
        actorId = UNKNOWN_ACTOR_ID;
      }

      const prev = segments[segments.length - 1];
      if (prev && prev.actorId === actorId) {
        prev.text += text;
        prev.length += text.length;
      } else {
        segments.push({
          actorId,
          startOffset: offset,
          length: text.length,
          text,
        });
      }
      offset += text.length;
    }
    item = item.right;
  }

  return { segments, unknownClientIds: [...unknownSet] };
}

/**
 * Binary-searches coalesced segments for the actor owning `offset`.
 * Runs in O(log N) so hover tooltips respond in < 1 ms (PRD ATTR-3 <= 200 ms).
 */
export function findSegmentAtOffset(
  segments: readonly AuthorshipSegment[],
  offset: number
): AuthorshipSegment | null {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid]!;
    if (offset < seg.startOffset) {
      hi = mid - 1;
    } else if (offset >= seg.startOffset + seg.length) {
      lo = mid + 1;
    } else {
      return seg;
    }
  }
  return null;
}

function sanitizeClassToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function buildAuthorStyleKey(color: string, initial: string): string {
  const colorToken = sanitizeClassToken(color.replace("#", ""));
  const initialToken =
    initial === "?"
      ? "q"
      : sanitizeClassToken(
          Array.from(initial)
            .map((ch) => ch.codePointAt(0)?.toString(16) ?? "x")
            .join("_")
        );
  return `${colorToken}-${initialToken}`;
}

function buildAuthorshipCss(
  styles: Map<
    string,
    {
      color: string;
      initial: string;
      isMixed: boolean;
      isStarter: boolean;
      role: "head" | "rail" | "mixed";
    }
  >
): string {
  const rules: string[] = [];
  styles.forEach((meta, key) => {
    if (!meta.isStarter) {
      // Subtle, crisp tints so syntax highlighting and Monaco selection/find stay sharp
      const darkTint = hexToRgba(meta.color, 0.08);
      const lightTint = hexToRgba(meta.color, 0.12);
      const lightSelectors = LIGHT_THEME_SELECTORS.map(
        (sel) => `${sel} .pairprep-attr-${key}`
      ).join(",\n");

      rules.push(`
.pairprep-attr-${key} {
  background-color: ${darkTint};
  border-radius: 2px;
}
${lightSelectors} {
  background-color: ${lightTint};
}
`);
    }

    const fg = getReadableForeground(meta.color);
    const escapedInitial = escapeCssContent(meta.initial);

    if (meta.role === "head") {
      rules.push(`
.pairprep-attr-glyph-${key} {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.pairprep-attr-glyph-${key}::after {
  content: "${escapedInitial}";
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  font-size: 8.5px;
  font-weight: 700;
  line-height: 1;
  font-family: var(--font-mono, monospace);
  background-color: ${meta.isStarter ? "transparent" : meta.color};
  color: ${meta.isStarter ? "var(--text-subtle, #8190a6)" : fg};
  ${meta.isStarter ? `border: 1px solid ${hexToRgba(meta.color, 0.45)};` : ""}
}
`);
    } else if (meta.role === "rail") {
      const railColor = meta.isStarter ? hexToRgba(meta.color, 0.28) : meta.color;
      rules.push(`
.pairprep-attr-glyph-${key} {
  display: flex;
  align-items: stretch;
  justify-content: center;
}
.pairprep-attr-glyph-${key}::after {
  content: "";
  display: block;
  width: 2px;
  height: 100%;
  border-radius: 1px;
  background-color: ${railColor};
}
`);
    } else {
      // Mixed-author line: crisp dashed vertical accent bar
      rules.push(`
.pairprep-attr-glyph-${key} {
  display: flex;
  align-items: stretch;
  justify-content: center;
}
.pairprep-attr-glyph-${key}::after {
  content: "";
  display: block;
  width: 0;
  height: 100%;
  border-left: 2px dashed ${meta.color};
}
`);
    }
  });
  return rules.join("\n");
}

function getApiBaseUrl(): string {
  if (typeof window === "undefined") return "";
  return "";
}

/**
 * Authorship attribution hook (PRD ATTR-1..ATTR-5, ATTR-7, ATTR-8).
 *
 * Strictly zero-cost when `showAuthors === false`: skips `Y.Text` linked-list walks,
 * clears decorations, disposes hover provider, and pauses refetches.
 */
export function useAuthorship(options: UseAuthorshipOptions): UseAuthorshipResult {
  const {
    editor,
    monacoApi,
    doc,
    roomSlug,
    language,
    fieldName = "code",
    showAuthors,
    shareToken = null,
    latestAuthorJoined = null,
  } = options;

  const [authors, setAuthors] = useState<AuthorInfo[]>([]);
  const [clientMapObj, setClientMapObj] = useState<Record<string, string>>({});
  const [breakdown, setBreakdown] = useState<ContributionBreakdown>(EMPTY_BREAKDOWN);
  const [activeAuthorReadout, setActiveAuthorReadout] =
    useState<ActiveAuthorReadout | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientMapRef = useRef<Map<number, string>>(new Map());
  const authorMapRef = useRef<Map<string, AuthorInfo>>(new Map());
  const segmentsRef = useRef<AuthorshipSegment[]>([]);
  const lineAuthorsRef = useRef<ContributionBreakdown["lineAuthors"]>([]);
  const attemptedUnknownRef = useRef<Set<number>>(new Set());
  const lastFetchAtRef = useRef(0);
  const decorCollectionRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(
    null
  );
  const styleElRef = useRef<HTMLStyleElement | null>(null);

  // Sync ref mirrors whenever state updates
  useEffect(() => {
    const cMap = new Map<number, string>();
    for (const [k, v] of Object.entries(clientMapObj)) {
      const parsed = Number(k);
      if (Number.isInteger(parsed) && parsed >= 0 && v) {
        cMap.set(parsed, v);
      }
    }
    clientMapRef.current = cMap;

    const aMap = new Map<string, AuthorInfo>();
    for (const a of authors) {
      aMap.set(a.actorId, a);
    }
    authorMapRef.current = aMap;
  }, [authors, clientMapObj]);

  const fetchAuthorship = useCallback(
    async (signal?: AbortSignal) => {
      if (!roomSlug) return;
      lastFetchAtRef.current = Date.now();
      setIsLoading(true);
      setError(null);
      try {
        const query = shareToken ? `?share=${encodeURIComponent(shareToken)}` : "";
        const res = await fetch(
          `${getApiBaseUrl()}/api/v1/rooms/${encodeURIComponent(roomSlug)}/authorship${query}`,
          {
            method: "GET",
            credentials: "include",
            headers: { Accept: "application/json" },
            signal,
          }
        );
        if (!res.ok) {
          throw new Error(`Failed to load authorship (${res.status})`);
        }
        const data = (await res.json()) as RoomAuthorshipResponse;
        if (signal?.aborted) return;
        setAuthors(Array.isArray(data.authors) ? data.authors : []);
        setClientMapObj(
          data.clientMap && typeof data.clientMap === "object" ? data.clientMap : {}
        );
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load authorship");
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [roomSlug, shareToken]
  );

  // Merge live Socket.IO `authorship:author_joined` pushes when enabled
  useEffect(() => {
    if (!showAuthors || !latestAuthorJoined) return;
    setClientMapObj((prev) => {
      const key = String(latestAuthorJoined.clientId);
      if (prev[key] === latestAuthorJoined.actorId) return prev;
      return { ...prev, [key]: latestAuthorJoined.actorId };
    });
    setAuthors((prev) => {
      if (prev.some((a) => a.actorId === latestAuthorJoined.actorId)) return prev;
      return [
        ...prev,
        {
          actorId: latestAuthorJoined.actorId,
          displayName: latestAuthorJoined.displayName,
          isGuest: latestAuthorJoined.isGuest,
          color: latestAuthorJoined.color,
          initial: latestAuthorJoined.initial,
        },
      ];
    });
  }, [showAuthors, latestAuthorJoined]);

  // Reset attempt tracking on room change
  useEffect(() => {
    attemptedUnknownRef.current.clear();
    lastFetchAtRef.current = 0;
  }, [roomSlug]);

  // Initial fetch strictly when `showAuthors === true`
  useEffect(() => {
    if (!showAuthors || !roomSlug) return;
    const controller = new AbortController();
    void fetchAuthorship(controller.signal);
    return () => {
      controller.abort();
    };
  }, [showAuthors, roomSlug, fetchAuthorship]);

  // Clear everything immediately when toggled off
  useEffect(() => {
    if (showAuthors) return;
    segmentsRef.current = [];
    lineAuthorsRef.current = [];
    setBreakdown(EMPTY_BREAKDOWN);
    setActiveAuthorReadout(null);
    decorCollectionRef.current?.clear();
    if (styleElRef.current) {
      styleElRef.current.textContent = "";
    }
  }, [showAuthors]);

  // Linked-list walk, Monaco decorations, gutter initials, and keyboard caret readout
  useEffect(() => {
    if (!showAuthors || !doc || !editor || !monacoApi) return;

    const model = editor.getModel();
    if (!model || model.isDisposed()) return;

    if (!styleElRef.current && typeof document !== "undefined") {
      const el = document.createElement("style");
      el.setAttribute("data-pairprep-authorship", "true");
      document.head.appendChild(el);
      styleElRef.current = el;
    }

    if (!decorCollectionRef.current) {
      decorCollectionRef.current = editor.createDecorationsCollection();
    }

    let disposed = false;
    let walkTimer: ReturnType<typeof setTimeout> | null = null;
    let caretTimer: ReturnType<typeof setTimeout> | null = null;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const ytext = doc.getText(fieldName);

    const resolveReadout = (lineNumber: number, column: number) => {
      if (disposed || model.isDisposed()) return;
      const offset = Math.max(0, model.getOffsetAt({ lineNumber, column }) - 0);
      const seg =
        findSegmentAtOffset(segmentsRef.current, offset) ??
        (offset > 0 ? findSegmentAtOffset(segmentsRef.current, offset - 1) : null);
      const lineMeta = lineAuthorsRef.current.find((l) => l.lineNumber === lineNumber);
      const actorId = seg?.actorId ?? lineMeta?.dominantActorId;
      if (!actorId || (lineMeta?.isBlank && !seg)) {
        setActiveAuthorReadout(null);
        return;
      }
      const info = resolveAuthorInfo(actorId, authorMapRef.current);
      const isStarter = actorId === SYSTEM_ACTOR_ID;
      setActiveAuthorReadout({
        actorId,
        label: isStarter ? "Starter" : formatAuthorDisplayLabel(info),
        color: isStarter ? NEUTRAL_AUTHOR_COLOR_HEX : info.color,
        initial: isStarter ? "S" : info.initial,
        line: lineNumber,
        isMixed: Boolean(lineMeta?.isMixed),
        isStarter,
      });
    };

    const runWalkAndDecorate = () => {
      walkTimer = null;
      if (disposed || model.isDisposed()) return;

      const { segments, unknownClientIds } = buildAuthorshipSegments(
        ytext,
        clientMapRef.current
      );
      segmentsRef.current = segments;

      // Fetch at most once per unknown human clientId (SYSTEM_ACTOR_ID is mapped -> 0 refetches)
      const freshUnknowns = unknownClientIds.filter(
        (cid) => !attemptedUnknownRef.current.has(cid)
      );
      if (freshUnknowns.length > 0 && roomSlug) {
        const elapsed = Date.now() - lastFetchAtRef.current;
        if (elapsed >= REFETCH_COOLDOWN_MS && !refetchTimer) {
          for (const cid of freshUnknowns) attemptedUnknownRef.current.add(cid);
          refetchTimer = setTimeout(() => {
            refetchTimer = null;
            if (!disposed) {
              void fetchAuthorship();
            }
          }, 150);
        }
      }

      const nextBreakdown = computeContributionBreakdown(
        segments,
        Array.from(authorMapRef.current.values())
      );
      lineAuthorsRef.current = nextBreakdown.lineAuthors;
      setBreakdown(nextBreakdown);

      // Build dynamic stylesheet + Monaco decorations (separate collection from live highlights)
      const styleMap = new Map<
        string,
        {
          color: string;
          initial: string;
          isMixed: boolean;
          isStarter: boolean;
          role: "head" | "rail" | "mixed";
        }
      >();
      const decorations: monaco.editor.IModelDeltaDecoration[] = [];

      for (const seg of segments) {
        if (seg.length <= 0) continue;
        const isStarter = seg.actorId === SYSTEM_ACTOR_ID;
        const info = resolveAuthorInfo(seg.actorId, authorMapRef.current);
        const startPos = model.getPositionAt(seg.startOffset);
        const endPos = model.getPositionAt(seg.startOffset + seg.length);
        const startLineMeta = lineAuthorsRef.current.find(
          (l) => l.lineNumber === startPos.lineNumber
        );
        const hoverLabel = isStarter
          ? "**Starter code**"
          : startLineMeta?.isMixed
            ? `**${formatAuthorDisplayLabel(info)}** · Mixed authors`
            : `**${formatAuthorDisplayLabel(info)}** · Line ${startPos.lineNumber}`;

        if (isStarter) {
          // Leave starter code completely untinted so human-written code pops immediately
          decorations.push({
            range: new monacoApi.Range(
              startPos.lineNumber,
              startPos.column,
              endPos.lineNumber,
              endPos.column
            ),
            options: {
              hoverMessage: { value: hoverLabel },
            },
          });
          continue;
        }

        const key = buildAuthorStyleKey(info.color, info.initial);
        if (!styleMap.has(key)) {
          styleMap.set(key, {
            color: info.color,
            initial: info.initial,
            isMixed: false,
            isStarter: false,
            role: "head",
          });
        }
        decorations.push({
          range: new monacoApi.Range(
            startPos.lineNumber,
            startPos.column,
            endPos.lineNumber,
            endPos.column
          ),
          options: {
            inlineClassName: `pairprep-attr-${key}`,
            hoverMessage: { value: hoverLabel },
          },
        });
      }

      // GitHub-Blame block-grouped gutters: badge on first line of contiguous block,
      // continuous 2px vertical accent rail on subsequent lines, dashed cue on mixed lines.
      let prevBlockKey: string | null = null;
      let prevLineNum = -1;
      for (const line of nextBreakdown.lineAuthors) {
        if (line.isBlank) {
          prevBlockKey = null;
          prevLineNum = line.lineNumber;
          continue;
        }
        const isStarter = line.isStarterOnly || line.dominantActorId === SYSTEM_ACTOR_ID;
        const info = resolveAuthorInfo(line.dominantActorId, authorMapRef.current);
        const blockKey = line.isMixed
          ? `mixed:${line.actorIds.join(",")}`
          : line.dominantActorId;
        const isBlockHead =
          line.isMixed ||
          blockKey !== prevBlockKey ||
          line.lineNumber !== prevLineNum + 1;

        const role: "head" | "rail" | "mixed" = line.isMixed
          ? "mixed"
          : isBlockHead
            ? "head"
            : "rail";
        const glyphKey = `${buildAuthorStyleKey(info.color, info.initial)}-${role}${isStarter ? "-sys" : ""}`;
        if (!styleMap.has(glyphKey)) {
          styleMap.set(glyphKey, {
            color: info.color,
            initial: isStarter ? "S" : info.initial,
            isMixed: line.isMixed,
            isStarter,
            role,
          });
        }

        const hoverLabel = isStarter
          ? "Starter code"
          : line.isMixed
            ? `${formatAuthorDisplayLabel(info)} · Mixed authors (${line.actorIds.length})`
            : `${formatAuthorDisplayLabel(info)} · Line ${line.lineNumber}`;

        decorations.push({
          range: new monacoApi.Range(line.lineNumber, 1, line.lineNumber, 1),
          options: {
            isWholeLine: false,
            glyphMarginClassName: `pairprep-attr-glyph-${glyphKey}`,
            glyphMarginHoverMessage: { value: hoverLabel },
          },
        });

        prevBlockKey = line.isMixed ? null : blockKey;
        prevLineNum = line.lineNumber;
      }

      if (styleElRef.current) {
        styleElRef.current.textContent = buildAuthorshipCss(styleMap);
      }
      decorCollectionRef.current?.set(decorations);

      const pos = editor.getPosition();
      if (pos) {
        resolveReadout(pos.lineNumber, pos.column);
      }
    };

    const scheduleWalk = () => {
      if (walkTimer !== null) return;
      walkTimer = setTimeout(runWalkAndDecorate, WALK_DEBOUNCE_MS);
    };

    // Synchronous HoverProvider (< 1 ms, well under ATTR-3 200 ms budget)
    const hoverDisposable = monacoApi.languages.registerHoverProvider(language, {
      provideHover(targetModel, position) {
        if (targetModel !== model || model.isDisposed()) return null;
        const offset = model.getOffsetAt(position);
        const seg =
          findSegmentAtOffset(segmentsRef.current, offset) ??
          (offset > 0 ? findSegmentAtOffset(segmentsRef.current, offset - 1) : null);
        if (!seg) return null;
        const info = resolveAuthorInfo(seg.actorId, authorMapRef.current);
        const lineMeta = lineAuthorsRef.current.find(
          (l) => l.lineNumber === position.lineNumber
        );
        const startPos = model.getPositionAt(seg.startOffset);
        const endPos = model.getPositionAt(seg.startOffset + seg.length);
        const isStarter = seg.actorId === SYSTEM_ACTOR_ID;
        const label = isStarter ? "Starter code" : formatAuthorDisplayLabel(info);
        const content = isStarter
          ? `**${label}**`
          : lineMeta?.isMixed
            ? `**${label}** · Mixed authors`
            : `**${label}** · Line ${position.lineNumber}`;
        return {
          range: new monacoApi.Range(
            startPos.lineNumber,
            startPos.column,
            endPos.lineNumber,
            endPos.column
          ),
          contents: [{ value: content }],
        };
      },
    });

    // Keyboard caret-move readout (debounced 50 ms)
    const cursorDisposable = editor.onDidChangeCursorPosition((e) => {
      if (caretTimer) clearTimeout(caretTimer);
      caretTimer = setTimeout(() => {
        caretTimer = null;
        resolveReadout(e.position.lineNumber, e.position.column);
      }, CARET_DEBOUNCE_MS);
    });

    // Initial pass + observe future Yjs edits
    runWalkAndDecorate();
    ytext.observe(scheduleWalk);

    return () => {
      disposed = true;
      ytext.unobserve(scheduleWalk);
      hoverDisposable.dispose();
      cursorDisposable.dispose();
      if (walkTimer) clearTimeout(walkTimer);
      if (caretTimer) clearTimeout(caretTimer);
      if (refetchTimer) clearTimeout(refetchTimer);
    };
  }, [
    showAuthors,
    doc,
    editor,
    monacoApi,
    language,
    fieldName,
    roomSlug,
    authors,
    clientMapObj,
    fetchAuthorship,
  ]);

  // Cleanup injected <style> & decoration collection on unmount
  useEffect(() => {
    return () => {
      decorCollectionRef.current?.clear();
      decorCollectionRef.current = null;
      if (styleElRef.current) {
        styleElRef.current.remove();
        styleElRef.current = null;
      }
    };
  }, []);

  return {
    authors,
    breakdown,
    activeAuthorReadout,
    isLoading,
    error,
  };
}
