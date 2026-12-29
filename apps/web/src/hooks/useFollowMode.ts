import { useEffect, useRef } from "react";
import * as Y from "yjs";
import type * as monaco from "monaco-editor";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { FOLLOW_VIEWPORT_THROTTLE_MS, type FollowTarget } from "@pairprep/shared/follow";
import type { FollowStopReason } from "./useRoomFollow.js";

// Verified against monaco-editor/esm/vs/editor/editor.api.d.ts:2598-2601
const SCROLL_TYPE_SMOOTH = 0;
const SCROLL_TYPE_IMMEDIATE = 1;

const IGNORED_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "Insert",
  "Pause",
  "PrintScreen",
  "ContextMenu",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
]);

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface RemoteFollowState {
  viewportTopLine?: number;
  viewportBottomLine?: number;
  viewportUpdatedAt?: number;
  cursorUpdatedAt?: number;
  lastEditAt?: number;
  selection?: {
    head?: Y.RelativePosition;
  };
}

export interface UseFollowModeOptions {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  doc: Y.Doc | null;
  provider: HocuspocusProvider | null;
  followingTarget: FollowTarget | null;
  isVisible?: boolean;
  onStopFollow?: (reason?: FollowStopReason) => void;
}

/**
 * Pure Monaco + Yjs awareness Follow Mode hook (PRD FM-1, FM-2).
 *
 * - Effect A (`[editor, provider]`): publishes local `viewportTopLine`, `viewportUpdatedAt`,
 *   and `cursorUpdatedAt` (initial publish on mount + 100ms leading+trailing throttle).
 * - Effect B (`[editor, doc, provider, followingTarget, isVisible]`): attached ONLY while
 *   `followingTarget !== null` (zero idle overhead). Tracks `viewportTopLine` via
 *   `setScrollTop` and checks cursor line against the *projected* visible range so smooth
 *   reading-scrolls never snap back to an older cursor line.
 * - Real-input exit listeners (`wheel`/`touchmove` passive, `pointerdown`, `onKeyDown`
 *   ignoring pure modifiers and Ctrl/Meta shortcuts) never self-cancel on programmatic scrolls.
 */
export function useFollowMode({
  editor,
  doc,
  provider,
  followingTarget,
  isVisible = true,
  onStopFollow,
}: UseFollowModeOptions): void {
  const onStopFollowRef = useRef(onStopFollow);
  onStopFollowRef.current = onStopFollow;

  const cachedRemoteRef = useRef<{
    topLine: number | null;
    bottomLine: number | null;
    cursorLine: number | null;
    viewportUpdatedAt: number;
    cursorUpdatedAt: number;
  } | null>(null);

  const lastAppliedRef = useRef<{
    topLine: number | null;
    bottomLine: number | null;
    cursorLine: number | null;
    viewportUpdatedAt: number;
    cursorUpdatedAt: number;
  } | null>(null);

  // Effect A: Local awareness viewport & cursor timestamp publisher (never unmounted by follow toggle)
  useEffect(() => {
    const awareness = provider?.awareness ?? null;
    if (!editor || !awareness) return;

    const getVisibleLineBounds = (): { topLine: number; bottomLine: number } => {
      const ranges = editor.getVisibleRanges();
      const first = ranges?.[0];
      const topLine =
        typeof first?.startLineNumber === "number" && first.startLineNumber >= 1
          ? first.startLineNumber
          : 1;
      const bottomLine =
        typeof first?.endLineNumber === "number" && first.endLineNumber >= topLine
          ? first.endLineNumber
          : topLine;
      return { topLine, bottomLine };
    };

    let disposed = false;

    const writeLocalStateAtomic = (patch: Record<string, unknown>) => {
      if (disposed) return;
      const current = awareness.getLocalState() ?? {};
      awareness.setLocalState({ ...current, ...patch });
    };

    // Defer awareness writes out of Monaco's synchronous event dispatch so
    // onDidChangeCursorSelection fired inside y-monaco's deltaDecorations()
    // never re-enters _rerenderDecorations() -> deltaDecorations() recursively.
    let viewportMicrotaskQueued = false;
    let cursorMicrotaskQueued = false;

    const queueViewportPublishNow = () => {
      if (viewportMicrotaskQueued || disposed) return;
      viewportMicrotaskQueued = true;
      queueMicrotask(() => {
        viewportMicrotaskQueued = false;
        if (disposed) return;
        publishViewportNow();
      });
    };

    const queueCursorPublishNow = () => {
      if (cursorMicrotaskQueued || disposed) return;
      cursorMicrotaskQueued = true;
      queueMicrotask(() => {
        cursorMicrotaskQueued = false;
        if (disposed) return;
        publishCursorNow();
      });
    };

    // Leading + trailing 100ms throttle for viewport bounds (atomic single broadcast)
    let lastViewportPublishMs = 0;
    let viewportTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingViewport = false;

    const publishViewportNow = () => {
      if (disposed) return;
      lastViewportPublishMs = Date.now();
      const { topLine, bottomLine } = getVisibleLineBounds();
      writeLocalStateAtomic({
        viewportTopLine: topLine,
        viewportBottomLine: bottomLine,
        viewportUpdatedAt: lastViewportPublishMs,
      });
    };

    const scheduleViewportPublish = () => {
      const now = Date.now();
      const elapsed = now - lastViewportPublishMs;
      if (elapsed >= FOLLOW_VIEWPORT_THROTTLE_MS) {
        if (viewportTimer) {
          clearTimeout(viewportTimer);
          viewportTimer = null;
          pendingViewport = false;
        }
        queueViewportPublishNow();
      } else {
        pendingViewport = true;
        if (!viewportTimer) {
          viewportTimer = setTimeout(() => {
            viewportTimer = null;
            if (pendingViewport) {
              pendingViewport = false;
              publishViewportNow();
            }
          }, FOLLOW_VIEWPORT_THROTTLE_MS - elapsed);
        }
      }
    };

    // Leading + trailing 100ms throttle for cursorUpdatedAt
    let lastCursorPublishMs = 0;
    let cursorTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingCursor = false;

    const publishCursorNow = () => {
      if (disposed) return;
      lastCursorPublishMs = Date.now();
      writeLocalStateAtomic({ cursorUpdatedAt: lastCursorPublishMs });
    };

    const scheduleCursorPublish = () => {
      const now = Date.now();
      const elapsed = now - lastCursorPublishMs;
      if (elapsed >= FOLLOW_VIEWPORT_THROTTLE_MS) {
        if (cursorTimer) {
          clearTimeout(cursorTimer);
          cursorTimer = null;
          pendingCursor = false;
        }
        queueCursorPublishNow();
      } else {
        pendingCursor = true;
        if (!cursorTimer) {
          cursorTimer = setTimeout(() => {
            cursorTimer = null;
            if (pendingCursor) {
              pendingCursor = false;
              publishCursorNow();
            }
          }, FOLLOW_VIEWPORT_THROTTLE_MS - elapsed);
        }
      }
    };

    // Initial publish on mount so late followers immediately see current viewport
    publishViewportNow();

    const scrollDisposable = editor.onDidScrollChange((e) => {
      if (e.scrollTopChanged) {
        scheduleViewportPublish();
      }
    });

    const cursorDisposable = editor.onDidChangeCursorSelection(() => {
      scheduleCursorPublish();
    });

    return () => {
      if (viewportTimer) clearTimeout(viewportTimer);
      if (cursorTimer) clearTimeout(cursorTimer);
      scrollDisposable.dispose();
      cursorDisposable.dispose();
      try {
        if (awareness.getLocalState()) {
          writeLocalStateAtomic({
            viewportTopLine: null,
            viewportBottomLine: null,
            viewportUpdatedAt: null,
            cursorUpdatedAt: null,
          });
        }
      } catch {
        // Awareness already destroyed
      }
      disposed = true;
    };
  }, [editor, provider]);

  // Effect B: Remote awareness follower + real-input exit guard (idle when followingTarget === null)
  useEffect(() => {
    const awareness = provider?.awareness ?? null;
    lastAppliedRef.current = null;
    if (!editor || !doc || !awareness || !followingTarget) {
      cachedRemoteRef.current = null;
      return;
    }

    const applyTargetViewport = (
      topLine: number | null,
      bottomLine: number | null,
      cursorLine: number | null,
      viewportUpdatedAt: number,
      cursorUpdatedAt: number
    ) => {
      const last = lastAppliedRef.current;
      if (
        last &&
        last.topLine === topLine &&
        last.bottomLine === bottomLine &&
        last.cursorLine === cursorLine &&
        last.viewportUpdatedAt === viewportUpdatedAt &&
        last.cursorUpdatedAt === cursorUpdatedAt
      ) {
        return;
      }

      const model = editor.getModel();
      if (!model || model.isDisposed()) return;
      lastAppliedRef.current = {
        topLine,
        bottomLine,
        cursorLine,
        viewportUpdatedAt,
        cursorUpdatedAt,
      };
      const lineCount = Math.max(1, model.getLineCount());
      const scrollType = prefersReducedMotion()
        ? SCROLL_TYPE_IMMEDIATE
        : SCROLL_TYPE_SMOOTH;

      // Measure current visible line span for projected range math (never stale post-setScrollTop)
      const currentRanges = editor.getVisibleRanges();
      const firstCurrent = currentRanges?.[0];
      const visibleLineSpan =
        firstCurrent && firstCurrent.endLineNumber >= firstCurrent.startLineNumber
          ? firstCurrent.endLineNumber - firstCurrent.startLineNumber + 1
          : 20;

      if (topLine !== null) {
        const clampedTop = Math.min(Math.max(1, Math.round(topLine)), lineCount);
        const clampedBottom =
          bottomLine !== null
            ? Math.min(Math.max(clampedTop, Math.round(bottomLine)), lineCount)
            : null;
        const projEnd = clampedTop + Math.max(1, visibleLineSpan) - 1;

        if (cursorLine !== null) {
          const clampedCursor = Math.min(Math.max(1, Math.round(cursorLine)), lineCount);
          const targetCanSeeOwnCursor =
            clampedBottom !== null &&
            clampedCursor >= clampedTop &&
            clampedCursor <= clampedBottom;
          const cursorIsNewer = cursorUpdatedAt > viewportUpdatedAt;

          if (
            (targetCanSeeOwnCursor || cursorIsNewer) &&
            (clampedCursor < clampedTop || clampedCursor > projEnd)
          ) {
            // Keep target's visible cursor inside the shorter follower viewport (never hide it
            // on a tiny target wheel scroll), or reveal a strictly newer cursor jump.
            editor.revealLineInCenterIfOutsideViewport(clampedCursor, scrollType);
            return;
          }
        }

        const targetScrollTop = Math.max(0, editor.getTopForLineNumber(clampedTop));
        editor.setScrollTop(targetScrollTop, scrollType);
        return;
      }

      if (cursorLine !== null) {
        const clampedCursor = Math.min(Math.max(1, Math.round(cursorLine)), lineCount);
        editor.revealLineInCenterIfOutsideViewport(clampedCursor, scrollType);
      }
    };

    const pickTargetState = (): {
      topLine: number | null;
      bottomLine: number | null;
      cursorLine: number | null;
      viewportUpdatedAt: number;
      cursorUpdatedAt: number;
    } | null => {
      let bestState: RemoteFollowState | null = null;
      let bestActivity = -1;

      awareness.getStates().forEach((rawState, clientId) => {
        if (clientId === doc.clientID) return;
        const user = rawState["user"] as { memberId?: unknown } | undefined;
        if (user?.memberId !== followingTarget.memberId) return;

        const st = rawState as RemoteFollowState;
        const activity = Math.max(
          typeof st.viewportUpdatedAt === "number" ? st.viewportUpdatedAt : 0,
          typeof st.cursorUpdatedAt === "number" ? st.cursorUpdatedAt : 0,
          typeof st.lastEditAt === "number" ? st.lastEditAt : 0
        );
        if (activity >= bestActivity) {
          bestActivity = activity;
          bestState = st;
        }
      });

      if (!bestState) return null;
      const chosen = bestState as RemoteFollowState;

      const topLine =
        typeof chosen.viewportTopLine === "number" &&
        Number.isFinite(chosen.viewportTopLine) &&
        chosen.viewportTopLine >= 1
          ? chosen.viewportTopLine
          : null;

      const bottomLine =
        topLine !== null &&
        typeof chosen.viewportBottomLine === "number" &&
        Number.isFinite(chosen.viewportBottomLine) &&
        chosen.viewportBottomLine >= topLine
          ? chosen.viewportBottomLine
          : null;

      let cursorLine: number | null = null;
      const model = editor.getModel();
      if (model && !model.isDisposed() && chosen.selection?.head) {
        try {
          const abs = Y.createAbsolutePositionFromRelativePosition(
            chosen.selection.head,
            doc
          );
          if (abs && typeof abs.index === "number") {
            cursorLine = model.getPositionAt(abs.index).lineNumber;
          }
        } catch {
          cursorLine = null;
        }
      }

      return {
        topLine,
        bottomLine,
        cursorLine,
        viewportUpdatedAt:
          typeof chosen.viewportUpdatedAt === "number" ? chosen.viewportUpdatedAt : 0,
        cursorUpdatedAt:
          typeof chosen.cursorUpdatedAt === "number" ? chosen.cursorUpdatedAt : 0,
      };
    };

    const syncFromAwareness = () => {
      const next = pickTargetState();
      if (!next) return;
      cachedRemoteRef.current = next;
      if (!isVisible) return;
      applyTargetViewport(
        next.topLine,
        next.bottomLine,
        next.cursorLine,
        next.viewportUpdatedAt,
        next.cursorUpdatedAt
      );
    };

    // Snap immediately on mount / returning to visible Editor tab
    let rafId: number | null = null;
    if (isVisible && cachedRemoteRef.current) {
      const cached = cachedRemoteRef.current;
      lastAppliedRef.current = null;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        editor.layout();
        applyTargetViewport(
          cached.topLine,
          cached.bottomLine,
          cached.cursorLine,
          cached.viewportUpdatedAt,
          cached.cursorUpdatedAt
        );
      });
    } else {
      syncFromAwareness();
    }

    const handleAwarenessChange = () => {
      syncFromAwareness();
    };
    awareness.on("change", handleAwarenessChange);

    // Real-input exit listeners (never raw onDidScrollChange)
    const domNode = editor.getDomNode();
    const exitManual = () => {
      onStopFollowRef.current?.("manual");
    };

    if (domNode) {
      domNode.addEventListener("wheel", exitManual, { passive: true, capture: true });
      domNode.addEventListener("touchmove", exitManual, {
        passive: true,
        capture: true,
      });
      domNode.addEventListener("pointerdown", exitManual, { capture: true });
    }

    const keyDisposable = editor.onKeyDown((e) => {
      const browserEvent = e.browserEvent;
      if (IGNORED_KEYS.has(browserEvent.key)) return;
      // Preserve Ctrl/Meta/Alt shortcuts (e.g. Cmd+K Command Palette, Alt+Tab) without breaking follow
      if (browserEvent.ctrlKey || browserEvent.metaKey || browserEvent.altKey) return;
      exitManual();
    });

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      awareness.off("change", handleAwarenessChange);
      if (domNode) {
        domNode.removeEventListener("wheel", exitManual, { capture: true });
        domNode.removeEventListener("touchmove", exitManual, { capture: true });
        domNode.removeEventListener("pointerdown", exitManual, { capture: true });
      }
      keyDisposable.dispose();
    };
  }, [editor, doc, provider, followingTarget, isVisible]);
}
