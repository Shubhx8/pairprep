import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { SYSTEM_ACTOR_ID } from "@pairprep/shared/authorship";
import {
  formatDurationClock,
  formatShortIdleSkip,
  type ReplayUpdateDto,
} from "@pairprep/shared/replay";
import { ReplayEngine } from "../replayEngine.js";

function makeUpdateRow(
  seq: number,
  tsIso: string,
  authorId: string,
  update: Uint8Array
): ReplayUpdateDto {
  return {
    seq,
    ts: tsIso,
    authorId,
    updateB64: Buffer.from(update).toString("base64"),
  };
}

describe("ReplayEngine (T24 RP-2, RP-4, ATTR-6, PR #42 multi-language)", () => {
  it("tracks PR #42 per-language buffers, preserves Starter/Alice/Bob ATTR-6 authorship, and scrubs forward/backward accurately", () => {
    const serverDoc = new Y.Doc();
    const aliceDoc = new Y.Doc();
    const bobDoc = new Y.Doc();

    const authors = [
      {
        actorId: "alice",
        displayName: "Alice",
        isGuest: false,
        color: "#0072B2",
        initial: "A",
      },
      {
        actorId: "bob",
        displayName: "Bob",
        isGuest: false,
        color: "#E69F00",
        initial: "B",
      },
    ];
    const clientMap: Record<string, string> = {
      [String(serverDoc.clientID)]: SYSTEM_ACTOR_ID,
      [String(aliceDoc.clientID)]: "alice",
      [String(bobDoc.clientID)]: "bob",
    };

    const updates: ReplayUpdateDto[] = [];
    let seq = 1;
    const record = (authorId: string, doc: Y.Doc, fn: () => void, sec: number) => {
      const cap: Uint8Array[] = [];
      const h = (u: Uint8Array) => cap.push(u);
      doc.on("update", h);
      fn();
      doc.off("update", h);
      const merged = Y.mergeUpdates(cap);
      Y.applyUpdate(serverDoc, merged);
      Y.applyUpdate(aliceDoc, merged);
      Y.applyUpdate(bobDoc, merged);
      updates.push(
        makeUpdateRow(
          seq++,
          new Date(Date.UTC(2026, 11, 29, 10, 0, sec)).toISOString(),
          authorId,
          merged
        )
      );
    };

    record(
      "system:problem_change",
      serverDoc,
      () => {
        serverDoc.transact(() => {
          serverDoc.getText("code:p1:python").insert(0, "class Solution:\n    pass\n");
          serverDoc.getText("code:p1:cpp").insert(0, "class Solution {\n};\n");
          serverDoc.getMap("roomConfig").set("activeProblemId", "p1");
          serverDoc.getMap("roomConfig").set("language", "python");
        });
      },
      0
    );
    record(
      "alice",
      aliceDoc,
      () => {
        const y = aliceDoc.getText("code:p1:python");
        y.insert(y.length, "# alice 🚀\r\n");
      },
      2
    );
    record(
      "alice",
      aliceDoc,
      () => {
        aliceDoc.getMap("roomConfig").set("language", "cpp");
      },
      4
    );
    record(
      "bob",
      bobDoc,
      () => {
        const y = bobDoc.getText("code:p1:cpp");
        y.insert(y.length, "// bob cpp\n");
      },
      6
    );
    record(
      "bob",
      bobDoc,
      () => {
        bobDoc.getMap("roomConfig").set("language", "python");
      },
      8
    );

    const engine = new ReplayEngine({
      language: "python",
      authors,
      clientMap,
      baseSnapshot: null,
      updates,
    });

    // Step 0: Python Starter only (0 human entries)
    const f0 = engine.seekToIndex(0);
    expect(f0.language).toBe("python");
    expect(f0.fieldName).toBe("code:p1:python");
    expect(f0.breakdown.entries).toHaveLength(0);

    // Step 1: Alice edited Python (100% Alice, Starter untinted)
    const f1 = engine.seekToIndex(1);
    expect(f1.code).toContain("# alice 🚀\r\n");
    expect(f1.breakdown.entries.map((e) => e.actorId)).toEqual(["alice"]);
    expect(f1.changedLines.size).toBeGreaterThan(0);

    // Step 2: Switched to C++ (0% human — C++ starter intact!)
    const f2 = engine.seekToIndex(2);
    expect(f2.language).toBe("cpp");
    expect(f2.fieldName).toBe("code:p1:cpp");
    expect(f2.breakdown.entries).toHaveLength(0);

    // Step 3: Bob edited C++
    const f3 = engine.seekToIndex(3);
    expect(f3.breakdown.entries.map((e) => e.actorId)).toEqual(["bob"]);

    // Step 4: Back to Python (Alice & Starter preserved byte-for-byte!)
    const f4 = engine.seekToIndex(4);
    expect(f4.language).toBe("python");
    expect(f4.breakdown.entries.map((e) => e.actorId)).toEqual(["alice"]);
    expect(engine.getCurrentRawText()).toBe(
      serverDoc.getText("code:p1:python").toString()
    );

    // Backward scrub back to Step 0
    const back = engine.seekToIndex(0);
    expect(back.code).toBe("class Solution:\n    pass\n");
    expect(back.breakdown.entries).toHaveLength(0);

    engine.destroy();
    serverDoc.destroy();
    aliceDoc.destroy();
    bobDoc.destroy();
  });

  it("supports legacy doc.getText('code') rooms and safe clock/skip formatters", () => {
    const doc = new Y.Doc();
    const cap: Uint8Array[] = [];
    doc.on("update", (u: Uint8Array) => cap.push(u));
    doc.getText("code").insert(0, "print('legacy')\n");

    const engine = new ReplayEngine({
      language: "python",
      authors: [],
      clientMap: { [String(doc.clientID)]: "u1" },
      baseSnapshot: null,
      updates: [makeUpdateRow(1, "2026-12-29T10:00:00Z", "u1", Y.mergeUpdates(cap))],
    });
    const f = engine.seekToIndex(0);
    expect(f.fieldName).toBe("code");
    expect(f.code).toBe("print('legacy')\n");
    engine.destroy();
    doc.destroy();

    expect(formatDurationClock(Number.NaN)).toBe("00:00");
    expect(formatDurationClock(65_000)).toBe("01:05");
    expect(formatDurationClock(3_665_000)).toBe("01:01:05");
    expect(formatShortIdleSkip(42_000)).toBe("Skipped 42s");
    expect(formatShortIdleSkip(95_000)).toBe("Skipped 1m 35s");
  });

  it("normalizes out-of-order timestamps monotonically so scrubbing to end lands on the final update", () => {
    const doc = new Y.Doc();
    const updates: ReplayUpdateDto[] = [];
    const timestamps = [
      "2026-12-29T10:00:10.000Z",
      "2026-12-29T10:00:25.000Z",
      "2026-12-29T10:00:18.000Z", // out-of-order clock dip
      "2026-12-29T10:00:22.000Z", // still below earlier peak (25s)
    ];

    timestamps.forEach((tsIso, idx) => {
      const cap: Uint8Array[] = [];
      const h = (u: Uint8Array) => cap.push(u);
      doc.on("update", h);
      const y = doc.getText("code:freeform:python");
      y.insert(y.length, `line-${idx + 1}\n`);
      doc.off("update", h);
      updates.push(makeUpdateRow(idx + 1, tsIso, "u1", Y.mergeUpdates(cap)));
    });

    const engine = new ReplayEngine({
      language: "python",
      authors: [],
      clientMap: { [String(doc.clientID)]: "u1" },
      baseSnapshot: null,
      updates,
    });

    const endMs = engine.getEndTsMs();
    expect(endMs).toBe(Date.parse("2026-12-29T10:00:25.000Z"));
    expect(engine.findIndexForTimestamp(endMs)).toBe(updates.length - 1);

    const finalFrame = engine.seekToIndex(engine.findIndexForTimestamp(endMs));
    expect(finalFrame.index).toBe(updates.length - 1);
    expect(finalFrame.code).toBe("line-1\nline-2\nline-3\nline-4\n");

    engine.destroy();
    doc.destroy();
  });
});
