import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
});

if (
  typeof document !== "undefined" &&
  typeof document.queryCommandSupported !== "function"
) {
  document.queryCommandSupported = () => false;
}

if (typeof globalThis.ClipboardItem === "undefined") {
  globalThis.ClipboardItem = class ClipboardItem {
    constructor(public items: Record<string, unknown>) {}
  } as unknown as typeof ClipboardItem;
}

if (typeof navigator !== "undefined" && !navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    writable: true,
    value: {
      writeText: async () => {},
      write: async (items?: Array<{ items?: Record<string, unknown> }>) => {
        if (Array.isArray(items)) {
          for (const item of items) {
            const p = item?.items?.["text/plain"];
            if (p && typeof (p as Promise<unknown>).catch === "function") {
              void (p as Promise<unknown>).catch(() => {});
            }
          }
        }
      },
      readText: async () => "",
    },
  });
}

if (typeof window !== "undefined") {
  // Polyfill matchMedia
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  // Polyfill ResizeObserver
  class ResizeObserverPolyfill {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = window.ResizeObserver || ResizeObserverPolyfill;

  // Polyfill IntersectionObserver
  class IntersectionObserverPolyfill {
    readonly root: Element | null = null;
    readonly rootMargin: string = "";
    readonly thresholds: ReadonlyArray<number> = [];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  window.IntersectionObserver =
    window.IntersectionObserver ||
    (IntersectionObserverPolyfill as unknown as typeof IntersectionObserver);

  // Polyfill HTMLCanvasElement.prototype.getContext for Monaco editor in jsdom
  if (typeof HTMLCanvasElement !== "undefined") {
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        fillRect: () => {},
        clearRect: () => {},
        getImageData: () => ({ data: [] }),
        putImageData: () => {},
        createImageData: () => [],
        setTransform: () => {},
        drawImage: () => {},
        save: () => {},
        fillText: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        stroke: () => {},
        translate: () => {},
        scale: () => {},
        rotate: () => {},
        arc: () => {},
        fill: () => {},
        measureText: () => ({ width: 0 }),
        transform: () => {},
        rect: () => {},
        clip: () => {},
      } as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  }
}
