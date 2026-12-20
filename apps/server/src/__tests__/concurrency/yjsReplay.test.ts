import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createSeededPrng } from "./helpers.js";

function fisherYatesShuffle<T>(items: T[], rand: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

describe("T12 Yjs Duplicate & Out-of-Order Update Replay (CONC-2)", () => {
  it("replaying every update twice and shuffled out-of-order equals single in-order delivery", () => {
    const rand = createSeededPrng(0x20261220);
    const clients = Array.from({ length: 6 }, () => new Y.Doc());
    const updateLog: Uint8Array[] = [];

    // Capture every incremental update emitted by any of the 6 clients
    for (const doc of clients) {
      doc.on("update", (update: Uint8Array) => {
        updateLog.push(new Uint8Array(update));
      });
    }

    // Generate 180 mixed inserts, multi-line pastes, deletes, and partial cross-syncs
    const snippets = [
      "const a = 1;\n",
      "def solve(x):\n    return x * 2\n",
      "// concurrent comment\n",
      "for (let i = 0; i < 3; i++) {}\n",
      "αβγ🚀",
    ];

    for (let step = 0; step < 180; step++) {
      const idx = Math.floor(rand() * clients.length);
      const doc = clients[idx]!;
      const text = doc.getText("monaco");
      const len = text.length;

      if (len > 10 && rand() < 0.3) {
        const pos = Math.floor(rand() * (len - 1));
        const delLen = 1 + Math.floor(rand() * Math.min(8, len - pos));
        text.delete(pos, delLen);
      } else {
        const pos = Math.floor(rand() * (len + 1));
        const snippet =
          rand() < 0.4
            ? snippets[Math.floor(rand() * snippets.length)]!
            : `[C${idx}:${step}]`;
        text.insert(pos, snippet);
      }

      // Periodically sync two random peers so causal chains develop across clients
      if (step % 7 === 0) {
        const peerA = clients[Math.floor(rand() * clients.length)]!;
        const peerB = clients[Math.floor(rand() * clients.length)]!;
        if (peerA !== peerB) {
          const stateA = Y.encodeStateAsUpdate(peerA);
          const stateB = Y.encodeStateAsUpdate(peerB);
          Y.applyUpdate(peerB, stateA);
          Y.applyUpdate(peerA, stateB);
        }
      }
    }

    expect(updateLog.length).toBeGreaterThan(150);

    // Reference: single in-order application
    const reference = new Y.Doc();
    for (const u of updateLog) {
      Y.applyUpdate(reference, u);
    }
    const referenceText = reference.getText("monaco").toString();
    const referenceState = Y.encodeStateAsUpdate(reference);

    // Duplicate + out-of-order replay: every update emitted TWICE and shuffled
    const doubledShuffled = fisherYatesShuffle([...updateLog, ...updateLog], rand);
    const replayed = new Y.Doc();
    for (const u of doubledShuffled) {
      Y.applyUpdate(replayed, u);
    }

    expect(replayed.getText("monaco").toString()).toBe(referenceText);
    expect(Buffer.from(Y.encodeStateAsUpdate(replayed))).toEqual(
      Buffer.from(referenceState)
    );

    // Re-applying every update a third time in reverse order remains completely unchanged
    for (let i = updateLog.length - 1; i >= 0; i--) {
      Y.applyUpdate(replayed, updateLog[i]!);
    }
    expect(replayed.getText("monaco").toString()).toBe(referenceText);
    expect(Buffer.from(Y.encodeStateAsUpdate(replayed))).toEqual(
      Buffer.from(referenceState)
    );

    // All 6 source docs converge to the exact same reference once fully merged
    for (const doc of clients) {
      Y.applyUpdate(doc, referenceState);
      expect(doc.getText("monaco").toString()).toBe(referenceText);
    }
  });
});
