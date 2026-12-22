import type * as monaco from "monaco-editor";

export interface AttachedVimSession {
  dispose: () => void;
}

/**
 * Dynamically loads monaco-vim and attaches it to the mounted Monaco editor.
 * Zero monaco-vim code is downloaded unless Vim mode is explicitly enabled.
 */
export async function attachVimMode(
  editor: monaco.editor.IStandaloneCodeEditor,
  statusBarNode: HTMLElement | null,
  onWriteCommand?: () => void
): Promise<AttachedVimSession> {
  const { initVimMode, VimMode } = await import("monaco-vim");
  const vimAdapter = initVimMode(editor, statusBarNode ?? undefined);

  // Register :w / :write so saving habits feel natural in collaborative auto-sync mode
  const vimApi = (
    VimMode as unknown as {
      Vim?: {
        defineEx?: (name: string, prefix: string, fn: () => void) => void;
      };
    }
  )?.Vim;
  vimApi?.defineEx?.("write", "w", () => {
    onWriteCommand?.();
    if (statusBarNode) {
      const note = statusBarNode.querySelector<HTMLElement>("[data-vim-write-note]");
      if (note) note.remove();
    }
  });

  let disposed = false;

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      try {
        vimAdapter.dispose();
      } catch {
        // Ignore adapter teardown errors if Monaco already disposed
      }
      if (statusBarNode) {
        statusBarNode.textContent = "";
      }
      try {
        editor.updateOptions({
          cursorStyle: "line",
          cursorWidth: 0,
          cursorBlinking: "blink",
        });
      } catch {
        // Ignore if Monaco is already disposed before delayed dynamic import cleanup
      }
    },
  };
}
