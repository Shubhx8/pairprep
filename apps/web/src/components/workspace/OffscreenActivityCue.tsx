import type { FC } from "react";
import { ArrowUp, ArrowDown } from "lucide-react";
import { getReadableForeground } from "@pairprep/shared";
import type { OffscreenCueInfo } from "../../hooks/useLiveChangeIndicators.js";

export interface OffscreenActivityCueProps {
  cue: OffscreenCueInfo;
  onJump: (line: number) => void;
}

/**
 * Clickable top/bottom edge indicator shown when a peer edits outside the
 * user's visible viewport (PRD LIVE-5). Never scrolls automatically.
 */
export const OffscreenActivityCue: FC<OffscreenActivityCueProps> = ({ cue, onJump }) => {
  const isAbove = cue.direction === "above";
  const fg = getReadableForeground(cue.authorColor);

  return (
    <button
      type="button"
      onClick={() => onJump(cue.line)}
      data-testid={isAbove ? "offscreen-cue-above" : "offscreen-cue-below"}
      aria-label={`Jump to ${cue.authorName}'s edit on line ${cue.line}`}
      className={`absolute left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium shadow-md border border-border-subtle bg-surface/95 text-text-primary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer transition-colors ${
        isAbove ? "top-2" : "bottom-2"
      }`}
    >
      {isAbove ? (
        <ArrowUp className="h-3 w-3 text-text-secondary shrink-0" aria-hidden="true" />
      ) : (
        <ArrowDown className="h-3 w-3 text-text-secondary shrink-0" aria-hidden="true" />
      )}
      <span
        aria-hidden="true"
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold shrink-0"
        style={{ backgroundColor: cue.authorColor, color: fg }}
      >
        {cue.authorInitial}
      </span>
      <span className="truncate max-w-[140px]">{cue.authorName}</span>
      <span className="font-mono text-text-subtle">L{cue.line}</span>
    </button>
  );
};
