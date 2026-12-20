import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import * as Y from "yjs";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import {
  useLiveChangeIndicators,
  HIGHLIGHT_DURATION_MS,
  GUTTER_DURATION_MS,
  TYPING_DURATION_MS,
  ANNOUNCE_COOLDOWN_MS,
  type UseLiveChangeIndicatorsOptions,
} from "../useLiveChangeIndicators.js";

function createFakeAwareness(
  initialStates: Array<[number, Record<string, unknown>]> = []
) {
  const states = new Map<number, Record<string, unknown>>(initialStates);
  const listeners = new Set<() => void>();
  return {
    states,
    getStates: () => states,
    setLocalStateField: vi.fn(),
    getLocalState: () => ({}),
    on(event: string, cb: () => void) {
      if (event === "change") listeners.add(cb);
    },
    off(event: string, cb: () => void) {
      if (event === "change") listeners.delete(cb);
    },
    emit() {
      listeners.forEach((cb) => cb());
    },
  };
}

function createEditorFixture(initialValue = "") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const editor = monaco.editor.create(container, {
    value: initialValue,
    language: "javascript",
    glyphMargin: true,
    minimap: { enabled: false },
  });

  // Track created per-entry decoration collections
  const collections: Array<{
    decorations: monaco.editor.IModelDeltaDecoration[];
    clear: ReturnType<typeof vi.fn>;
  }> = [];

  const origCreate = editor.createDecorationsCollection.bind(editor);
  vi.spyOn(editor, "createDecorationsCollection").mockImplementation((initial) => {
    const col = origCreate(initial);
    const entry = {
      decorations: initial ? [...initial] : [],
      clear: vi.fn(() => {
        entry.decorations = [];
        col.clear();
      }),
    };
    collections.push(entry);
    return {
      ...col,
      get length() {
        return entry.decorations.length;
      },
      clear: entry.clear,
      set: (next: monaco.editor.IModelDeltaDecoration[]) => {
        entry.decorations = [...next];
        return col.set(next);
      },
    } as unknown as monaco.editor.IEditorDecorationsCollection;
  });

  const revealSpy = vi.spyOn(editor, "revealLineInCenter").mockImplementation(() => {});
  const setScrollSpy = vi.spyOn(editor, "setScrollTop").mockImplementation(() => {});
  vi.spyOn(editor, "focus").mockImplementation(() => {});

  return { container, editor, collections, revealSpy, setScrollSpy };
}

function syncModelFromYText(editor: monaco.editor.IStandaloneCodeEditor, doc: Y.Doc) {
  const ytext = doc.getText("code");
  const model = editor.getModel()!;
  // Mirror y-monaco's observer so model stays in sync during unit tests
  const obs = (ev: Y.YTextEvent) => {
    let idx = 0;
    for (const op of ev.delta) {
      if (op.retain !== undefined) idx += op.retain;
      else if (typeof op.insert === "string") {
        const pos = model.getPositionAt(idx);
        model.applyEdits([
          {
            range: new monaco.Range(
              pos.lineNumber,
              pos.column,
              pos.lineNumber,
              pos.column
            ),
            text: op.insert,
          },
        ]);
        idx += op.insert.length;
      } else if (op.delete !== undefined) {
        const start = model.getPositionAt(idx);
        const end = model.getPositionAt(idx + op.delete);
        model.applyEdits([
          {
            range: new monaco.Range(
              start.lineNumber,
              start.column,
              end.lineNumber,
              end.column
            ),
            text: "",
          },
        ]);
      }
    }
  };
  ytext.observe(obs);
  return () => ytext.unobserve(obs);
}

describe("useLiveChangeIndicators", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Deterministic synchronous matchMedia default (no reduced motion)
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    document
      .querySelectorAll('style[data-pairprep-live-indicators="true"]')
      .forEach((el) => el.remove());
  });

  it("highlights remote inserts using per-entry collections, never restarts earlier fades, and clears after 2s / 3s", () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const { container, editor, collections } = createEditorFixture("");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([
      [peer.clientID, { user: { name: "Meera", color: "#0072B2", memberId: "m-meera" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    // Remote edit #1
    act(() => {
      peer.getText("code").insert(0, "hello ");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });

    // 1 highlight + 1 gutter collection created
    expect(collections).toHaveLength(2);
    expect(collections[0]!.decorations[0]?.options.className).toContain(
      "pairprep-remote-edit"
    );
    expect(collections[1]!.decorations[0]?.options.glyphMarginClassName).toContain(
      "pairprep-remote-gutter"
    );
    expect(result.current.announcement).toBe("Meera edited line 1");

    // Local edit MUST NOT create any highlight or gutter decoration
    act(() => {
      doc.transact(() => {
        doc.getText("code").insert(doc.getText("code").length, "local");
      });
    });
    expect(collections).toHaveLength(2);

    // Remote edit #2 creates a NEW collection rather than resetting #1
    act(() => {
      peer.getText("code").insert(6, "world");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });
    expect(collections.length).toBeGreaterThan(2);

    // After 2050ms, highlight collections clear
    act(() => {
      vi.advanceTimersByTime(HIGHLIGHT_DURATION_MS + 50);
    });
    expect(collections[0]!.clear).toHaveBeenCalled();

    // After 3050ms total, gutter collections clear
    act(() => {
      vi.advanceTimersByTime(GUTTER_DURATION_MS - HIGHLIGHT_DURATION_MS + 50);
    });
    expect(collections[1]!.clear).toHaveBeenCalled();

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });

  it("ignores initial sync hydration before isSynced=true and latches after first sync", () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    peer.getText("code").insert(0, "line\n".repeat(40));

    const { container, editor, collections } = createEditorFixture("");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([
      [peer.clientID, { user: { name: "Meera", color: "#009E73" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, rerender, unmount } = renderHook(
      (props: UseLiveChangeIndicatorsOptions) => useLiveChangeIndicators(props),
      {
        initialProps: {
          editor,
          doc,
          provider,
          binding: null,
          isSynced: false,
          highlightsEnabled: true,
        },
      }
    );

    // Initial sync arrives before isSynced latches true -> must NOT flash or emit bulk notice
    act(() => {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer), "remote-init");
    });
    expect(collections).toHaveLength(0);
    expect(result.current.bulkNotice).toBeNull();

    // Latch true, then briefly drop isSynced -> must stay latched
    rerender({
      editor,
      doc,
      provider,
      binding: null,
      isSynced: true,
      highlightsEnabled: true,
    });
    rerender({
      editor,
      doc,
      provider,
      binding: null,
      isSynced: false,
      highlightsEnabled: true,
    });

    act(() => {
      peer.getText("code").insert(0, "new ");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });
    expect(collections.length).toBeGreaterThan(0);

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });

  it("uses neutral fallback 'Someone' when remote author left awareness", () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const { container, editor } = createEditorFixture("");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([]); // peer absent
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    act(() => {
      peer.getText("code").insert(0, "orphan edit");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });

    expect(result.current.announcement).toBe("Someone edited line 1");

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });

  it("emits LIVE-8 bulk notice without flashing when > 20 lines are inserted", () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const { container, editor, collections, revealSpy } = createEditorFixture("");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([
      [peer.clientID, { user: { name: "Rohan", color: "#E69F00" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    act(() => {
      peer.getText("code").insert(0, "const x = 1;\n".repeat(35));
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });

    expect(collections).toHaveLength(0);
    expect(result.current.bulkNotice).not.toBeNull();
    expect(result.current.bulkNotice?.authorName).toBe("Rohan");
    expect(result.current.bulkNotice?.lineCount).toBe(35);

    act(() => {
      result.current.jumpToLine(result.current.bulkNotice!.startLine);
    });
    expect(revealSpy).toHaveBeenCalledWith(1);

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });

  it("attributes merged multi-peer inserts independently in one transaction", () => {
    const doc = new Y.Doc();
    const peerA = new Y.Doc();
    const peerB = new Y.Doc();
    peerA.getText("code").insert(0, "base line\n");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peerA), "init");
    Y.applyUpdate(peerB, Y.encodeStateAsUpdate(peerA), "init");

    const { container, editor, collections } = createEditorFixture("base line\n");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([
      [peerA.clientID, { user: { name: "Alice", color: "#0072B2" } }],
      [peerB.clientID, { user: { name: "Bob", color: "#D55E00" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    act(() => {
      peerB.getText("code").insert(0, "// bob\n");
      peerA.getText("code").insert(10, "// alice\n");
      const merged = Y.mergeUpdates([
        Y.encodeStateAsUpdate(peerA, Y.encodeStateVector(doc)),
        Y.encodeStateAsUpdate(peerB, Y.encodeStateVector(doc)),
      ]);
      Y.applyUpdate(doc, merged, "remote-merged");
    });

    const classes = collections
      .flatMap((c) => c.decorations.map((d) => d.options.className || ""))
      .join(" ");
    expect(classes).toContain("0072B2");
    expect(classes).toContain("D55E00");

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peerA.destroy();
    peerB.destroy();
  });

  it("tracks clock-skew-safe typing indicators and clears after 2s", () => {
    const doc = new Y.Doc();
    const { container, editor } = createEditorFixture("");
    // Simulate remote clock 60 seconds behind!
    const skewedPastTs = Date.now() - 60_000;
    const awareness = createFakeAwareness([
      [
        777,
        {
          user: { name: "Meera", color: "#CC79A7", memberId: "mem-777" },
          lastEditAt: skewedPastTs,
        },
      ],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    // Initial old snapshot is ignored
    expect(result.current.typingUsers).toHaveLength(0);

    // Changing lastEditAt (even if still skewed in the past) activates typing via receiver clock
    act(() => {
      awareness.states.set(777, {
        user: { name: "Meera", color: "#CC79A7", memberId: "mem-777" },
        lastEditAt: skewedPastTs + 500,
      });
      awareness.emit();
    });
    expect(result.current.typingUsers).toHaveLength(1);
    expect(result.current.typingUsers[0]?.memberId).toBe("mem-777");

    // Moving cursor alone (same lastEditAt) does not keep typing alive past 2s
    act(() => {
      vi.advanceTimersByTime(1000);
      awareness.states.set(777, {
        user: { name: "Meera", color: "#CC79A7", memberId: "mem-777" },
        lastEditAt: skewedPastTs + 500,
        selection: { anchor: 1, head: 1 },
      });
      awareness.emit();
    });
    expect(result.current.typingUsers).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(TYPING_DURATION_MS);
    });
    expect(result.current.typingUsers).toHaveLength(0);

    unmount();
    editor.dispose();
    container.remove();
    doc.destroy();
  });

  it("uses static marker under prefers-reduced-motion, throttles aria-live to 5s, and anchors scrollTop", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const initial = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    peer.getText("code").insert(0, initial);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer), "init");

    const { container, editor, collections, setScrollSpy } = createEditorFixture(initial);
    const unsync = syncModelFromYText(editor, doc);
    vi.spyOn(editor, "getVisibleRanges").mockReturnValue([
      new monaco.Range(15, 1, 25, 1),
    ]);
    vi.spyOn(editor, "getScrollTop").mockReturnValue(280);
    const topSpy = vi
      .spyOn(editor, "getTopForLineNumber")
      .mockImplementation((ln) => (ln - 1) * 20);

    const awareness = createFakeAwareness([
      [peer.clientID, { user: { name: "Meera", color: "#56B4E9" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { result, unmount } = renderHook(() =>
      useLiveChangeIndicators({
        editor,
        doc,
        provider,
        binding: null,
        isSynced: true,
        highlightsEnabled: true,
      })
    );

    expect(result.current.reducedMotion).toBe(true);

    // Insert 3 lines above visible range (line 1)
    act(() => {
      peer.getText("code").insert(0, "a\nb\nc\n");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });

    expect(collections[0]!.decorations[0]?.options.className).toContain(
      "pairprep-remote-edit--static"
    );
    expect(topSpy).toHaveBeenCalled();
    expect(setScrollSpy).toHaveBeenCalledWith(340); // 280 + 3 * 20
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(result.current.topCue?.line).toBe(1);
    expect(result.current.announcement).toBe("Meera edited lines 1 to 3");

    // Second edit inside 5s cooldown must NOT overwrite announcement immediately
    act(() => {
      peer.getText("code").insert(0, "x");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });
    expect(result.current.announcement).toBe("Meera edited lines 1 to 3");

    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_COOLDOWN_MS);
    });
    expect(result.current.announcement).toBe("Meera edited line 1");

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });

  it("clears decorations immediately when highlightsEnabled becomes false", () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const { container, editor, collections } = createEditorFixture("");
    const unsync = syncModelFromYText(editor, doc);
    const awareness = createFakeAwareness([
      [peer.clientID, { user: { name: "Meera", color: "#0072B2" } }],
    ]);
    const provider = { awareness } as unknown as HocuspocusProvider;

    const { rerender, unmount } = renderHook(
      (props: UseLiveChangeIndicatorsOptions) => useLiveChangeIndicators(props),
      {
        initialProps: {
          editor,
          doc,
          provider,
          binding: null,
          isSynced: true,
          highlightsEnabled: true,
        },
      }
    );

    act(() => {
      peer.getText("code").insert(0, "hi");
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), "remote");
    });
    expect(collections.length).toBeGreaterThan(0);

    rerender({
      editor,
      doc,
      provider,
      binding: null,
      isSynced: true,
      highlightsEnabled: false,
    });
    expect(collections[0]!.clear).toHaveBeenCalled();

    unmount();
    unsync();
    editor.dispose();
    container.remove();
    doc.destroy();
    peer.destroy();
  });
});
