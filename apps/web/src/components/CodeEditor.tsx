import { useEffect, useRef, useState, type FC, type HTMLAttributes } from "react";
import "monaco-editor/esm/vs/editor/browser/coreCommands.js";
import "monaco-editor/esm/vs/editor/browser/widget/codeEditor/codeEditorWidget.js";
import "monaco-editor/esm/vs/editor/contrib/bracketMatching/browser/bracketMatching.js";
import "monaco-editor/esm/vs/editor/contrib/caretOperations/browser/caretOperations.js";
import "monaco-editor/esm/vs/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/esm/vs/editor/contrib/comment/browser/comment.js";
import "monaco-editor/esm/vs/editor/contrib/contextmenu/browser/contextmenu.js";
import "monaco-editor/esm/vs/editor/contrib/cursorUndo/browser/cursorUndo.js";
import "monaco-editor/esm/vs/editor/contrib/find/browser/findController.js";
import "monaco-editor/esm/vs/editor/contrib/folding/browser/folding.js";
import "monaco-editor/esm/vs/editor/contrib/indentation/browser/indentation.js";
import "monaco-editor/esm/vs/editor/contrib/lineSelection/browser/lineSelection.js";
import "monaco-editor/esm/vs/editor/contrib/linesOperations/browser/linesOperations.js";
import "monaco-editor/esm/vs/editor/contrib/multicursor/browser/multicursor.js";
import "monaco-editor/esm/vs/editor/contrib/parameterHints/browser/parameterHints.js";
import "monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/esm/vs/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode.js";
import "monaco-editor/esm/vs/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/esm/vs/editor/contrib/wordPartOperations/browser/wordPartOperations.js";
import "monaco-editor/esm/vs/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js";
import "monaco-editor/esm/vs/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js";
import "monaco-editor/esm/vs/base/browser/ui/codicons/codiconStyles.js";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution.js";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js";
import {
  DEFAULT_APPEARANCE_SETTINGS,
  type UserAppearanceSettings,
  type UserEditorSettings,
} from "@pairprep/shared";
import { setupMonacoWorkers } from "../lib/monacoWorkers.js";
import {
  getMonacoThemeName,
  registerPairPrepMonacoThemes,
  resolveThemeId,
  type ResolvedThemeId,
  type ThemePolarity,
} from "../lib/themes.js";
import {
  computeEditorLineHeight,
  getFontStack,
  loadEditorFont,
} from "../lib/fontLoader.js";
import { Skeleton } from "./ui/Skeleton.js";
import { attachVimMode, type AttachedVimSession } from "../lib/vimLoader.js";

export const ALLOWED_LANGUAGES = ["python", "javascript", "cpp"] as const;
export type SupportedEditorLanguage = (typeof ALLOWED_LANGUAGES)[number];

export function isValidEditorLanguage(lang: unknown): lang is SupportedEditorLanguage {
  return (
    typeof lang === "string" &&
    (ALLOWED_LANGUAGES as readonly string[]).includes(lang.toLowerCase().trim())
  );
}

export interface CodeEditorProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "onChange"
> {
  value?: string;
  defaultValue?: string;
  language?: SupportedEditorLanguage | string;
  readOnly?: boolean;
  autocompleteEnabled?: boolean;
  editorOptions?: Partial<UserEditorSettings>;
  appearanceSettings?: Partial<UserAppearanceSettings>;
  resolvedTheme?: ResolvedThemeId;
  deferFontLoad?: boolean;
  vimStatusBarNode?: HTMLElement | null;
  onVimWriteCommand?: () => void;
  onFontSizeChange?: (nextFontSize: number) => void;
  onCursorPositionChange?: (position: { line: number; column: number }) => void;
  onMount?: (
    editor: monaco.editor.IStandaloneCodeEditor,
    monacoInstance: typeof monaco
  ) => void;
  onDispose?: () => void;
  onChange?: (value: string) => void;
}

/**
 * Normalizes language string to Monaco's recognized language IDs.
 * Specifically maps "c++" / "cpp" to "cpp", "js" to "javascript", "py" to "python".
 * Falls back to "python" for unsupported or invalid language inputs.
 */
export function normalizeLanguage(lang?: string): SupportedEditorLanguage {
  if (!lang) return "python";
  const lower = lang.toLowerCase().trim();
  if (lower === "c++" || lower === "cpp") return "cpp";
  if (lower === "js" || lower === "javascript") return "javascript";
  if (lower === "py" || lower === "python") return "python";
  return "python";
}

export const CodeEditor: FC<CodeEditorProps> = ({
  value,
  defaultValue = "",
  language = "python",
  readOnly = false,
  autocompleteEnabled = true,
  editorOptions,
  appearanceSettings,
  resolvedTheme,
  deferFontLoad = false,
  vimStatusBarNode,
  onVimWriteCommand,
  onFontSizeChange,
  onCursorPositionChange,
  onMount,
  onDispose,
  onChange,
  className = "",
  ...rest
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [localSystemScheme, setLocalSystemScheme] = useState<ThemePolarity>(() => {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "dark";
  });

  useEffect(() => {
    if (resolvedTheme !== undefined) return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      const matches = typeof e?.matches === "boolean" ? e.matches : mql.matches;
      setLocalSystemScheme(matches ? "dark" : "light");
    };
    mql.addEventListener?.("change", onChange);
    return () => {
      mql.removeEventListener?.("change", onChange);
    };
  }, [resolvedTheme]);

  // Keep latest callbacks in refs to avoid re-triggering effects
  const onMountRef = useRef(onMount);
  onMountRef.current = onMount;
  const onDisposeRef = useRef(onDispose);
  onDisposeRef.current = onDispose;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorPositionChangeRef = useRef(onCursorPositionChange);
  onCursorPositionChangeRef.current = onCursorPositionChange;
  const onFontSizeChangeRef = useRef(onFontSizeChange);
  onFontSizeChangeRef.current = onFontSizeChange;
  const fontSizeRef = useRef(
    appearanceSettings?.fontSize ?? DEFAULT_APPEARANCE_SETTINGS.fontSize
  );
  fontSizeRef.current =
    appearanceSettings?.fontSize ?? DEFAULT_APPEARANCE_SETTINGS.fontSize;
  const vimSessionRef = useRef<AttachedVimSession | null>(null);
  const onVimWriteRef = useRef(onVimWriteCommand);
  onVimWriteRef.current = onVimWriteCommand;

  // 1. Initialize Monaco Editor Instance
  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let changeListener: monaco.IDisposable | null = null;
    let cursorListener: monaco.IDisposable | null = null;
    let keyDownListener: monaco.IDisposable | null = null;

    setupMonacoWorkers();

    if (!containerRef.current) return;

    try {
      // Register all 14 PairPrep themes BEFORE monaco.editor.create()
      registerPairPrepMonacoThemes(monaco);

      const normalizedLang = normalizeLanguage(language);
      const initialText = value ?? defaultValue;
      const tabSize = editorOptions?.tabSize ?? 2;
      const insertSpaces = editorOptions?.insertSpaces ?? true;
      const initialFontSize =
        appearanceSettings?.fontSize ?? DEFAULT_APPEARANCE_SETTINGS.fontSize;
      const initialFontFamily =
        appearanceSettings?.fontFamily ?? DEFAULT_APPEARANCE_SETTINGS.fontFamily;
      const initialLineSpacing =
        appearanceSettings?.lineSpacing ?? DEFAULT_APPEARANCE_SETTINGS.lineSpacing;
      const initialLigatures =
        appearanceSettings?.fontLigatures ?? DEFAULT_APPEARANCE_SETTINGS.fontLigatures;
      const initialTheme = appearanceSettings?.theme ?? DEFAULT_APPEARANCE_SETTINGS.theme;
      const initialResolvedTheme =
        resolvedTheme ?? resolveThemeId(initialTheme, localSystemScheme);

      const editor = monaco.editor.create(containerRef.current, {
        value: initialText,
        language: normalizedLang,
        theme: getMonacoThemeName(initialResolvedTheme),
        readOnly,
        automaticLayout: false, // Managed reliably by our ResizeObserver
        fontSize: initialFontSize,
        fontFamily: getFontStack(initialFontFamily),
        fontLigatures: initialLigatures,
        lineHeight: computeEditorLineHeight(initialFontSize, initialLineSpacing),
        lineNumbers: editorOptions?.lineNumbers ?? "on",
        tabSize,
        insertSpaces,
        minimap: { enabled: editorOptions?.minimap ?? false },
        bracketPairColorization: {
          enabled: editorOptions?.bracketPairColorization ?? true,
        },
        guides: { indentation: true, bracketPairs: true },
        folding: true,
        wordWrap: editorOptions?.wordWrap ?? "off",
        multiCursorModifier: "alt",
        glyphMargin: true,
        scrollBeyondLastLine: false,
        padding: { top: 22, bottom: 12 },
        overviewRulerLanes: 0,
        renderLineHighlight: "all",
      });

      const model = editor.getModel();
      model?.setEOL(monaco.editor.EndOfLineSequence.LF);
      model?.updateOptions({ tabSize, insertSpaces });

      if (cancelled) {
        editor.dispose();
        return;
      }

      editorRef.current = editor;
      setIsReady(true);

      // Listen to model changes for optional onChange callback
      changeListener = editor.onDidChangeModelContent(() => {
        if (onChangeRef.current) {
          onChangeRef.current(editor.getValue());
        }
      });

      // Listen to cursor position changes for status bar Ln/Col
      cursorListener = editor.onDidChangeCursorPosition((e) => {
        onCursorPositionChangeRef.current?.({
          line: e.position.lineNumber,
          column: e.position.column,
        });
      });
      const initialPos = editor.getPosition();
      if (initialPos) {
        onCursorPositionChangeRef.current?.({
          line: initialPos.lineNumber,
          column: initialPos.column,
        });
      }

      // Intercept Ctrl+Plus / Ctrl+Minus / Ctrl+0 when Monaco has focus (UIX-5)
      if (typeof editor.onKeyDown === "function") {
        keyDownListener = editor.onKeyDown((e) => {
          const browserEvent = e.browserEvent;
          if (!browserEvent) return;
          const isMod = browserEvent.ctrlKey || browserEvent.metaKey;
          if (!isMod || browserEvent.altKey) return;

          const code = browserEvent.code;
          const key = browserEvent.key;
          if (code === "Equal" || code === "NumpadAdd" || key === "+" || key === "=") {
            e.preventDefault();
            e.stopPropagation();
            const next = Math.min(32, fontSizeRef.current + 1);
            onFontSizeChangeRef.current?.(next);
          } else if (code === "Minus" || code === "NumpadSubtract" || key === "-") {
            e.preventDefault();
            e.stopPropagation();
            const next = Math.max(10, fontSizeRef.current - 1);
            onFontSizeChangeRef.current?.(next);
          } else if (code === "Digit0" || code === "Numpad0" || key === "0") {
            e.preventDefault();
            e.stopPropagation();
            onFontSizeChangeRef.current?.(DEFAULT_APPEARANCE_SETTINGS.fontSize);
          }
        });
      }

      // Handle container resize
      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled && editorRef.current) {
            editorRef.current.layout();
          }
        });
        resizeObserver.observe(containerRef.current);
      }

      // Initial layout flush
      editor.layout();

      if (onMountRef.current) {
        onMountRef.current(editor, monaco);
      }
    } catch (err) {
      console.error("[CodeEditor] Failed to initialize Monaco editor:", err);
    }

    // Teardown on unmount or before re-mount (StrictMode safe)
    return () => {
      cancelled = true;

      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }

      if (changeListener) {
        changeListener.dispose();
        changeListener = null;
      }

      if (cursorListener) {
        cursorListener.dispose();
        cursorListener = null;
      }

      if (keyDownListener) {
        keyDownListener.dispose();
        keyDownListener = null;
      }

      if (editorRef.current) {
        if (vimSessionRef.current) {
          vimSessionRef.current.dispose();
          vimSessionRef.current = null;
        }
        if (onDisposeRef.current) {
          onDisposeRef.current();
        }
        editorRef.current.dispose();
        editorRef.current = null;
        autocompleteBoundEditorRef.current = null;
        autocompleteCtxRef.current = null;
      }

      setIsReady(false);
    };
  }, []); // Run once on mount; updates handled via fine-grained effects below

  // 2. Synchronize language changes without re-creating editor or model
  useEffect(() => {
    if (!editorRef.current) return;
    const model = editorRef.current.getModel();
    if (!model || model.isDisposed()) return;

    const normalizedLang = normalizeLanguage(language);
    monaco.editor.setModelLanguage(model, normalizedLang);
  }, [language]);

  // 3. Synchronize readOnly state dynamically
  useEffect(() => {
    if (!editorRef.current) return;
    editorRef.current.updateOptions({ readOnly });
  }, [readOnly]);

  // 3b. Synchronize UIX-9 autocomplete toggle dynamically (no remount)
  const autocompleteCtxRef = useRef<monaco.editor.IContextKey<boolean> | null>(null);
  const autocompleteBoundEditorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(
    null
  );
  useEffect(() => {
    const editor = editorRef.current;
    if (!isReady || !editor) return;

    if (autocompleteBoundEditorRef.current !== editor || !autocompleteCtxRef.current) {
      autocompleteBoundEditorRef.current = editor;
      autocompleteCtxRef.current = editor.createContextKey<boolean>(
        "pairprepAutocompleteAllowed",
        autocompleteEnabled
      );
      // Swallow Ctrl/Cmd+Space and WinCtrl+Space (macOS) plus Shift variants when disabled
      const keybindings = [
        monaco.KeyMod.CtrlCmd | monaco.KeyCode.Space,
        monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Space,
        monaco.KeyMod.WinCtrl | monaco.KeyCode.Space,
        monaco.KeyMod.WinCtrl | monaco.KeyMod.Shift | monaco.KeyCode.Space,
      ];
      for (const kb of keybindings) {
        editor.addCommand(kb, () => {}, "!pairprepAutocompleteAllowed");
      }
    }

    autocompleteCtxRef.current.set(autocompleteEnabled);

    if (autocompleteEnabled) {
      editor.updateOptions({
        quickSuggestions: true,
        suggestOnTriggerCharacters: true,
        parameterHints: { enabled: true },
        wordBasedSuggestions: "matchingDocuments",
        snippetSuggestions: "inline",
        tabCompletion: "off",
        inlineSuggest: { enabled: true },
      });
    } else {
      editor.updateOptions({
        quickSuggestions: false,
        suggestOnTriggerCharacters: false,
        parameterHints: { enabled: false },
        wordBasedSuggestions: "off",
        snippetSuggestions: "none",
        tabCompletion: "off",
        inlineSuggest: { enabled: false },
      });
      editor.trigger("pairprep", "hideSuggestWidget", {});
      editor.trigger("pairprep", "closeParameterHints", {});
    }
  }, [isReady, autocompleteEnabled]);

  // 4. Synchronize user editor preferences dynamically without recreating Monaco
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    editor.updateOptions({
      minimap: { enabled: editorOptions?.minimap ?? false },
      wordWrap: editorOptions?.wordWrap ?? "off",
      lineNumbers: editorOptions?.lineNumbers ?? "on",
      bracketPairColorization: {
        enabled: editorOptions?.bracketPairColorization ?? true,
      },
    });

    const model = editor.getModel();
    if (model && !model.isDisposed()) {
      model.updateOptions({
        tabSize: editorOptions?.tabSize ?? 2,
        insertSpaces: editorOptions?.insertSpaces ?? true,
      });
    }
  }, [
    editorOptions?.minimap,
    editorOptions?.wordWrap,
    editorOptions?.tabSize,
    editorOptions?.insertSpaces,
    editorOptions?.lineNumbers,
    editorOptions?.bracketPairColorization,
  ]);

  // 4a. Lazy-load optional Vim keymap only when keymap === "vim" (UIX-10)
  const keymap = editorOptions?.keymap ?? "vscode";
  useEffect(() => {
    const editor = editorRef.current;
    if (!isReady || !editor || keymap !== "vim") {
      if (vimSessionRef.current) {
        vimSessionRef.current.dispose();
        vimSessionRef.current = null;
      }
      return;
    }

    let cancelled = false;
    void attachVimMode(editor, vimStatusBarNode ?? null, () => {
      onVimWriteRef.current?.();
    })
      .then((session) => {
        if (cancelled || !editorRef.current) {
          session.dispose();
          return;
        }
        vimSessionRef.current?.dispose();
        vimSessionRef.current = session;
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("[CodeEditor] Failed to load Vim mode:", err);
        }
      });

    return () => {
      cancelled = true;
      if (vimSessionRef.current) {
        vimSessionRef.current.dispose();
        vimSessionRef.current = null;
      }
    };
  }, [isReady, keymap, vimStatusBarNode]);

  // 4b. Synchronize theme, font, size, ligatures, and line spacing + remeasure fonts (UIX-3..UIX-5)
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const theme = appearanceSettings?.theme ?? DEFAULT_APPEARANCE_SETTINGS.theme;
    const effectiveTheme = resolvedTheme ?? resolveThemeId(theme, localSystemScheme);
    const fontFamily =
      appearanceSettings?.fontFamily ?? DEFAULT_APPEARANCE_SETTINGS.fontFamily;
    const fontSize = appearanceSettings?.fontSize ?? DEFAULT_APPEARANCE_SETTINGS.fontSize;
    const fontLigatures =
      appearanceSettings?.fontLigatures ?? DEFAULT_APPEARANCE_SETTINGS.fontLigatures;
    const lineSpacing =
      appearanceSettings?.lineSpacing ?? DEFAULT_APPEARANCE_SETTINGS.lineSpacing;

    registerPairPrepMonacoThemes(monaco);
    if (typeof monaco.editor.setTheme === "function") {
      monaco.editor.setTheme(getMonacoThemeName(effectiveTheme));
    }

    editor.updateOptions({
      fontSize,
      fontFamily: getFontStack(fontFamily),
      fontLigatures,
      lineHeight: computeEditorLineHeight(fontSize, lineSpacing),
    });

    if (deferFontLoad) return;

    let cancelled = false;
    void loadEditorFont(fontFamily).then(() => {
      if (cancelled || !editorRef.current) return;
      if (typeof monaco.editor.remeasureFonts === "function") {
        monaco.editor.remeasureFonts();
      }
      editorRef.current.layout();
    });

    return () => {
      cancelled = true;
    };
  }, [
    appearanceSettings?.theme,
    resolvedTheme,
    localSystemScheme,
    deferFontLoad,
    appearanceSettings?.fontFamily,
    appearanceSettings?.fontSize,
    appearanceSettings?.fontLigatures,
    appearanceSettings?.lineSpacing,
  ]);

  // 4. Synchronize controlled value changes (if provided and differs from editor content)
  useEffect(() => {
    if (value === undefined || !editorRef.current) return;
    const model = editorRef.current.getModel();
    if (!model || model.isDisposed()) return;

    if (model.getValue() !== value) {
      editorRef.current.setValue(value);
    }
  }, [value]);

  return (
    <div
      className={`relative w-full h-full min-h-0 bg-surface overflow-hidden ${className}`}
      {...rest}
    >
      <div
        ref={containerRef}
        data-testid="monaco-editor-container"
        className="w-full h-full"
        style={{ height: "100%", width: "100%" }}
      />
      {!isReady && (
        <div
          data-testid="monaco-editor-loading"
          className="absolute inset-0 bg-surface flex flex-col p-4 space-y-2 pointer-events-none"
        >
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      )}
    </div>
  );
};
