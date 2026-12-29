import { useEffect, useState, useRef } from "react";
import * as Y from "yjs";
import { MonacoBinding } from "y-monaco";
import type * as monaco from "monaco-editor";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { PARTICIPANT_PALETTE, getReadableForeground } from "@pairprep/shared";
import { escapeCssContent } from "../lib/liveIndicatorHelpers.js";

export { escapeCssContent };

export const LOCAL_EDIT_THROTTLE_MS = 200;
export const CURSOR_FLAG_IDLE_MS = 3000;

export interface AwarenessUser {
  name: string;
  color: string;
  memberId?: string;
}

export interface UseMonacoBindingOptions {
  editor: monaco.editor.IStandaloneCodeEditor | null;
  doc: Y.Doc | null;
  provider?: HocuspocusProvider | null;
  fieldName?: string;
  user?: AwarenessUser | null;
}

export interface UseMonacoBindingResult {
  binding: MonacoBinding | null;
  isBound: boolean;
}

interface RemoteCursorActivity {
  seenSelectionKey: string;
  seenLastEditAt: number | undefined;
  lastActionLocalMs: number;
}

function serializeSelection(selection: unknown): string {
  if (!selection || typeof selection !== "object") return "";
  try {
    return JSON.stringify(selection);
  } catch {
    return String(selection);
  }
}

/**
 * Generates dynamic CSS stylesheet content for remote cursor heads and selections
 * tracked in Hocuspocus / Yjs awareness.
 *
 * Refinement 1 (LIVE-2): Active vs. idle cursor name flag visibility is controlled
 * inside this rAF-batched stylesheet (never by mutating Monaco's recycled DOM nodes).
 */
export function buildAwarenessCss(
  awareness: NonNullable<HocuspocusProvider["awareness"]>,
  localClientId: number,
  activityMap: Map<number, RemoteCursorActivity>,
  now = Date.now()
): string {
  const rules: string[] = [];

  // Base classes for remote decorations
  rules.push(`
.yRemoteSelection {
  position: absolute;
  pointer-events: none;
}
.yRemoteSelectionHead {
  position: absolute;
  box-sizing: border-box;
  height: 100%;
  pointer-events: none;
}
`);

  awareness.getStates().forEach((state, clientId) => {
    if (clientId === localClientId) return;

    const user = state["user"] as { name?: unknown; color?: unknown } | undefined;
    const name =
      typeof user?.name === "string" && user.name.trim().length > 0
        ? user.name.trim()
        : `User ${clientId}`;
    const color =
      typeof user?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(user.color)
        ? user.color
        : (PARTICIPANT_PALETTE[Math.abs(clientId) % PARTICIPANT_PALETTE.length] ??
          PARTICIPANT_PALETTE[0]);

    const fgColor = getReadableForeground(color);
    const escapedName = escapeCssContent(name);
    const activity = activityMap.get(clientId);
    const isActive =
      activity !== undefined && now - activity.lastActionLocalMs < CURSOR_FLAG_IDLE_MS;

    const flagRules = isActive
      ? `/* flag-state: active */
  display: block;
  opacity: 1;`
      : `/* flag-state: idle */
  display: none;
  opacity: 0;`;

    rules.push(`
.yRemoteSelection-${clientId} {
  background-color: ${color}33 !important;
}
.yRemoteSelectionHead-${clientId} {
  border-left: 2px solid ${color} !important;
  --pairprep-cursor-flag-state: ${isActive ? "active" : "idle"};
}
.yRemoteSelectionHead-${clientId}::after {
  content: "${escapedName}";
  position: absolute;
  top: -1.35em;
  left: -2px;
  background-color: ${color};
  color: ${fgColor};
  font-size: 10px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-weight: 600;
  padding: 1px 4px;
  border-radius: 3px;
  white-space: nowrap;
  pointer-events: none;
  z-index: 20;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
  ${flagRules}
}
`);
  });

  return rules.join("\n");
}

/**
 * Reusable hook connecting a Monaco Editor instance to a Yjs document (Y.Text)
 * and Hocuspocus provider awareness.
 *
 * Implements:
 * - Shared text binding: doc.getText(fieldName || "code")
 * - Conflict-free bidirectional synchronization via y-monaco
 * - Single binding lifecycle per (editor, doc, provider, fieldName) — user metadata
 *   updates never tear down or recreate MonacoBinding
 * - 200ms-throttled local `lastEditAt` awareness publishing (PRD §13.2.5 / LIVE-3)
 * - rAF-batched awareness CSS with WCAG AA foreground contrast and 3s flag shrink (LIVE-2)
 * - Idempotent resource disposal and React StrictMode resilience
 */
export function useMonacoBinding(
  options: UseMonacoBindingOptions
): UseMonacoBindingResult {
  const { editor, doc, provider, fieldName = "code", user } = options;

  const [binding, setBinding] = useState<MonacoBinding | null>(null);
  const [isBound, setIsBound] = useState(false);
  const styleElementRef = useRef<HTMLStyleElement | null>(null);

  // Separate effect: publish local user metadata to awareness without recreating MonacoBinding
  useEffect(() => {
    const awareness = provider?.awareness ?? null;
    if (!awareness || !user) return;
    awareness.setLocalStateField("user", {
      name: user.name,
      color: user.color,
      ...(user.memberId ? { memberId: user.memberId } : {}),
    });
  }, [provider, user?.name, user?.color, user?.memberId]);

  useEffect(() => {
    if (!editor || !doc) {
      setBinding(null);
      setIsBound(false);
      return;
    }

    const model = editor.getModel();
    if (!model || model.isDisposed()) {
      setBinding(null);
      setIsBound(false);
      return;
    }

    let isCurrent = true;

    // Legacy field migration: if binding to canonical "code" but doc only has "monaco",
    // migrate legacy text into "code" before creating the binding.
    if (fieldName === "code" && !doc.share.has("code") && doc.share.has("monaco")) {
      const legacyText = doc.getText("monaco").toString();
      if (legacyText.length > 0) {
        doc.transact(() => {
          doc.getText("code").insert(0, legacyText);
        });
      }
    }

    const ytext = doc.getText(fieldName);
    const awareness = provider?.awareness ?? null;

    // Track remote cursor activity timestamps using the receiver's local clock (clock-skew safe)
    const activityMap = new Map<number, RemoteCursorActivity>();
    let rafId: number | null = null;
    let idleTimerId: ReturnType<typeof setTimeout> | null = null;

    const recordAwarenessSnapshot = (now: number) => {
      if (!awareness) return;
      const seenIds = new Set<number>();
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === doc.clientID) return;
        seenIds.add(clientId);
        const selKey = serializeSelection(state["selection"]);
        const editAt =
          typeof state["lastEditAt"] === "number" ? state["lastEditAt"] : undefined;
        const existing = activityMap.get(clientId);
        if (!existing) {
          activityMap.set(clientId, {
            seenSelectionKey: selKey,
            seenLastEditAt: editAt,
            lastActionLocalMs: now,
          });
        } else {
          if (
            selKey !== existing.seenSelectionKey ||
            editAt !== existing.seenLastEditAt
          ) {
            existing.seenSelectionKey = selKey;
            existing.seenLastEditAt = editAt;
            existing.lastActionLocalMs = now;
          }
        }
      });
      for (const clientId of Array.from(activityMap.keys())) {
        if (!seenIds.has(clientId)) {
          activityMap.delete(clientId);
        }
      }
    };

    const scheduleIdleTimer = (now: number) => {
      if (idleTimerId !== null) {
        clearTimeout(idleTimerId);
        idleTimerId = null;
      }
      let nextDelay: number | null = null;
      activityMap.forEach((activity) => {
        const remaining = CURSOR_FLAG_IDLE_MS - (now - activity.lastActionLocalMs);
        if (remaining > 0) {
          nextDelay = nextDelay === null ? remaining : Math.min(nextDelay, remaining);
        }
      });
      if (nextDelay !== null) {
        idleTimerId = setTimeout(() => {
          idleTimerId = null;
          if (!isCurrent) return;
          flushStyles();
        }, nextDelay + 10);
      }
    };

    const flushStyles = () => {
      if (!isCurrent || !awareness || !styleElementRef.current) return;
      const now = Date.now();
      recordAwarenessSnapshot(now);
      styleElementRef.current.textContent = buildAwarenessCss(
        awareness,
        doc.clientID,
        activityMap,
        now
      );
      scheduleIdleTimer(now);
    };

    const scheduleStyleFlush = () => {
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          flushStyles();
        });
      } else {
        flushStyles();
      }
    };

    // 1. Set up dynamic awareness CSS stylesheet for remote cursors
    let styleEl = styleElementRef.current;
    if (typeof document !== "undefined") {
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.setAttribute("data-pairprep-awareness", "true");
        document.head.appendChild(styleEl);
        styleElementRef.current = styleEl;
      }

      if (awareness) {
        flushStyles();
      }
    }

    const handleAwarenessChange = () => {
      if (!isCurrent) return;
      scheduleStyleFlush();
    };

    if (awareness) {
      awareness.on("change", handleAwarenessChange);
    }

    // 2. Construct MonacoBinding connecting Y.Text, Monaco ITextModel, editor, and awareness.
    // Capture y-monaco's undisposed onDidChangeCursorSelection listener (fixed cleanup on
    // language switch) and defer _rerenderDecorations via queueMicrotask so awareness writes
    // inside Monaco events can never re-enter editor.deltaDecorations() recursively.
    const capturedCursorDisposables: monaco.IDisposable[] = [];
    const mutableEditor = editor as unknown as {
      onDidChangeCursorSelection?: monaco.editor.IStandaloneCodeEditor["onDidChangeCursorSelection"];
    };
    const origOnCursorSel =
      typeof editor.onDidChangeCursorSelection === "function"
        ? editor.onDidChangeCursorSelection.bind(editor)
        : null;
    if (origOnCursorSel) {
      mutableEditor.onDidChangeCursorSelection = ((
        ...args: Parameters<typeof origOnCursorSel>
      ) => {
        const d = origOnCursorSel(...args);
        capturedCursorDisposables.push(d);
        return d;
      }) as typeof origOnCursorSel;
    }

    let activeBinding: MonacoBinding;
    try {
      activeBinding = new MonacoBinding(ytext, model, new Set([editor]), awareness);
    } finally {
      if (origOnCursorSel) {
        mutableEditor.onDidChangeCursorSelection = origOnCursorSel;
      }
    }

    let isBindingDestroyed = false;
    let rerenderQueued = false;
    const bindingWithInternal = activeBinding as unknown as {
      _rerenderDecorations?: () => void;
    };
    const origRerender = bindingWithInternal._rerenderDecorations;
    if (typeof origRerender === "function" && awareness) {
      awareness.off("change", origRerender);
      const deferredRerender = () => {
        if (!isCurrent || isBindingDestroyed || rerenderQueued) return;
        rerenderQueued = true;
        queueMicrotask(() => {
          rerenderQueued = false;
          if (!isCurrent || isBindingDestroyed || model.isDisposed()) return;
          origRerender();
        });
      };
      bindingWithInternal._rerenderDecorations = deferredRerender;
      awareness.on("change", deferredRerender);
    }

    // 3. Throttled local `lastEditAt` awareness publishing (200 ms, leading + trailing)
    let lastPublishedEditMs = 0;
    let trailingEditTimer: ReturnType<typeof setTimeout> | null = null;
    let hasPendingTrailingEdit = false;

    const publishLocalEdit = () => {
      if (!isCurrent || !awareness) return;
      lastPublishedEditMs = Date.now();
      const ts = lastPublishedEditMs;
      queueMicrotask(() => {
        if (!isCurrent || isBindingDestroyed || !awareness) return;
        awareness.setLocalStateField("lastEditAt", ts);
      });
    };

    const handleLocalEditForAwareness = (_event: Y.YTextEvent, tx: Y.Transaction) => {
      if (!isCurrent || !awareness) return;
      // Only fire on genuine local Monaco user edits, never remote updates or legacy migration
      if (!tx.local || tx.origin !== activeBinding) return;

      const now = Date.now();
      const elapsed = now - lastPublishedEditMs;
      if (elapsed >= LOCAL_EDIT_THROTTLE_MS) {
        if (trailingEditTimer !== null) {
          clearTimeout(trailingEditTimer);
          trailingEditTimer = null;
          hasPendingTrailingEdit = false;
        }
        publishLocalEdit();
      } else {
        hasPendingTrailingEdit = true;
        if (trailingEditTimer === null) {
          trailingEditTimer = setTimeout(() => {
            trailingEditTimer = null;
            if (hasPendingTrailingEdit) {
              hasPendingTrailingEdit = false;
              publishLocalEdit();
            }
          }, LOCAL_EDIT_THROTTLE_MS - elapsed);
        }
      }
    };

    ytext.observe(handleLocalEditForAwareness);

    const safeDestroyBinding = () => {
      if (isBindingDestroyed) return;
      isBindingDestroyed = true;
      for (const d of capturedCursorDisposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
      capturedCursorDisposables.length = 0;
      try {
        activeBinding.destroy();
      } catch (err) {
        console.error("[useMonacoBinding] Error destroying MonacoBinding:", err);
      }
    };

    const modelDisposeListener = model.onWillDispose(() => {
      safeDestroyBinding();
    });

    if (isCurrent) {
      setBinding(activeBinding);
      setIsBound(true);
    }

    // 4. Cleanup on unmount, editor change, or doc change
    return () => {
      isCurrent = false;

      if (rafId !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }

      if (idleTimerId !== null) {
        clearTimeout(idleTimerId);
        idleTimerId = null;
      }

      if (trailingEditTimer !== null) {
        clearTimeout(trailingEditTimer);
        trailingEditTimer = null;
      }

      ytext.unobserve(handleLocalEditForAwareness);

      if (awareness) {
        awareness.off("change", handleAwarenessChange);
      }

      if (styleElementRef.current) {
        styleElementRef.current.remove();
        styleElementRef.current = null;
      }

      modelDisposeListener.dispose();
      safeDestroyBinding();

      setBinding(null);
      setIsBound(false);
    };
  }, [editor, doc, provider, fieldName]);

  return { binding, isBound };
}
