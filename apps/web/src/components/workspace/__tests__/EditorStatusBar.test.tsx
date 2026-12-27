import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DEFAULT_EDITOR_SETTINGS } from "@pairprep/shared";
import { EditorStatusBar } from "../EditorStatusBar.js";

describe("EditorStatusBar", () => {
  it("renders cursor position, language, connection state, and people present without role='status'", () => {
    render(
      <EditorStatusBar
        line={14}
        column={27}
        language="cpp"
        syncStatus="connected"
        isSynced={true}
        presentCount={3}
        editorSettings={DEFAULT_EDITOR_SETTINGS}
      />
    );

    expect(screen.getByTestId("status-bar-cursor")).toHaveTextContent("Ln 14, Col 27");
    expect(screen.getByTestId("status-bar-language")).toHaveTextContent("C++");
    expect(screen.getByTestId("status-bar-connection")).toHaveTextContent("Connected");
    expect(screen.getByTestId("status-bar-present")).toHaveTextContent(
      "3 people present"
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("uses singular '1 person present' when presentCount is 1", () => {
    render(
      <EditorStatusBar
        line={1}
        column={1}
        language="python"
        syncStatus="connecting"
        isSynced={false}
        presentCount={1}
        editorSettings={DEFAULT_EDITOR_SETTINGS}
      />
    );

    expect(screen.getByTestId("status-bar-present")).toHaveTextContent(
      "1 person present"
    );
    expect(screen.getByTestId("status-bar-connection")).toHaveTextContent("Connecting");
  });

  it("cycles tabSize and toggles Spaces/Tabs, WordWrap, Minimap, and LineNumbers", () => {
    const onUpdate = vi.fn();
    render(
      <EditorStatusBar
        line={1}
        column={1}
        language="javascript"
        syncStatus="connected"
        isSynced={true}
        presentCount={2}
        editorSettings={DEFAULT_EDITOR_SETTINGS}
        onUpdateEditorSettings={onUpdate}
      />
    );

    fireEvent.click(screen.getByTestId("status-bar-tabsize"));
    expect(onUpdate).toHaveBeenCalledWith({ tabSize: 4 });

    fireEvent.click(screen.getByTestId("status-bar-indent-mode"));
    expect(onUpdate).toHaveBeenCalledWith({ insertSpaces: false });

    fireEvent.click(screen.getByTestId("status-bar-wordwrap"));
    expect(onUpdate).toHaveBeenCalledWith({ wordWrap: "on" });

    fireEvent.click(screen.getByTestId("status-bar-minimap"));
    expect(onUpdate).toHaveBeenCalledWith({ minimap: true });

    fireEvent.click(screen.getByTestId("status-bar-linenumbers"));
    expect(onUpdate).toHaveBeenCalledWith({ lineNumbers: "off" });

    fireEvent.click(screen.getByTestId("status-bar-keymap"));
    expect(onUpdate).toHaveBeenCalledWith({ keymap: "vim" });
  });

  it("renders Vim mode status slot only when keymap is vim and keeps role='status' absent", () => {
    const { rerender } = render(
      <EditorStatusBar
        line={1}
        column={1}
        language="python"
        syncStatus="connected"
        isSynced={true}
        presentCount={1}
        editorSettings={{ ...DEFAULT_EDITOR_SETTINGS, keymap: "vscode" }}
      />
    );
    expect(screen.queryByTestId("status-bar-vim-mode")).toBeNull();

    rerender(
      <EditorStatusBar
        line={1}
        column={1}
        language="python"
        syncStatus="connected"
        isSynced={true}
        presentCount={1}
        editorSettings={{ ...DEFAULT_EDITOR_SETTINGS, keymap: "vim" }}
      />
    );
    expect(screen.getByTestId("status-bar-vim-mode")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders Follow pills and polite follow notice without role='status'", () => {
    const onStop = vi.fn();
    const onDismiss = vi.fn();
    render(
      <EditorStatusBar
        line={1}
        column={1}
        language="python"
        syncStatus="connected"
        isSynced={true}
        presentCount={2}
        editorSettings={DEFAULT_EDITOR_SETTINGS}
        followingTargetName="Alice"
        followerNames={["Sam"]}
        followNotice="Stopped following Bob"
        onStopFollowing={onStop}
        onDismissFollowNotice={onDismiss}
      />
    );

    expect(screen.getByTestId("status-bar-following")).toHaveTextContent(
      "Following Alice"
    );
    expect(screen.getByTestId("status-bar-followers")).toHaveTextContent(
      "Sam is following you"
    );
    const notice = screen.getByTestId("follow-notice");
    expect(notice).toHaveTextContent("Stopped following Bob");
    expect(notice).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.click(screen.getByTestId("stop-following-button"));
    expect(onStop).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss follow notice" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
