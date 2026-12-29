import { useEffect, useRef, useState, useCallback } from "react";
import * as Y from "yjs";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { MonacoBinding } from "y-monaco";
import { PARTICIPANT_PALETTE, getReadableForeground } from "@pairprep/shared";
import {
  NEUTRAL_AUTHOR_COLOR,
  NEUTRAL_AUTHOR_INITIAL,
  NEUTRAL_AUTHOR_NAME,
  escapeCssContent,
  getInitial,
  hexToRgba,
} from "../lib/liveIndicatorHelpers.js";

export const HIGHLIGHT_DURATION_MS = 2000;
export const GUTTER_DURATION_MS = 3000;
export const TYPING_DURATION_MS = 2000;
export const ANNOUNCE_COOLDOWN_MS = 5000;
export const BULK_LINE_THRESHOLD = 20;
export const BULK_NOTICE_DURATION_MS = 8000;
export const MAX_HIGHLIGHT_ENTRIES = 100;
export const MAX_GUTTER_LINES = 50;

export interface TypingUserInfo {
  clientId: number;
  memberId?: string;
  name: string;
  color: string;
}

export interface OffscreenCueInfo {
  direction: "above" | "below";
  authorName: string;
  authorColor: string;
  authorInitial: string;
  line: number;
}

export interface BulkEditNoticeInfo {
  id: string;
  authorName: string;
  authorColor: string;
  authorInitial: string;
  lineCount: number;
  startLine: number;
}

export interface UseLiveChangeIndicatorsOptions {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  doc: Y.Doc | null;
  provider: HocuspocusProvider | null;
  binding: MonacoBinding | null;
  isSynced: boolean;
  fieldName?: string;
  highlightsEnabled: boolean;
  suppressBackgroundFill?: boolean;
}

export interface UseLiveChangeIndicatorsResult {
  typingUsers: TypingUserInfo[];
  topCue: OffscreenCueInfo | null;
  bottomCue: OffscreenCueInfo | null;
  bulkNotice: BulkEditNoticeInfo | null;
  announcement: string;
  reducedMotion: boolean;
  jumpToLine: (line: number) => void;
  dismissBulkNotice: () => void;
}

interface AuthorMeta {
  clientId: number;
  name: string;
  color: string;
  initial: string;
  isFallback: boolean;
}

interface PendingInsertIntent {
  postOffset: number;
  length: number;
  text: string;
  clientId: number | null;
}

interface ScrollSnapshot {
  topVisibleLine: number;
  prevScrollTop: number;
  preAnchorTop: number;
  preLineOffsets: Array<{ offset: number; lineDelta: number }>;
}

interface ActiveHighlightEntry {
  id: number;
  collection: monaco.editor.IEditorDecorationsCollection;
  expiresAt: number;
  startLine: number;
  endLine: number;
  author: AuthorMeta;
}

interface ActiveGutterEntry {
  lineNumber: number;
  collection: monaco.editor.IEditorDecorationsCollection;
  expiresAt: number;
  author: AuthorMeta;
}

interface ActivityRecord {
  line: number;
  expiresAt: number;
  author: AuthorMeta;
}

interface TypingSeenState {
  seenLastEditAt: number | undefined;
  lastEditLocalMs: number | null;
}

function sanitizeClassToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function countInsertedLines(text: string): number {
  if (!text) return 0;
  const newlines = (text.match(/\n/g) ?? []).length;
  if (newlines === 0) return 1;
  return text.endsWith("\n") ? newlines : newlines + 1;
}

function countNewlines(text: string): number {
  return (text.match(/\n/g) ?? []).length;
}

function resolveAuthor(
  clientId: number | null,
  awareness: HocuspocusProvider["awareness"] | null | undefined
): AuthorMeta {
  if (clientId === null || !awareness) {
    return {
      clientId: clientId ?? -1,
      name: NEUTRAL_AUTHOR_NAME,
      color: NEUTRAL_AUTHOR_COLOR,
      initial: NEUTRAL_AUTHOR_INITIAL,
      isFallback: true,
    };
  }

  const state = awareness.getStates().get(clientId);
  if (!state) {
    return {
      clientId,
      name: NEUTRAL_AUTHOR_NAME,
      color: NEUTRAL_AUTHOR_COLOR,
      initial: NEUTRAL_AUTHOR_INITIAL,
      isFallback: true,
    };
  }

  const user = state["user"] as { name?: unknown; color?: unknown } | undefined;
  const name =
    typeof user?.name === "string" && user.name.trim().length > 0
      ? user.name.trim()
      : NEUTRAL_AUTHOR_NAME;
  const isFallback = name === NEUTRAL_AUTHOR_NAME;
  const color =
    typeof user?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(user.color)
      ? user.color
      : isFallback
        ? NEUTRAL_AUTHOR_COLOR
        : (PARTICIPANT_PALETTE[Math.abs(clientId) % PARTICIPANT_PALETTE.length] ??
          PARTICIPANT_PALETTE[0]);

  return {
    clientId,
    name,
    color,
    initial: isFallback ? NEUTRAL_AUTHOR_INITIAL : getInitial(name),
    isFallback,
  };
}

/**
 * Splits a plain-text insert range [startOffset, startOffset + length) into
 * author clientID segments using the public Yjs RelativePosition API.
 * Fast-paths when a single remote client advanced in the transaction.
 */
function attributeInsertRange(
  ytext: Y.Text,
  startOffset: number,
  length: number,
  advancingClients: number[]
): Array<{ offset: number; length: number; clientId: number | null }> {
  if (length <= 0) return [];
  if (advancingClients.length === 1) {
    return [{ offset: startOffset, length, clientId: advancingClients[0]! }];
  }
  if (advancingClients.length === 0) {
    return [{ offset: startOffset, length, clientId: null }];
  }

  const clientAt = (pos: number): number | null => {
    try {
      const rp = Y.createRelativePositionFromTypeIndex(ytext, pos);
      return typeof rp.item?.client === "number" ? rp.item.client : null;
    } catch {
      return null;
    }
  };

  // For short inserts, inspect each offset to preserve exact per-character attribution
  if (length <= 64) {
    const segments: Array<{ offset: number; length: number; clientId: number | null }> =
      [];
    for (let i = 0; i < length; i++) {
      const cid = clientAt(startOffset + i);
      const prev = segments[segments.length - 1];
      if (prev && prev.clientId === cid) {
        prev.length += 1;
      } else {
        segments.push({ offset: startOffset + i, length: 1, clientId: cid });
      }
    }
    return segments;
  }

  // For larger merged inserts, divide-and-conquer split points with bounded depth
  const segments: Array<{ offset: number; length: number; clientId: number | null }> = [];
  const collect = (lo: number, hi: number, depth: number) => {
    if (lo >= hi) return;
    const cLo = clientAt(lo);
    const cHi = clientAt(hi - 1);
    if (cLo === cHi || depth >= 8 || hi - lo <= 1) {
      const prev = segments[segments.length - 1];
      if (prev && prev.clientId === cLo) {
        prev.length += hi - lo;
      } else {
        segments.push({ offset: lo, length: hi - lo, clientId: cLo });
      }
      return;
    }
    const mid = lo + Math.floor((hi - lo) / 2);
    collect(lo, mid, depth + 1);
    collect(mid, hi, depth + 1);
  };

  collect(startOffset, startOffset + length, 0);
  return segments;
}

function getAdvancingClients(tx: Y.Transaction): number[] {
  const result: number[] = [];
  tx.afterState.forEach((afterClock, clientId) => {
    const beforeClock = tx.beforeState.get(clientId) ?? 0;
    if (afterClock > beforeClock) {
      result.push(clientId);
    }
  });
  return result;
}

const LIGHT_THEME_SELECTORS = [
  '[data-theme="light"]',
  '[data-theme="high-contrast-light"]',
  '[data-theme="github-light"]',
  '[data-theme="catppuccin-latte"]',
  '[data-theme="solarized-light"]',
];

/**
 * Generates CSS rules for each distinct remote author color/initial currently displayed.
 * Uses 0.13 alpha on dark polarity so Python comments (#858592) retain >= 4.5:1 WCAG contrast,
 * and 0.24 alpha on light themes.
 */
function buildLiveIndicatorCss(
  authors: Map<string, AuthorMeta>,
  suppressBackgroundFill = false
): string {
  const rules: string[] = [];
  authors.forEach((author, key) => {
    const darkBgTint = hexToRgba(author.color, 0.13);
    const lightBgTint = hexToRgba(author.color, 0.24);
    const borderCol = author.color;
    const fgCol = getReadableForeground(author.color);
    const escapedInitial = escapeCssContent(author.initial);
    const lightSelectors = LIGHT_THEME_SELECTORS.map(
      (sel) => `${sel} .pairprep-edit-${key}`
    ).join(",\n");

    rules.push(`
.pairprep-edit-${key} {
  background-color: ${suppressBackgroundFill ? "transparent" : darkBgTint};
  border-bottom: 1.5px solid ${borderCol};
}
${lightSelectors} {
  background-color: ${suppressBackgroundFill ? "transparent" : lightBgTint};
}
.pairprep-gutter-${key} {
  ${
    suppressBackgroundFill
      ? "display: none;"
      : `background-color: ${author.color};
  color: ${fgCol};
  box-shadow: inset 2px 0 0 ${author.color};`
  }
}
.pairprep-gutter-${key}::after {
  content: "${suppressBackgroundFill ? "" : escapedInitial}";
}
`);
  });
  return rules.join("\n");
}

function subscribeReducedMotion(onChange: (reduced: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  onChange(mq.matches);
  const listener = (event: MediaQueryListEvent) => {
    onChange(event.matches);
  };
  if (typeof mq.addEventListener === "function") {
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }
  return () => {};
}

/**
 * Drives PRD LIVE-1..8 live change indicators purely on the client using
 * Yjs transactions (`beforeTransaction` -> `ytext.observe` -> `afterTransaction`)
 * and receiver-clock awareness tracking. Zero server changes or extra storage.
 */
export function useLiveChangeIndicators(
  options: UseLiveChangeIndicatorsOptions
): UseLiveChangeIndicatorsResult {
  const {
    editor,
    doc,
    provider,
    binding,
    isSynced,
    fieldName = "code",
    highlightsEnabled,
    suppressBackgroundFill = false,
  } = options;

  const [typingUsers, setTypingUsers] = useState<TypingUserInfo[]>([]);
  const [topCue, setTopCue] = useState<OffscreenCueInfo | null>(null);
  const [bottomCue, setBottomCue] = useState<OffscreenCueInfo | null>(null);
  const [bulkNotice, setBulkNotice] = useState<BulkEditNoticeInfo | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  // Refs for stable access inside Yjs/Monaco listeners without tearing them down
  const bindingRef = useRef<MonacoBinding | null>(binding);
  bindingRef.current = binding;

  const highlightsEnabledRef = useRef(highlightsEnabled);
  highlightsEnabledRef.current = highlightsEnabled;

  const suppressBgRef = useRef(suppressBackgroundFill);
  suppressBgRef.current = suppressBackgroundFill;

  const prevFieldNameRef = useRef<string | null>(null);
  const reflushStylesRef = useRef<() => void>(() => {});

  useEffect(() => {
    reflushStylesRef.current();
  }, [suppressBackgroundFill]);

  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  // Latch initial sync to true for the lifetime of a (doc, provider) session
  const hasInitialSyncRef = useRef(provider === null || isSynced);
  const latchedSessionRef = useRef<{
    doc: Y.Doc | null;
    provider: HocuspocusProvider | null;
  }>({ doc, provider });

  if (
    latchedSessionRef.current.doc !== doc ||
    latchedSessionRef.current.provider !== provider
  ) {
    latchedSessionRef.current = { doc, provider };
    hasInitialSyncRef.current = provider === null || isSynced;
  } else if (isSynced || provider === null) {
    hasInitialSyncRef.current = true;
  }

  const clearDecorationsRef = useRef<() => void>(() => {});

  // React to OS / DevTools prefers-reduced-motion toggles immediately
  useEffect(() => {
    return subscribeReducedMotion((matches) => {
      setReducedMotion(matches);
    });
  }, []);

  // Immediately clear visible highlight/gutter decorations when toggled off
  useEffect(() => {
    if (!highlightsEnabled) {
      clearDecorationsRef.current();
    }
  }, [highlightsEnabled]);

  const jumpToLine = useCallback(
    (line: number) => {
      if (!editor) return;
      const model = editor.getModel();
      const maxLine = model && !model.isDisposed() ? model.getLineCount() : line;
      const target = Math.max(1, Math.min(line, maxLine));
      editor.revealLineInCenter(target);
      editor.setPosition({ lineNumber: target, column: 1 });
      editor.focus();
    },
    [editor]
  );

  const dismissBulkNotice = useCallback(() => {
    setBulkNotice(null);
  }, []);

  // 1. Typing indicator state derived from remote awareness `lastEditAt` (LIVE-3)
  useEffect(() => {
    const awareness = provider?.awareness ?? null;
    if (!doc || !awareness) {
      setTypingUsers([]);
      return;
    }

    let isCurrent = true;
    const seenMap = new Map<number, TypingSeenState>();
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    let lastTypingSignature = "";

    const recomputeTyping = () => {
      if (!isCurrent) return;
      const now = Date.now();
      const activeIds = new Set<number>();
      const nextTyping: TypingUserInfo[] = [];
      let nextExpiryDelay: number | null = null;

      awareness.getStates().forEach((state, clientId) => {
        if (clientId === doc.clientID) return;
        activeIds.add(clientId);

        const rawEditAt =
          typeof state["lastEditAt"] === "number" ? state["lastEditAt"] : undefined;
        let seen = seenMap.get(clientId);
        if (!seen) {
          // On initial sight (e.g., late joiner), only mark active if timestamp is recent
          const isFreshOnSight =
            rawEditAt !== undefined &&
            now - rawEditAt >= -5000 &&
            now - rawEditAt < TYPING_DURATION_MS;
          seen = {
            seenLastEditAt: rawEditAt,
            lastEditLocalMs: isFreshOnSight ? now : null,
          };
          seenMap.set(clientId, seen);
        } else if (rawEditAt !== seen.seenLastEditAt) {
          seen.seenLastEditAt = rawEditAt;
          if (rawEditAt !== undefined) {
            seen.lastEditLocalMs = now;
          }
        }

        if (seen.lastEditLocalMs !== null) {
          const elapsed = now - seen.lastEditLocalMs;
          const remaining = TYPING_DURATION_MS - elapsed;
          if (remaining > 0) {
            const user = state["user"] as
              { name?: unknown; color?: unknown; memberId?: unknown } | undefined;
            const name =
              typeof user?.name === "string" && user.name.trim().length > 0
                ? user.name.trim()
                : NEUTRAL_AUTHOR_NAME;
            const color =
              typeof user?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(user.color)
                ? user.color
                : (PARTICIPANT_PALETTE[Math.abs(clientId) % PARTICIPANT_PALETTE.length] ??
                  PARTICIPANT_PALETTE[0]);
            nextTyping.push({
              clientId,
              memberId: typeof user?.memberId === "string" ? user.memberId : undefined,
              name,
              color,
            });
            nextExpiryDelay =
              nextExpiryDelay === null ? remaining : Math.min(nextExpiryDelay, remaining);
          }
        }
      });

      for (const cid of Array.from(seenMap.keys())) {
        if (!activeIds.has(cid)) {
          seenMap.delete(cid);
        }
      }

      nextTyping.sort((a, b) => a.name.localeCompare(b.name) || a.clientId - b.clientId);
      const signature = nextTyping
        .map((u) => `${u.clientId}:${u.memberId ?? ""}:${u.name}:${u.color}`)
        .join("|");
      if (signature !== lastTypingSignature) {
        lastTypingSignature = signature;
        setTypingUsers(nextTyping);
      }

      if (expiryTimer !== null) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (nextExpiryDelay !== null) {
        expiryTimer = setTimeout(() => {
          expiryTimer = null;
          recomputeTyping();
        }, nextExpiryDelay + 10);
      }
    };

    recomputeTyping();
    awareness.on("change", recomputeTyping);

    return () => {
      isCurrent = false;
      awareness.off("change", recomputeTyping);
      if (expiryTimer !== null) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
    };
  }, [doc, provider]);

  // 2. Remote edit highlights, gutter markers, off-screen cues, scroll anchor,
  //    bulk paste notice, and throttled aria-live announcements (LIVE-1,4,5,6,7,8)
  useEffect(() => {
    if (!editor || !doc) {
      setTopCue(null);
      setBottomCue(null);
      setBulkNotice(null);
      return;
    }

    const model = editor.getModel();
    if (!model || model.isDisposed()) return;

    let isCurrent = true;
    const ytext = doc.getText(fieldName);
    const awareness = provider?.awareness ?? null;

    // Style sheet for per-author highlight/gutter colors & initials
    let styleEl: HTMLStyleElement | null = null;
    if (typeof document !== "undefined") {
      styleEl = document.createElement("style");
      styleEl.setAttribute("data-pairprep-live-indicators", "true");
      document.head.appendChild(styleEl);
    }

    const activeHighlights: ActiveHighlightEntry[] = [];
    const activeGutters = new Map<number, ActiveGutterEntry>();
    const activityRecords: ActivityRecord[] = [];
    const authorStyleMap = new Map<string, AuthorMeta>();
    let nextEntryId = 1;

    // Transaction state keyed by Y.Transaction because Y.applyUpdate nests transactions
    interface TxAccum {
      scrollSnapshot: ScrollSnapshot | null;
      inserts: PendingInsertIntent[];
      hasChanges: boolean;
      lineDeltaAboveTop: number;
    }
    const txMap = new Map<Y.Transaction, TxAccum>();

    // Timers & rAF handles
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    let bulkNoticeTimer: ReturnType<typeof setTimeout> | null = null;
    let styleRafId: number | null = null;
    let cueRafId: number | null = null;
    let scrollRafId: number | null = null;
    let lastAnnouncedAt = 0;
    let pendingAnnounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingAnnouncementText: string | null = null;

    const getAuthorStyleKey = (author: AuthorMeta): string => {
      const colorToken = sanitizeClassToken(author.color.replace("#", ""));
      const initialToken =
        author.initial === "?"
          ? "q"
          : sanitizeClassToken(
              Array.from(author.initial)
                .map((ch) => ch.codePointAt(0)?.toString(16) ?? "x")
                .join("_")
            );
      const key = `${colorToken}-${initialToken}`;
      if (!authorStyleMap.has(key)) {
        authorStyleMap.set(key, author);
      }
      return key;
    };

    const flushStyleSheet = () => {
      styleRafId = null;
      if (!isCurrent || !styleEl) return;
      styleEl.textContent = buildLiveIndicatorCss(authorStyleMap, suppressBgRef.current);
    };
    reflushStylesRef.current = flushStyleSheet;

    const scheduleStyleSheet = () => {
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        if (styleRafId !== null) return;
        styleRafId = window.requestAnimationFrame(flushStyleSheet);
      } else {
        flushStyleSheet();
      }
    };

    const recomputeCues = () => {
      cueRafId = null;
      if (!isCurrent) return;
      const now = Date.now();
      for (let i = activityRecords.length - 1; i >= 0; i--) {
        if (activityRecords[i]!.expiresAt <= now) {
          activityRecords.splice(i, 1);
        }
      }

      if (activityRecords.length === 0) {
        setTopCue(null);
        setBottomCue(null);
        return;
      }

      const ranges = editor.getVisibleRanges();
      if (!ranges || ranges.length === 0) {
        setTopCue(null);
        setBottomCue(null);
        return;
      }

      const visStart = ranges[0]!.startLineNumber;
      const visEnd = ranges[ranges.length - 1]!.endLineNumber;

      let latestAbove: ActivityRecord | null = null;
      let latestBelow: ActivityRecord | null = null;
      for (const rec of activityRecords) {
        if (rec.line < visStart) {
          latestAbove = rec;
        } else if (rec.line > visEnd) {
          latestBelow = rec;
        }
      }

      setTopCue(
        latestAbove
          ? {
              direction: "above",
              authorName: latestAbove.author.name,
              authorColor: latestAbove.author.color,
              authorInitial: latestAbove.author.initial,
              line: latestAbove.line,
            }
          : null
      );
      setBottomCue(
        latestBelow
          ? {
              direction: "below",
              authorName: latestBelow.author.name,
              authorColor: latestBelow.author.color,
              authorInitial: latestBelow.author.initial,
              line: latestBelow.line,
            }
          : null
      );
    };

    const scheduleCues = () => {
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        if (cueRafId !== null) return;
        cueRafId = window.requestAnimationFrame(recomputeCues);
      } else {
        recomputeCues();
      }
    };

    const announcePolite = (message: string) => {
      if (!isCurrent || !message) return;
      const now = Date.now();
      const elapsed = now - lastAnnouncedAt;
      if (elapsed >= ANNOUNCE_COOLDOWN_MS) {
        lastAnnouncedAt = now;
        pendingAnnouncementText = null;
        if (pendingAnnounceTimer !== null) {
          clearTimeout(pendingAnnounceTimer);
          pendingAnnounceTimer = null;
        }
        setAnnouncement(message);
      } else {
        pendingAnnouncementText = message;
        if (pendingAnnounceTimer === null) {
          pendingAnnounceTimer = setTimeout(() => {
            pendingAnnounceTimer = null;
            if (!isCurrent || !pendingAnnouncementText) return;
            lastAnnouncedAt = Date.now();
            setAnnouncement(pendingAnnouncementText);
            pendingAnnouncementText = null;
          }, ANNOUNCE_COOLDOWN_MS - elapsed);
        }
      }
    };

    const scheduleExpiryCleanup = () => {
      if (cleanupTimer !== null) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      const now = Date.now();
      let nextTs: number | null = null;

      for (const h of activeHighlights) {
        nextTs = nextTs === null ? h.expiresAt : Math.min(nextTs, h.expiresAt);
      }
      activeGutters.forEach((g) => {
        nextTs = nextTs === null ? g.expiresAt : Math.min(nextTs, g.expiresAt);
      });
      for (const rec of activityRecords) {
        nextTs = nextTs === null ? rec.expiresAt : Math.min(nextTs, rec.expiresAt);
      }

      if (nextTs !== null) {
        const delay = Math.max(10, nextTs - now + 10);
        cleanupTimer = setTimeout(() => {
          cleanupTimer = null;
          purgeExpired();
        }, delay);
      }
    };

    const purgeExpired = () => {
      if (!isCurrent) return;
      const now = Date.now();

      for (let i = activeHighlights.length - 1; i >= 0; i--) {
        const entry = activeHighlights[i]!;
        if (entry.expiresAt <= now) {
          entry.collection.clear();
          activeHighlights.splice(i, 1);
        }
      }

      activeGutters.forEach((entry, line) => {
        if (entry.expiresAt <= now) {
          entry.collection.clear();
          activeGutters.delete(line);
        }
      });

      recomputeCues();
      scheduleExpiryCleanup();
    };

    const clearAllDecorations = () => {
      for (const entry of activeHighlights) {
        entry.collection.clear();
      }
      activeHighlights.length = 0;

      activeGutters.forEach((entry) => {
        entry.collection.clear();
      });
      activeGutters.clear();

      if (cleanupTimer !== null) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      activityRecords.length = 0;
      setTopCue(null);
      setBottomCue(null);
    };

    clearDecorationsRef.current = clearAllDecorations;

    const isRemoteTx = (tr: Y.Transaction): boolean => {
      if (tr.local) return false;
      if (bindingRef.current && tr.origin === bindingRef.current) return false;
      return true;
    };

    const handleBeforeTransaction = (tr: Y.Transaction) => {
      if (!isCurrent || !isRemoteTx(tr)) return;
      if (!hasInitialSyncRef.current) return;
      const currentModel = editor.getModel();
      if (!currentModel || currentModel.isDisposed()) return;

      const visibleRanges = editor.getVisibleRanges();
      const topVisibleLine = visibleRanges[0]?.startLineNumber ?? 1;
      const prevScrollTop = editor.getScrollTop();
      const preAnchorTop =
        typeof editor.getTopForLineNumber === "function"
          ? editor.getTopForLineNumber(topVisibleLine)
          : 0;

      txMap.set(tr, {
        scrollSnapshot: {
          topVisibleLine,
          prevScrollTop,
          preAnchorTop,
          preLineOffsets: [],
        },
        inserts: [],
        hasChanges: false,
        lineDeltaAboveTop: 0,
      });
    };

    const handleYTextObserve = (event: Y.YTextEvent, tr: Y.Transaction) => {
      if (!isCurrent || !isRemoteTx(tr)) return;
      if (!hasInitialSyncRef.current) return;

      let accum = txMap.get(tr);
      if (!accum) {
        accum = {
          scrollSnapshot: null,
          inserts: [],
          hasChanges: false,
          lineDeltaAboveTop: 0,
        };
        txMap.set(tr, accum);
      }

      const advancingClients = getAdvancingClients(tr);
      const snapshot = accum.scrollSnapshot;
      const currentModel = editor.getModel();

      let postOffset = 0;
      let preOffset = 0;
      const preLineCount =
        currentModel && !currentModel.isDisposed() ? currentModel.getLineCount() : 1;

      for (const op of event.delta) {
        if (op.retain !== undefined) {
          postOffset += op.retain;
          preOffset += op.retain;
        } else if (op.delete !== undefined) {
          accum.hasChanges = true;
          // Track deleted newlines above viewport for LIVE-6 scroll anchoring
          if (snapshot && currentModel && !currentModel.isDisposed()) {
            const delStartPos = currentModel.getPositionAt(preOffset);
            const delEndPos = currentModel.getPositionAt(preOffset + op.delete);
            const deletedLines = Math.max(
              0,
              delEndPos.lineNumber - delStartPos.lineNumber
            );
            if (deletedLines > 0 && delStartPos.lineNumber < snapshot.topVisibleLine) {
              accum.lineDeltaAboveTop -= Math.min(deletedLines, preLineCount);
            }
          }
          preOffset += op.delete;
          // NOTE: Do NOT advance postOffset for deletes (Refinement 5)
        } else if (typeof op.insert === "string") {
          accum.hasChanges = true;
          const insertedLines = countNewlines(op.insert);
          if (
            snapshot &&
            insertedLines > 0 &&
            currentModel &&
            !currentModel.isDisposed()
          ) {
            const insPos = currentModel.getPositionAt(preOffset);
            if (insPos.lineNumber < snapshot.topVisibleLine) {
              accum.lineDeltaAboveTop += insertedLines;
            }
          }

          const segments = attributeInsertRange(
            ytext,
            postOffset,
            op.insert.length,
            advancingClients
          );
          for (const seg of segments) {
            const slice = op.insert.slice(
              seg.offset - postOffset,
              seg.offset - postOffset + seg.length
            );
            accum.inserts.push({
              postOffset: seg.offset,
              length: seg.length,
              text: slice,
              clientId: seg.clientId,
            });
          }
          postOffset += op.insert.length;
        }
      }
    };

    const handleAfterTransaction = (tr: Y.Transaction) => {
      const accum = txMap.get(tr);
      txMap.delete(tr);
      if (!isCurrent || !accum || !accum.hasChanges) return;

      const { scrollSnapshot: snapshot, inserts, lineDeltaAboveTop } = accum;

      if (!isRemoteTx(tr) || !hasInitialSyncRef.current) return;

      const currentModel = editor.getModel();
      if (!currentModel || currentModel.isDisposed()) return;

      // 1. LIVE-6: Viewport scroll anchoring using getTopForLineNumber delta (word-wrap safe)
      if (snapshot && snapshot.prevScrollTop > 0 && lineDeltaAboveTop !== 0) {
        const newAnchorLine = Math.max(
          1,
          Math.min(
            currentModel.getLineCount(),
            snapshot.topVisibleLine + lineDeltaAboveTop
          )
        );
        if (typeof editor.getTopForLineNumber === "function") {
          const postAnchorTop = editor.getTopForLineNumber(newAnchorLine);
          const pixelDelta = postAnchorTop - snapshot.preAnchorTop;
          if (pixelDelta !== 0) {
            editor.setScrollTop(Math.max(0, snapshot.prevScrollTop + pixelDelta));
          }
        }
      }

      if (inserts.length === 0) return;

      // 2. Group inserted line counts by author across the full transaction (Refinement 5)
      const now = Date.now();
      const authorGroups = new Map<
        number | null,
        {
          author: AuthorMeta;
          totalLines: number;
          minStartLine: number;
          maxEndLine: number;
          items: Array<{ startPos: monaco.IPosition; endPos: monaco.IPosition }>;
        }
      >();

      for (const intent of inserts) {
        const startPos = currentModel.getPositionAt(intent.postOffset);
        const rawEndPos = currentModel.getPositionAt(intent.postOffset + intent.length);
        // Trailing newline ends at col 1 of the next line; exclude that untouched line from gutter/announcement
        const endLine =
          rawEndPos.column === 1 && rawEndPos.lineNumber > startPos.lineNumber
            ? rawEndPos.lineNumber - 1
            : rawEndPos.lineNumber;
        const endPos: monaco.IPosition = rawEndPos;
        const key = intent.clientId;
        let group = authorGroups.get(key);
        if (!group) {
          group = {
            author: resolveAuthor(intent.clientId, awareness),
            totalLines: 0,
            minStartLine: startPos.lineNumber,
            maxEndLine: endLine,
            items: [],
          };
          authorGroups.set(key, group);
        }
        group.totalLines += countInsertedLines(intent.text);
        group.minStartLine = Math.min(group.minStartLine, startPos.lineNumber);
        group.maxEndLine = Math.max(group.maxEndLine, endLine);
        group.items.push({ startPos, endPos });
      }

      let stylesDirty = false;
      const highlightClass = reducedMotionRef.current
        ? "pairprep-remote-edit--static"
        : "pairprep-remote-edit";

      const rawSystemClientIds = doc.share.has("roomConfig")
        ? doc.getMap("roomConfig").get("systemClientIds")
        : null;
      const systemClientIdSet = new Set<number>(
        Array.isArray(rawSystemClientIds)
          ? rawSystemClientIds.filter((v): v is number => typeof v === "number")
          : []
      );

      authorGroups.forEach((group) => {
        const { author, totalLines, minStartLine, maxEndLine, items } = group;

        // Server-seeded starter code updates announce clearly and never flash
        // ephemeral "Someone edited" highlights (cosmetic only; ATTR-1 uses client_map).
        if (author.clientId >= 0 && systemClientIdSet.has(author.clientId)) {
          announcePolite("Starter code loaded");
          return;
        }

        // Track activity for off-screen cues (LIVE-5)
        activityRecords.push({
          line: minStartLine,
          expiresAt: now + GUTTER_DURATION_MS,
          author,
        });
        if (activityRecords.length > MAX_HIGHLIGHT_ENTRIES) {
          activityRecords.splice(0, activityRecords.length - MAX_HIGHLIGHT_ENTRIES);
        }

        // LIVE-8: Bulk paste (> 20 lines) shows a single notice instead of flashing the range
        if (totalLines > BULK_LINE_THRESHOLD) {
          const notice: BulkEditNoticeInfo = {
            id: `${now}-${nextEntryId++}`,
            authorName: author.name,
            authorColor: author.color,
            authorInitial: author.initial,
            lineCount: totalLines,
            startLine: minStartLine,
          };
          setBulkNotice(notice);
          if (bulkNoticeTimer !== null) {
            clearTimeout(bulkNoticeTimer);
          }
          bulkNoticeTimer = setTimeout(() => {
            bulkNoticeTimer = null;
            if (isCurrent) setBulkNotice(null);
          }, BULK_NOTICE_DURATION_MS);

          announcePolite(
            `${author.name} pasted ${totalLines} lines at line ${minStartLine}`
          );
          return;
        }

        // LIVE-7: Throttled polite screen-reader announcement (even when visual highlights toggled off)
        const linePhrase =
          minStartLine === maxEndLine
            ? `line ${minStartLine}`
            : `lines ${minStartLine} to ${maxEndLine}`;
        announcePolite(`${author.name} edited ${linePhrase}`);

        if (!highlightsEnabledRef.current) return;

        const styleKey = getAuthorStyleKey(author);
        stylesDirty = true;

        // Refinement 3: Per-entry decorations collection so new keystrokes NEVER restart earlier fade animations
        for (const item of items) {
          const range = new monaco.Range(
            item.startPos.lineNumber,
            item.startPos.column,
            item.endPos.lineNumber,
            item.endPos.column
          );
          if (typeof editor.createDecorationsCollection === "function") {
            const collection = editor.createDecorationsCollection([
              {
                range,
                options: {
                  className: `${highlightClass} pairprep-edit-${styleKey}`,
                  stickiness:
                    monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
                },
              },
            ]);
            activeHighlights.push({
              id: nextEntryId++,
              collection,
              expiresAt: now + HIGHLIGHT_DURATION_MS,
              startLine: item.startPos.lineNumber,
              endLine: item.endPos.lineNumber,
              author,
            });
          }

          // Enforce bounded highlight cap
          while (activeHighlights.length > MAX_HIGHLIGHT_ENTRIES) {
            const oldest = activeHighlights.shift();
            oldest?.collection.clear();
          }

          // LIVE-4: Gutter bar + initial on edited lines (cleared after 3s)
          const gutterEndLine =
            item.endPos.column === 1 && item.endPos.lineNumber > item.startPos.lineNumber
              ? item.endPos.lineNumber - 1
              : item.endPos.lineNumber;
          for (
            let line = item.startPos.lineNumber;
            line <= Math.min(gutterEndLine, item.startPos.lineNumber + 20);
            line++
          ) {
            const existing = activeGutters.get(line);
            if (existing) {
              existing.collection.clear();
              activeGutters.delete(line);
            }
            if (typeof editor.createDecorationsCollection === "function") {
              const gutterCollection = editor.createDecorationsCollection([
                {
                  range: new monaco.Range(line, 1, line, 1),
                  options: {
                    glyphMarginClassName: `pairprep-remote-gutter pairprep-gutter-${styleKey}`,
                    glyphMarginHoverMessage: { value: `Edited by ${author.name}` },
                    stickiness:
                      monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
                  },
                },
              ]);
              activeGutters.set(line, {
                lineNumber: line,
                collection: gutterCollection,
                expiresAt: now + GUTTER_DURATION_MS,
                author,
              });
            }
          }

          while (activeGutters.size > MAX_GUTTER_LINES) {
            const firstKey = activeGutters.keys().next().value;
            if (firstKey === undefined) break;
            activeGutters.get(firstKey)?.collection.clear();
            activeGutters.delete(firstKey);
          }
        }
      });

      if (stylesDirty) {
        scheduleStyleSheet();
      }
      scheduleCues();
      scheduleExpiryCleanup();
    };

    const scrollDisposable = editor.onDidScrollChange(() => {
      if (!isCurrent) return;
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        if (scrollRafId !== null) return;
        scrollRafId = window.requestAnimationFrame(() => {
          scrollRafId = null;
          recomputeCues();
        });
      } else {
        recomputeCues();
      }
    });

    doc.on("beforeTransaction", handleBeforeTransaction);
    ytext.observe(handleYTextObserve);
    doc.on("afterTransaction", handleAfterTransaction);

    // If a problem was just attached and the server's starter Y.Text update arrived
    // before React rebound to `code:<problemId>:<lang>`, announce it cleanly once.
    const prevField = prevFieldNameRef.current;
    prevFieldNameRef.current = fieldName;
    if (prevField !== null && prevField !== fieldName) {
      const prevScope = prevField.startsWith("code:") ? prevField.split(":")[1] : null;
      const nextScope = fieldName.startsWith("code:") ? fieldName.split(":")[1] : null;
      if (
        nextScope &&
        nextScope !== "freeform" &&
        nextScope !== prevScope &&
        ytext.length > 0 &&
        doc.share.has("roomConfig")
      ) {
        const rawSys = doc.getMap("roomConfig").get("systemClientIds");
        const sysSet = new Set<number>(
          Array.isArray(rawSys)
            ? rawSys.filter((v): v is number => typeof v === "number")
            : []
        );
        const startItem = (
          ytext as unknown as {
            _start: { deleted: boolean; id: { client: number }; right: unknown } | null;
          }
        )._start;
        let firstLive = startItem;
        while (firstLive && firstLive.deleted) {
          firstLive = firstLive.right as typeof firstLive;
        }
        if (firstLive && sysSet.has(firstLive.id.client)) {
          announcePolite("Starter code loaded");
        }
      }
    }

    return () => {
      isCurrent = false;
      clearDecorationsRef.current = () => {};

      doc.off("beforeTransaction", handleBeforeTransaction);
      ytext.unobserve(handleYTextObserve);
      doc.off("afterTransaction", handleAfterTransaction);
      scrollDisposable.dispose();

      if (typeof window !== "undefined") {
        if (styleRafId !== null) window.cancelAnimationFrame(styleRafId);
        if (cueRafId !== null) window.cancelAnimationFrame(cueRafId);
        if (scrollRafId !== null) window.cancelAnimationFrame(scrollRafId);
      }

      if (cleanupTimer !== null) clearTimeout(cleanupTimer);
      if (bulkNoticeTimer !== null) clearTimeout(bulkNoticeTimer);
      if (pendingAnnounceTimer !== null) clearTimeout(pendingAnnounceTimer);

      clearAllDecorations();

      if (styleEl) {
        styleEl.remove();
        styleEl = null;
      }
    };
  }, [editor, doc, provider, fieldName]);

  return {
    typingUsers,
    topCue,
    bottomCue,
    bulkNotice,
    announcement,
    reducedMotion,
    jumpToLine,
    dismissBulkNotice,
  };
}
