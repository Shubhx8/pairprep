import type { FC } from "react";
import { FileText, PanelLeftClose } from "lucide-react";
import { Button } from "../ui/Button.js";

export interface ProblemPlaceholderPanelProps {
  onCollapse?: () => void;
  className?: string;
}

export const ProblemPlaceholderPanel: FC<ProblemPlaceholderPanelProps> = ({
  onCollapse,
  className = "",
}) => {
  return (
    <aside
      data-testid="problem-panel"
      aria-label="Problem statement"
      className={`h-full min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl overflow-hidden ${className}`}
    >
      <div className="border-b border-border-subtle bg-surface-subtle px-3 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-xs font-semibold text-text-primary min-w-0">
          <FileText className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
          <span className="truncate">Problem</span>
        </div>
        {onCollapse && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onCollapse}
            aria-label="Collapse problem panel"
            title="Collapse problem panel"
            data-testid="problem-collapse-button"
            className="h-6 w-6 text-text-subtle hover:text-text-primary"
          >
            <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center p-5 text-center space-y-2 overflow-y-auto">
        <div className="h-9 w-9 rounded-lg bg-surface-subtle border border-border-subtle flex items-center justify-center text-text-subtle">
          <FileText className="h-4 w-4" aria-hidden="true" />
        </div>
        <p className="text-xs font-medium text-text-primary">
          Problem panel, coming in Phase 2
        </p>
        <p className="text-[11px] text-text-subtle max-w-[22ch] leading-relaxed">
          Curated coding prompts, constraints, and examples will live here.
        </p>
      </div>
    </aside>
  );
};
