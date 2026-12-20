import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  formatTypingLabel,
  getInitial,
  hexToRgba,
  loadHighlightsEnabled,
  saveHighlightsEnabled,
  LIVE_HIGHLIGHTS_STORAGE_KEY,
  NEUTRAL_AUTHOR_INITIAL,
} from "../liveIndicatorHelpers.js";
import {
  PARTICIPANT_PALETTE,
  getParticipantColor,
  getReadableForeground,
} from "@pairprep/shared";

describe("liveIndicatorHelpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  describe("formatTypingLabel", () => {
    it("returns empty string for zero names or whitespace-only entries", () => {
      expect(formatTypingLabel([])).toBe("");
      expect(formatTypingLabel(["", "   "])).toBe("");
    });

    it("formats single, pair, and 3+ participant names per LIVE-3", () => {
      expect(formatTypingLabel(["Meera"])).toBe("Meera is typing");
      expect(formatTypingLabel(["Meera", "Rohan"])).toBe("Meera and Rohan are typing");
      expect(formatTypingLabel(["Meera", "Rohan", "Asha"])).toBe(
        "Meera, Rohan and 1 other are typing"
      );
      expect(formatTypingLabel(["Meera", "Rohan", "Asha", "Dev"])).toBe(
        "Meera, Rohan and 2 others are typing"
      );
    });

    it("deduplicates duplicate display names", () => {
      expect(formatTypingLabel(["Meera", "Meera"])).toBe("Meera is typing");
      expect(formatTypingLabel(["Meera", "Rohan", "Meera"])).toBe(
        "Meera and Rohan are typing"
      );
    });
  });

  describe("getInitial", () => {
    it("returns uppercase grapheme initial or neutral ? fallback", () => {
      expect(getInitial("meera")).toBe("M");
      expect(getInitial("  rohan")).toBe("R");
      expect(getInitial("")).toBe(NEUTRAL_AUTHOR_INITIAL);
      expect(getInitial("Someone")).toBe(NEUTRAL_AUTHOR_INITIAL);
    });
  });

  describe("hexToRgba", () => {
    it("converts valid 6-digit hex and falls back for invalid strings", () => {
      expect(hexToRgba("#0072B2", 0.25)).toBe("rgba(0, 114, 178, 0.25)");
      expect(hexToRgba("invalid", 0.25)).toBe("rgba(129, 144, 166, 0.25)");
    });
  });

  describe("localStorage highlights toggle", () => {
    it("defaults to true and persists false/true across reads", () => {
      expect(loadHighlightsEnabled()).toBe(true);
      saveHighlightsEnabled(false);
      expect(window.localStorage.getItem(LIVE_HIGHLIGHTS_STORAGE_KEY)).toBe("false");
      expect(loadHighlightsEnabled()).toBe(false);
      saveHighlightsEnabled(true);
      expect(loadHighlightsEnabled()).toBe(true);
    });

    it("fails safely when localStorage throws", () => {
      const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });
      expect(loadHighlightsEnabled()).toBe(true);
      spy.mockRestore();
    });
  });

  describe("shared palette helpers", () => {
    it("assigns deterministic Okabe-Ito colors independent of list position", () => {
      const c1 = getParticipantColor("member-abc");
      const c2 = getParticipantColor("member-abc");
      expect(c1).toBe(c2);
      expect(PARTICIPANT_PALETTE).toContain(c1);
    });

    it("selects white foreground for #0072B2 and dark #090d16 for light Okabe-Ito colors", () => {
      expect(getReadableForeground("#0072B2")).toBe("#ffffff");
      expect(getReadableForeground("#E69F00")).toBe("#090d16");
      expect(getReadableForeground("#56B4E9")).toBe("#090d16");
    });
  });
});
