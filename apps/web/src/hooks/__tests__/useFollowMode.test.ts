import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import * as Y from "yjs";
import type * as monaco from "monaco-editor";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { FOLLOW_VIEWPORT_THROTTLE_MS } from "@pairprep/shared/follow";
import { useFollowMode } from "../useFollowMode.js";

function createFakeAwareness(localClientId: number) {
  const states = new Map<number, Record<string, unknown>>();
  states.set(localClientId, {});
  const listeners = new Set<() => void>();

  return {
    states,
    getLocalState: () => states.get(localClientId) ?? null,
    setLocalState: vi.fn((next: Record<string, unknown>) => {
      states.set(localClientId, { ...next });
    }),
    setLocalStateField: vi.fn((key: string, value: unknown) => {
      const cur = states.get(localClientId) ?? {};
      states.set(localClientId, { ...cur, [key]: value });
    }),
    getStates: () => states,
    on: vi.fn((evt: string, cb: () => void) => {
      if (evt === "change") listeners.add(cb);
    }),
    off: vi.fn((evt: string, cb: () => void) => {
      if (evt === "change") listeners.delete(cb);
    }),
    emitChange: () => {
      listeners.forEach((cb) => cb());
    },
    listenerCount: () => listeners.size,
  };
}

function createFakeEditor() {
  let scrollCb: ((e: { scrollTopChanged: boolean }) => void) | null = null;
  let cursorCb: (() => void) | null = null;
  let keyCb: ((e: { browserEvent: KeyboardEvent }) => void) | null = null;
  const domNode = document.createElement("div");
  const addSpy = vi.spyOn(domNode, "addEventListener");
  const removeSpy = vi.spyOn(domNode, "removeEventListener");

  let visibleRange = { startLineNumber: 1, endLineNumber: 20 };

  const model = {
    isDisposed: () => false,
    getLineCount: () => 200,
    getPositionAt: (index: number) => ({
      lineNumber: Math.floor(index / 10) + 1,
      column: (index % 10) + 1,
    }),
  };

  const editor = {
    getModel: () => model,
    getVisibleRanges: () => [visibleRange],
    getTopForLineNumber: (line: number) => (line - 1) * 20,
    setScrollTop: vi.fn(),
    revealLineInCenterIfOutsideViewport: vi.fn(),
    layout: vi.fn(),
    getDomNode: () => domNode,
    onDidScrollChange: vi.fn((cb: (e: { scrollTopChanged: boolean }) => void) => {
      scrollCb = cb;
      return {
        dispose: vi.fn(() => {
          scrollCb = null;
        }),
      };
    }),
    onDidChangeCursorSelection: vi.fn((cb: () => void) => {
      cursorCb = cb;
      return {
        dispose: vi.fn(() => {
          cursorCb = null;
        }),
      };
    }),
    onKeyDown: vi.fn((cb: (e: { browserEvent: KeyboardEvent }) => void) => {
      keyCb = cb;
      return {
        dispose: vi.fn(() => {
          keyCb = null;
        }),
      };
    }),
  };

  return {
    editor: editor as unknown as monaco.editor.IStandaloneCodeEditor,
    mocks: editor,
    domNode,
    addSpy,
    removeSpy,
    setVisibleRange: (start: number, end: number) => {
      visibleRange = { startLineNumber: start, endLineNumber: end };
    },
    fireScroll: (scrollTopChanged = true) => scrollCb?.({ scrollTopChanged }),
    fireCursor: () => cursorCb?.(),
    fireKeyDown: (init: KeyboardEventInit) =>
      keyCb?.({ browserEvent: new KeyboardEvent("keydown", init) }),
  };
}

describe("useFollowMode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("publishes initial viewportTopLine on mount and throttles scroll updates at 100ms leading+trailing", async () => {
    const doc = new Y.Doc();
    const awareness = createFakeAwareness(doc.clientID);
    const provider = { awareness } as unknown as HocuspocusProvider;
    const fake = createFakeEditor();

    const { unmount } = renderHook(() =>
      useFollowMode({
        editor: fake.editor,
        doc,
        provider,
        followingTarget: null,
      })
    );

    // Initial publish on mount is ONE single atomic setLocalState call (no torn writes)
    expect(awareness.setLocalState).toHaveBeenCalledTimes(1);
    expect(awareness.setLocalState).toHaveBeenCalledWith(
      expect.objectContaining({
        viewportTopLine: 1,
        viewportBottomLine: 20,
        viewportUpdatedAt: expect.any(Number),
      })
    );
    expect(awareness.setLocalStateField).not.toHaveBeenCalled();
    // Zero remote listeners attached when idle
    expect(awareness.listenerCount()).toBe(0);
    expect(fake.addSpy).not.toHaveBeenCalled();

    awareness.setLocalState.mockClear();

    // Advance past initial publish window, then burst 3 scrolls within 50ms
    vi.advanceTimersByTime(FOLLOW_VIEWPORT_THROTTLE_MS);
    fake.setVisibleRange(12, 31);
    fake.fireScroll(true); // leading publish deferred via queueMicrotask (never sync in Monaco event)
    expect(awareness.setLocalState).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(awareness.setLocalState).toHaveBeenCalledTimes(1);
    expect(awareness.setLocalState).toHaveBeenCalledWith(
      expect.objectContaining({
        viewportTopLine: 12,
        viewportBottomLine: 31,
      })
    );

    awareness.setLocalState.mockClear();
    vi.advanceTimersByTime(30);
    fake.setVisibleRange(25, 44);
    fake.fireScroll(true);
    vi.advanceTimersByTime(20);
    fake.setVisibleRange(40, 59);
    fake.fireScroll(true);
    await Promise.resolve();
    expect(awareness.setLocalState).not.toHaveBeenCalled();

    // Trailing fires precisely at 100ms mark with latest bounds (40..59) in one atomic call
    vi.advanceTimersByTime(50);
    expect(awareness.setLocalState).toHaveBeenCalledTimes(1);
    expect(awareness.setLocalState).toHaveBeenCalledWith(
      expect.objectContaining({
        viewportTopLine: 40,
        viewportBottomLine: 59,
      })
    );

    // Cursor selection callback also defers awareness.setLocalState asynchronously
    // so y-monaco deltaDecorations() can never re-enter synchronously.
    awareness.setLocalState.mockClear();
    vi.advanceTimersByTime(FOLLOW_VIEWPORT_THROTTLE_MS);
    fake.fireCursor();
    expect(awareness.setLocalState).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(awareness.setLocalState).toHaveBeenCalledTimes(1);
    expect(awareness.setLocalState).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorUpdatedAt: expect.any(Number),
      })
    );

    unmount();
    doc.destroy();
  });

  it("tracks viewportTopLine via setScrollTop without snapping back to older cursor, and reveals newer off-screen cursor", () => {
    const doc = new Y.Doc();
    doc.getText("code").insert(0, "a".repeat(1200));
    const awareness = createFakeAwareness(doc.clientID);
    const provider = { awareness } as unknown as HocuspocusProvider;
    const fake = createFakeEditor();
    const onStopFollow = vi.fn();

    const headRel = Y.createRelativePositionFromTypeIndex(doc.getText("code"), 50); // line 6
    const remoteClientId = doc.clientID + 99;
    awareness.states.set(remoteClientId, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 80,
      viewportUpdatedAt: 2000,
      cursorUpdatedAt: 1000, // older cursor!
      selection: { head: headRel },
    });

    renderHook(() =>
      useFollowMode({
        editor: fake.editor,
        doc,
        provider,
        followingTarget: { memberId: "target-1", displayName: "Alice" },
        onStopFollow,
      })
    );

    // Primary scroll tracks line 80; stale cursor at line 6 must NOT snap back
    expect(fake.mocks.setScrollTop).toHaveBeenCalledWith((80 - 1) * 20, 0);
    expect(fake.mocks.revealLineInCenterIfOutsideViewport).not.toHaveBeenCalled();

    // Newer cursor movement outside projected range [80..99] triggers reveal
    awareness.states.set(remoteClientId, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 80,
      viewportUpdatedAt: 2000,
      cursorUpdatedAt: 3000,
      selection: { head: headRel },
    });
    act(() => {
      awareness.emitChange();
    });
    expect(fake.mocks.revealLineInCenterIfOutsideViewport).toHaveBeenCalledWith(6, 0);

    // Programmatic scroll events must NOT trigger exit
    fake.fireScroll(true);
    expect(onStopFollow).not.toHaveBeenCalled();

    // Modifiers, lock/function keys & Ctrl/Meta/Alt shortcuts must NOT exit
    fake.fireKeyDown({ key: "Shift" });
    fake.fireKeyDown({ key: "CapsLock" });
    fake.fireKeyDown({ key: "NumLock" });
    fake.fireKeyDown({ key: "F1" });
    fake.fireKeyDown({ key: "k", metaKey: true });
    fake.fireKeyDown({ key: "k", ctrlKey: true });
    fake.fireKeyDown({ key: "Tab", altKey: true });
    expect(onStopFollow).not.toHaveBeenCalled();

    // Passive capture wheel/touchmove registered so Monaco stopPropagation cannot swallow exit
    expect(fake.addSpy).toHaveBeenCalledWith("wheel", expect.any(Function), {
      passive: true,
      capture: true,
    });
    expect(fake.addSpy).toHaveBeenCalledWith("touchmove", expect.any(Function), {
      passive: true,
      capture: true,
    });

    // Real wheel / Escape exits cleanly
    fake.domNode.dispatchEvent(new Event("wheel"));
    expect(onStopFollow).toHaveBeenCalledTimes(1);
    fake.fireKeyDown({ key: "Escape" });
    expect(onStopFollow).toHaveBeenCalledTimes(2);

    doc.destroy();
  });

  it("picks freshest active tab when target has multiple awareness clientIds", () => {
    const doc = new Y.Doc();
    const awareness = createFakeAwareness(doc.clientID);
    const provider = { awareness } as unknown as HocuspocusProvider;
    const fake = createFakeEditor();

    awareness.states.set(doc.clientID + 1, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 10,
      viewportUpdatedAt: 100,
    });
    awareness.states.set(doc.clientID + 2, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 55,
      viewportUpdatedAt: 500,
    });

    renderHook(() =>
      useFollowMode({
        editor: fake.editor,
        doc,
        provider,
        followingTarget: { memberId: "target-1", displayName: "Alice" },
      })
    );

    expect(fake.mocks.setScrollTop).toHaveBeenCalledWith((55 - 1) * 20, 0);
    doc.destroy();
  });

  it("keeps target's visible cursor in view on a shorter follower viewport even after a tiny target scroll", () => {
    const doc = new Y.Doc();
    doc.getText("code").insert(0, "a".repeat(1200));
    const awareness = createFakeAwareness(doc.clientID);
    const provider = { awareness } as unknown as HocuspocusProvider;
    const fake = createFakeEditor();
    // Shorter follower viewport sees only 12 lines
    fake.setVisibleRange(1, 12);

    // Target cursor at line 21 (offset 200 -> Math.floor(200/10)+1 = 21)
    const headRel = Y.createRelativePositionFromTypeIndex(doc.getText("code"), 200);
    const remoteClientId = doc.clientID + 42;

    // Target can see lines 3..29 (including cursor at 21), and viewportUpdatedAt > cursorUpdatedAt
    awareness.states.set(remoteClientId, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 3,
      viewportBottomLine: 29,
      viewportUpdatedAt: 2500,
      cursorUpdatedAt: 1000,
      selection: { head: headRel },
    });

    renderHook(() =>
      useFollowMode({
        editor: fake.editor,
        doc,
        provider,
        followingTarget: { memberId: "target-1", displayName: "Alice" },
      })
    );

    // Must keep line 21 visible rather than snapping back to 3..14
    expect(fake.mocks.revealLineInCenterIfOutsideViewport).toHaveBeenCalledWith(21, 0);
    expect(fake.mocks.setScrollTop).not.toHaveBeenCalled();

    // Now target deliberately scrolls away (lines 90..116, cursor 21 no longer visible to target)
    fake.mocks.revealLineInCenterIfOutsideViewport.mockClear();
    awareness.states.set(remoteClientId, {
      user: { memberId: "target-1", name: "Alice" },
      viewportTopLine: 90,
      viewportBottomLine: 116,
      viewportUpdatedAt: 4000,
      cursorUpdatedAt: 1000,
      selection: { head: headRel },
    });
    act(() => {
      awareness.emitChange();
    });

    expect(fake.mocks.setScrollTop).toHaveBeenCalledWith((90 - 1) * 20, 0);
    expect(fake.mocks.revealLineInCenterIfOutsideViewport).not.toHaveBeenCalled();

    doc.destroy();
  });
});
