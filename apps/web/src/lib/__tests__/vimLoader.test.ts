import { describe, it, expect, vi, afterEach } from "vitest";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import { attachVimMode } from "../vimLoader.js";

describe("vimLoader", () => {
  let editor: monaco.editor.IStandaloneCodeEditor | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (editor) {
      editor.dispose();
      editor = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
      container = null;
    }
    vi.restoreAllMocks();
  });

  it("resolves monaco-vim dynamically, attaches status node, and resets cursor options on dispose", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const statusBarNode = document.createElement("div");

    editor = monaco.editor.create(container, {
      value: "def hello():\n  return 1\n",
      language: "python",
      minimap: { enabled: false },
      automaticLayout: false,
    });

    const session = await attachVimMode(editor, statusBarNode);
    expect(statusBarNode.textContent?.toUpperCase()).toContain("NORMAL");

    const updateSpy = vi.spyOn(editor, "updateOptions");
    session.dispose();

    expect(statusBarNode.textContent).toBe("");
    expect(updateSpy).toHaveBeenCalledWith({
      cursorStyle: "line",
      cursorWidth: 0,
      cursorBlinking: "blink",
    });
  });
});
