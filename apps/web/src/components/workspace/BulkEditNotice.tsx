import type { FC } from "react";
import { X, CornerDownLeft } from "lucide-react";
import { getReadableForeground } from "@pairprep/shared";
import type { BulkEditNoticeInfo } from "../../hooks/useLiveChangeIndicators.js";

export interface BulkEditNoticeProps {
  notice: BulkEditNoticeInfo;
  onJump: (line: number) => void;
  onDismiss: () => void;
}

/**
 * Single dismissible notice shown when a peer inserts more than 20 lines in
 * one update (e.g., a paste), replacing a full-range flash (PRD LIVE-8).
 */
export const BulkEditNotice: FC<BulkEditNoticeProps> = ({
  notice,
  onJump,
  onDismiss,
}) => {
  const fg = getReadableForeground(notice.authorColor);

  return (
    <div
      aria-live="polite"
      data-testid="bulk-edit-notice"
      className="border-b border-border-subtle bg-surface-hover/80 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-text-primary shrink-0"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          aria-hidden="true"
          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold shrink-0"
          style={{ backgroundColor: notice.authorColor, color: fg }}
        >
          {notice.authorInitial}
        </span>
        <span className="truncate">
          <span className="font-semibold">{notice.authorName}</span> pasted{" "}
          {notice.lineCount} lines
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onJump(notice.startLine)}
          data-testid="bulk-edit-jump-button"
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium bg-surface border border-border-subtle text-text-primary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
          <span>Jump</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss paste notice"
          data-testid="bulk-edit-dismiss-button"
          className="inline-flex h-5 w-5 items-center justify-center rounded text-text-subtle hover:text-text-primary hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
