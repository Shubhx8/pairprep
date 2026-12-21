import { describe, it, expect, vi } from "vitest";
import {
  computeEditorLineHeight,
  FONT_CATALOG,
  getFontStack,
  loadEditorFont,
} from "../fontLoader.js";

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

  it("awaits document.fonts.load for 400 and 500 weights before resolving", async () => {
    const order: string[] = [];
    const loadSpy = vi.fn(async (descriptor: string) => {
      order.push(`load:${descriptor}`);
      return [] as FontFace[];
    });

    const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        load: loadSpy,
        get ready() {
          return Promise.resolve().then(() => {
            order.push("ready");
          });
        },
      },
    });

    try {
      await loadEditorFont("system");
      expect(loadSpy).not.toHaveBeenCalled();

      await loadEditorFont("fira-code");
      expect(loadSpy).toHaveBeenCalledWith('400 14px "Fira Code"');
      expect(loadSpy).toHaveBeenCalledWith('500 14px "Fira Code"');
      expect(order.indexOf("ready")).toBeGreaterThan(
        order.indexOf('load:400 14px "Fira Code"')
      );
      expect(order.indexOf("ready")).toBeGreaterThan(
        order.indexOf('load:500 14px "Fira Code"')
      );
    } finally {
      if (originalFonts) {
        Object.defineProperty(document, "fonts", originalFonts);
      } else {
        delete (document as unknown as { fonts?: unknown }).fonts;
      }
    }
  });
});
