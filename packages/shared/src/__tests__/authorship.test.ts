import { describe, it, expect } from "vitest";
import {
  SYSTEM_ACTOR_ID,
  UNKNOWN_ACTOR_ID,
  buildAuthorLabelSuffixes,
  computeContributionBreakdown,
  computeLargestRemainderPcts,
  computeLineAuthors,
  formatAuthorDisplayLabel,
  type AuthorInfo,
  type AuthorshipSegment,
} from "../authorship/index.js";
import {
  DEFAULT_EDITOR_SETTINGS,
  UserEditorSettingsSchema,
  UserSettingsSchema,
  mergeUserSettings,
} from "../settings/index.js";

const AUTHORS: AuthorInfo[] = [
  {
    actorId: "u-alice",
    displayName: "Alice",
    isGuest: false,
    color: "#0072B2",
    initial: "A",
  },
  {
    actorId: "u-bob",
    displayName: "Bob",
    isGuest: false,
    color: "#E69F00",
    initial: "B",
  },
  {
    actorId: "u-carol",
    displayName: "Carol",
    isGuest: false,
    color: "#009E73",
    initial: "C",
  },
];

describe("T23 @pairprep/shared/authorship", () => {
  it("rounds shares via largest remainder so 3 equal authors sum to exactly 100.0", () => {
    const pcts = computeLargestRemainderPcts([1, 1, 1]);
    expect(pcts).toEqual([33.4, 33.3, 33.3]);
    expect(pcts.reduce((a, b) => a + b, 0)).toBeCloseTo(100.0, 1);

    expect(computeLargestRemainderPcts([0, 0, 0])).toEqual([0, 0, 0]);
    expect(computeLargestRemainderPcts([])).toEqual([]);
  });

  it("matches hand-computed 3-author breakdown, excludes SYSTEM_ACTOR_ID and blank lines", () => {
    const segments: AuthorshipSegment[] = [
      {
        actorId: SYSTEM_ACTOR_ID,
        startOffset: 0,
        length: 16,
        text: "def solve():\n   \n",
      },
      {
        actorId: "u-alice",
        startOffset: 16,
        length: 12,
        text: "    x = 1\n  ",
      },
      {
        actorId: "u-bob",
        startOffset: 28,
        length: 10,
        text: "  y = 2\n  ",
      },
      {
        actorId: "u-carol",
        startOffset: 38,
        length: 14,
        text: "  return x + y",
      },
    ];

    const breakdown = computeContributionBreakdown(segments, AUTHORS);

    // System starter text excluded from human totals
    expect(breakdown.totalChars).toBe(12 + 10 + 14); // 36
    // Blank line excluded; starter-only line excluded; 3 human lines counted
    expect(breakdown.totalLines).toBe(3);

    const charSum = breakdown.entries.reduce((s, e) => s + e.charPct, 0);
    const lineSum = breakdown.entries.reduce((s, e) => s + e.linePct, 0);
    expect(Math.abs(charSum - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(lineSum - 100)).toBeLessThanOrEqual(1);
    expect(charSum).toBeCloseTo(100.0, 1);
    expect(lineSum).toBeCloseTo(100.0, 1);

    const alice = breakdown.entries.find((e) => e.actorId === "u-alice")!;
    const bob = breakdown.entries.find((e) => e.actorId === "u-bob")!;
    const carol = breakdown.entries.find((e) => e.actorId === "u-carol")!;
    expect(alice.chars).toBe(12);
    expect(bob.chars).toBe(10);
    expect(carol.chars).toBe(14);
    expect(alice.lines).toBe(1);
    expect(bob.lines).toBe(1);
    expect(carol.lines).toBe(1);

    // Line metadata accurately flags starter-only, blank, and mixed lines
    expect(breakdown.lineAuthors[0]!.isStarterOnly).toBe(true);
    expect(breakdown.lineAuthors[0]!.dominantActorId).toBe(SYSTEM_ACTOR_ID);
    expect(breakdown.lineAuthors[1]!.isBlank).toBe(true);
    // Lines 3 & 4 each have whitespace from previous actor + code from next actor -> check dominant
    expect(breakdown.lineAuthors[3]!.dominantActorId).toBe("u-bob");
    expect(breakdown.lineAuthors[4]!.dominantActorId).toBe("u-carol");
  });

  it("handles mixed lines deterministically and maps unmapped actors to UNKNOWN_ACTOR_ID", () => {
    const lineAuthors = computeLineAuthors([
      { actorId: "u-bob", startOffset: 0, length: 4, text: "abcd" },
      { actorId: "u-alice", startOffset: 4, length: 4, text: "efgh" },
    ]);
    expect(lineAuthors).toHaveLength(1);
    expect(lineAuthors[0]!.isMixed).toBe(true);
    // Tie break: lexicographically smaller actorId ("u-alice" < "u-bob")
    expect(lineAuthors[0]!.dominantActorId).toBe("u-alice");
    expect(lineAuthors[0]!.actorIds).toEqual(["u-bob", "u-alice"]);

    const unknownBreakdown = computeContributionBreakdown(
      [{ actorId: "", startOffset: 0, length: 5, text: "hello" }],
      AUTHORS
    );
    expect(unknownBreakdown.entries[0]!.actorId).toBe(UNKNOWN_ACTOR_ID);
    expect(unknownBreakdown.entries[0]!.displayName).toBe("Unknown");
  });

  it("returns zeroed breakdown for empty document without NaN", () => {
    const empty = computeContributionBreakdown([], AUTHORS);
    expect(empty.totalChars).toBe(0);
    expect(empty.totalLines).toBe(0);
    expect(empty.entries).toEqual([]);
    expect(empty.lineAuthors).toEqual([]);
  });

  it("disambiguates duplicate guest names deterministically with #1/#2 suffixes (ATTR-8)", () => {
    const suffixes = buildAuthorLabelSuffixes([
      { actorId: "guest-b", displayName: "Sam" },
      { actorId: "guest-a", displayName: "Sam" },
      { actorId: "user-1", displayName: "Alice" },
    ]);
    expect(suffixes.get("guest-a")).toBe("#1");
    expect(suffixes.get("guest-b")).toBe("#2");
    expect(suffixes.has("user-1")).toBe(false);
    expect(formatAuthorDisplayLabel({ displayName: "Sam", labelSuffix: "#1" })).toBe(
      "Sam #1"
    );
  });

  it("adds editor.showAuthors default false while keeping USER_SETTINGS_VERSION = 1", () => {
    expect(DEFAULT_EDITOR_SETTINGS.showAuthors).toBe(false);
    expect(UserEditorSettingsSchema.parse({}).showAuthors).toBe(false);
    expect(UserEditorSettingsSchema.parse({ showAuthors: true }).showAuthors).toBe(true);

    // Legacy version 1 doc without showAuthors merges cleanly to false
    const legacy = mergeUserSettings({
      version: 1,
      editor: { minimap: true, liveHighlights: false },
    });
    expect(legacy.version).toBe(1);
    expect(legacy.editor.minimap).toBe(true);
    expect(legacy.editor.liveHighlights).toBe(false);
    expect(legacy.editor.showAuthors).toBe(false);

    // Strict schema still rejects unknown fields
    expect(() =>
      UserSettingsSchema.parse({
        version: 1,
        editor: { showAuthors: true, unknownKey: 1 },
      })
    ).toThrow();
  });
});
