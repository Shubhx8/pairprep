import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import * as Y from "yjs";
import { SYSTEM_ACTOR_ID, UNKNOWN_ACTOR_ID } from "@pairprep/shared/authorship";
import {
  buildAuthorshipSegments,
  findSegmentAtOffset,
  useAuthorship,
} from "../useAuthorship.js";

describe("useAuthorship helpers & hook gating", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("walks Y.Text linked list across 3 authors + starter code, excluding deleted text", () => {
    const doc = new Y.Doc();
    doc.clientID = 1;
    doc.getText("code").insert(0, "def f():\n");

    const docA = new Y.Doc();
    docA.clientID = 101;
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(doc));
    docA.getText("code").insert(docA.getText("code").length, "  a = 1\n");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(docA));

    const docB = new Y.Doc();
    docB.clientID = 202;
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(doc));
    docB.getText("code").insert(docB.getText("code").length, "  b = 2\n");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(docB));

    // Delete part of Alice's edit — must not appear in live authorship view
    doc.getText("code").delete(9, 2); // deletes leading "  "

    const clientMap = new Map<number, string>([
      [1, SYSTEM_ACTOR_ID],
      [101, "actor-alice"],
      [202, "actor-bob"],
    ]);

    const { segments, unknownClientIds } = buildAuthorshipSegments(
      doc.getText("code"),
      clientMap
    );

    expect(unknownClientIds).toEqual([]);
    expect(segments.map((s) => ({ actorId: s.actorId, text: s.text }))).toEqual([
      { actorId: SYSTEM_ACTOR_ID, text: "def f():\n" },
      { actorId: "actor-alice", text: "a = 1\n" },
      { actorId: "actor-bob", text: "  b = 2\n" },
    ]);

    expect(findSegmentAtOffset(segments, 0)?.actorId).toBe(SYSTEM_ACTOR_ID);
    expect(findSegmentAtOffset(segments, 9)?.actorId).toBe("actor-alice");
    expect(findSegmentAtOffset(segments, 16)?.actorId).toBe("actor-bob");
    expect(findSegmentAtOffset(segments, 999)).toBeNull();

    doc.destroy();
    docA.destroy();
    docB.destroy();
  });

  it("reports genuinely unmapped clientIds without treating SYSTEM_ACTOR_ID as unknown", () => {
    const doc = new Y.Doc();
    doc.clientID = 9;
    doc.getText("code").insert(0, "starter ");

    const rogueDoc = new Y.Doc();
    rogueDoc.clientID = 999;
    Y.applyUpdate(rogueDoc, Y.encodeStateAsUpdate(doc));
    rogueDoc.getText("code").insert(8, "mystery");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(rogueDoc));

    const { segments, unknownClientIds } = buildAuthorshipSegments(
      doc.getText("code"),
      new Map([[9, SYSTEM_ACTOR_ID]])
    );
    expect(unknownClientIds).toEqual([999]);
    expect(segments[0]!.actorId).toBe(SYSTEM_ACTOR_ID);
    expect(segments[1]!.actorId).toBe(UNKNOWN_ACTOR_ID);

    doc.destroy();
    rogueDoc.destroy();
  });

  it("makes zero fetch calls and zero walks when showAuthors is false", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const doc = new Y.Doc();
    doc.getText("code").insert(0, "hello");

    const { result, rerender } = renderHook(
      ({ show }) =>
        useAuthorship({
          editor: null,
          monacoApi: null,
          doc,
          roomSlug: "test-room",
          language: "python",
          showAuthors: show,
        }),
      { initialProps: { show: false } }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.breakdown.totalChars).toBe(0);
    expect(result.current.activeAuthorReadout).toBeNull();

    act(() => {
      doc.getText("code").insert(5, " world");
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    rerender({ show: false });
    expect(fetchSpy).not.toHaveBeenCalled();

    doc.destroy();
  });
});
