import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
  type KeyboardEvent,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Check,
  Code2,
  Command,
  CornerDownLeft,
  Layout,
  Palette,
  Search,
  Settings2,
  Type,
  X,
} from "lucide-react";
import {
  useCommandPalette,
  type PaletteCommand,
  type PaletteCommandCategory,
} from "../../lib/CommandPaletteContext.js";

/**
 * Fuzzy subsequence + substring score: returns >= 0 when matched, -1 when unmatched.
 */
export function scoreCommandMatch(query: string, cmd: PaletteCommand): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const labelLower = cmd.label.toLowerCase();
  const categoryLower = cmd.category.toLowerCase();
  const keywordsStr = (cmd.keywords ?? []).join(" ").toLowerCase();
  const combined = `${categoryLower} ${labelLower} ${keywordsStr}`;

  const directIdx = labelLower.indexOf(q);
  if (directIdx !== -1) {
    return (directIdx === 0 ? 1200 : 1000) - directIdx;
  }

  const catIdx = categoryLower.indexOf(q);
  if (catIdx !== -1) {
    return 750 - catIdx;
  }

  const kwIdx = keywordsStr.indexOf(q);
  if (kwIdx !== -1) {
    return 650 - kwIdx;
  }

  // Ordered subsequence match across combined string
  let qi = 0;
  let score = 100;
  let prevMatchIdx = -2;
  for (let i = 0; i < combined.length && qi < q.length; i++) {
    if (combined[i] === q[qi]) {
      if (i === prevMatchIdx + 1) score += 15;
      if (i === 0 || combined[i - 1] === " " || combined[i - 1] === ":") score += 20;
      prevMatchIdx = i;
      qi++;
    }
  }

  return qi === q.length ? score : -1;
}

function getCategoryIcon(category: PaletteCommandCategory) {
  switch (category) {
    case "Theme":
      return Palette;
    case "Typography":
      return Type;
    case "Editor":
      return Code2;
    case "Panels":
      return Layout;
    case "Code":
      return Command;
    case "Workspace":
    default:
      return Settings2;
  }
}

export const CommandPalette: FC = () => {
  const {
    isOpen,
    openPalette,
    closePalette,
    commands,
    markTransferFocusOnClose,
    consumeTransferFocusOnClose,
    consumeReturnFocusTarget,
  } = useCommandPalette();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const filtered = useMemo(() => {
    const scored: Array<{ cmd: PaletteCommand; score: number }> = [];
    for (const cmd of commands) {
      const score = scoreCommandMatch(query, cmd);
      if (score >= 0) {
        scored.push({ cmd, score });
      }
    }
    if (query.trim()) {
      scored.sort((a, b) => b.score - a.score || a.cmd.label.localeCompare(b.cmd.label));
    }
    return scored.map((entry) => entry.cmd);
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, isOpen]);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (!isOpen) {
      setQuery("");
      setActiveIndex(0);
      if (wasOpen) {
        if (consumeTransferFocusOnClose()) {
          consumeReturnFocusTarget();
          return;
        }
        const target = consumeReturnFocusTarget();
        if (target && target.isConnected) {
          target.focus({ preventScroll: true });
        }
      }
      return;
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, consumeReturnFocusTarget, consumeTransferFocusOnClose]);

  const executeCommand = useCallback(
    (cmd: PaletteCommand | undefined) => {
      if (!cmd || cmd.disabled) return;
      if (cmd.transfersFocus) {
        markTransferFocusOnClose();
      }
      closePalette();
      cmd.run();
    },
    [closePalette, markTransferFocusOnClose]
  );

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (filtered.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(filtered.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      executeCommand(filtered[activeIndex]);
    }
  };

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`
    );
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, isOpen]);

  const activeCmd = filtered[activeIndex];
  const activeOptionId = activeCmd ? `${listboxId}-opt-${activeCmd.id}` : undefined;

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(next) => {
        if (next) openPalette();
        else closePalette();
      }}
      modal={true}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          data-testid="command-palette-overlay"
          className="fixed inset-0 z-50 bg-overlay/70 backdrop-blur-[2px] transition-opacity duration-150 motion-reduce:duration-0"
        />

        <Dialog.Content
          data-testid="command-palette"
          aria-describedby="command-palette-description"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
          }}
          className="fixed left-1/2 top-[14%] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 bg-surface border border-border-subtle rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh] focus:outline-none transition-[opacity,transform] duration-150 motion-reduce:duration-0"
        >
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <Dialog.Description id="command-palette-description" className="sr-only">
            Search and execute theme, font, editor, layout, and workspace commands using
            arrow keys and Enter. Press Escape to close.
          </Dialog.Description>

          {/* Search Bar */}
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-border-subtle bg-canvas">
            <Search className="h-4 w-4 text-text-subtle shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Search commands"
              aria-autocomplete="list"
              aria-expanded={true}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              data-testid="command-palette-input"
              placeholder="Type a command or search themes, fonts, panels..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-subtle focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear command search"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="p-1 rounded text-text-subtle hover:text-text-primary hover:bg-surface-hover transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-border-subtle bg-surface text-[10px] font-mono text-text-subtle">
              Esc
            </kbd>
          </div>

          {/* Commands List */}
          <div
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label="Commands"
            data-testid="command-palette-list"
            className="flex-1 overflow-y-auto custom-scroll p-1.5 space-y-0.5"
          >
            {filtered.length === 0 ? (
              <div
                data-testid="command-palette-empty"
                className="py-8 text-center text-xs text-text-subtle"
              >
                No matching commands found for &ldquo;{query}&rdquo;.
              </div>
            ) : (
              filtered.map((cmd, idx) => {
                const isSelected = idx === activeIndex;
                const Icon = getCategoryIcon(cmd.category);
                return (
                  <button
                    key={cmd.id}
                    id={`${listboxId}-opt-${cmd.id}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={cmd.disabled || undefined}
                    disabled={cmd.disabled}
                    data-palette-index={idx}
                    data-testid={`palette-cmd-${cmd.id}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeCommand(cmd)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left text-xs transition-colors duration-150 cursor-pointer focus:outline-none ${
                      cmd.disabled
                        ? "opacity-45 cursor-not-allowed text-text-subtle"
                        : isSelected
                          ? "bg-primary/15 text-text-primary border border-primary/30"
                          : "text-text-secondary hover:bg-surface-hover border border-transparent"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-primary" : "text-text-subtle"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="px-1.5 py-0.5 rounded bg-surface-subtle border border-border-subtle text-[10px] font-mono text-text-subtle shrink-0">
                        {cmd.category}
                      </span>
                      <span className="truncate font-medium text-text-primary">
                        {cmd.label}
                      </span>
                      {cmd.isActive && (
                        <Check
                          className="h-3.5 w-3.5 text-primary shrink-0"
                          aria-label="Active"
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {cmd.shortcut && (
                        <kbd className="px-1.5 py-0.5 rounded border border-border-subtle bg-canvas text-[10px] font-mono text-text-subtle tabular-nums">
                          {cmd.shortcut}
                        </kbd>
                      )}
                      {isSelected && !cmd.disabled && (
                        <CornerDownLeft
                          className="h-3 w-3 text-primary"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer Hints */}
          <div className="px-3.5 py-2 border-t border-border-subtle bg-canvas flex items-center justify-between text-[11px] text-text-subtle shrink-0">
            <div className="flex items-center gap-3">
              <span>↑↓ Navigate</span>
              <span>↵ Run</span>
              <span>Esc Close</span>
            </div>
            <span className="font-mono tabular-nums">{filtered.length} commands</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
