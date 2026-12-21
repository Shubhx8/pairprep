import { describe, it, expect } from "vitest";
import { computeEditorLineHeight, FONT_CATALOG, getFontStack } from "../fontLoader.js";

describe("fontLoader lineHeight & stacks", () => {
  it("computes strictly distinct lineHeight values (compact < normal < relaxed) at every size 10..32", () => {
    expect(computeEditorLineHeight(14, "compact")).toBe(16);
    expect(computeEditorLineHeight(14, "normal")).toBe(19);
    expect(computeEditorLineHeight(14, "relaxed")).toBe(24);

    for (let size = 10; size <= 32; size += 1) {
      const compact = computeEditorLineHeight(size, "compact");
      const normal = computeEditorLineHeight(size, "normal");
      const relaxed = computeEditorLineHeight(size, "relaxed");
      expect(compact, `size=${size}`).toBeLessThan(normal);
      expect(normal, `size=${size}`).toBeLessThan(relaxed);
    }
  });

  it("includes all 6 open-licensed fonts plus system default", () => {
    expect(FONT_CATALOG).toHaveLength(7);
    for (const meta of FONT_CATALOG) {
      expect(getFontStack(meta.id)).toBe(meta.cssFamily);
    }
  });
});
