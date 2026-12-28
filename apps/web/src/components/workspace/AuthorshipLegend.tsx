import type { FC } from "react";
import { Info } from "lucide-react";
import {
  ATTR_PASTE_FORMAT_HELP,
  formatAuthorDisplayLabel,
  type AuthorInfo,
  type ContributionBreakdown,
} from "@pairprep/shared/authorship";
import { getReadableForeground } from "@pairprep/shared";

export interface AuthorshipLegendProps {
  authors: readonly AuthorInfo[];
  breakdown: ContributionBreakdown;
  isLoading?: boolean;
  error?: string | null;
}

/**
 * Compact single-row GitHub-Blame-inspired authorship legend (PRD ATTR-4, ATTR-7, ATTR-8).
 * Features a 5px stacked proportional share bar, color-blind-safe pills (color dot +
 * grapheme initial + disambiguated name + tabular charPct%), and a clean ATTR-7 note.
 */
export const AuthorshipLegend: FC<AuthorshipLegendProps> = ({
  authors,
  breakdown,
  isLoading = false,
  error = null,
}) => {
  const byActor = new Map(breakdown.entries.map((e) => [e.actorId, e]));
  const seenIds = new Set<string>();
  const items: AuthorInfo[] = [];
  for (const entry of breakdown.entries) {
    seenIds.add(entry.actorId);
    items.push(entry);
  }
  for (const author of authors) {
    if (!seenIds.has(author.actorId)) {
      seenIds.add(author.actorId);
      items.push(author);
    }
  }

  return (
    <div
      data-testid="authorship-legend"
      aria-label="Code authorship legend"
      className="border-b border-border-subtle bg-surface px-3 py-1.5 min-h-[36px] flex flex-col gap-1.5 text-[11px] shrink-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[10px] uppercase tracking-wider text-text-subtle font-medium mr-0.5">
            Authors
          </span>
          {isLoading && items.length === 0 ? (
            <span className="text-text-subtle">Loading…</span>
          ) : error && items.length === 0 ? (
            <span className="text-warning">{error}</span>
          ) : items.length === 0 ? (
            <span className="text-text-subtle">No participant edits yet</span>
          ) : (
            items.map((author) => {
              const label = formatAuthorDisplayLabel(author);
              const stats = byActor.get(author.actorId);
              const pct = stats ? stats.charPct : 0;
              const fg = getReadableForeground(author.color);
              return (
                <span
                  key={author.actorId}
                  data-testid={`authorship-legend-item-${author.actorId}`}
                  className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-subtle pl-1 pr-2 py-0.5 text-text-primary max-w-full"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8.5px] font-bold font-mono leading-none"
                    style={{ backgroundColor: author.color, color: fg }}
                  >
                    {author.initial}
                  </span>
                  <span className="truncate font-medium max-w-[140px]">{label}</span>
                  <span className="font-mono text-[10px] text-text-secondary tabular-nums">
                    {pct.toFixed(1)}%
                  </span>
                </span>
              );
            })
          )}
        </div>

        <span
          data-testid="authorship-help-text"
          className="inline-flex items-center gap-1 text-[10px] text-text-subtle leading-tight"
        >
          <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{ATTR_PASTE_FORMAT_HELP}</span>
        </span>
      </div>

      {/* Stacked proportional contribution share bar (5px, rounded) */}
      {breakdown.totalChars > 0 && breakdown.entries.length > 0 && (
        <div
          aria-hidden="true"
          className="flex h-[5px] w-full overflow-hidden rounded-full bg-surface-subtle gap-px"
        >
          {breakdown.entries.map((entry) =>
            entry.charPct > 0 ? (
              <div
                key={entry.actorId}
                title={`${formatAuthorDisplayLabel(entry)}: ${entry.charPct.toFixed(1)}%`}
                style={{
                  width: `${entry.charPct}%`,
                  backgroundColor: entry.color,
                }}
              />
            ) : null
          )}
        </div>
      )}
    </div>
  );
};

export default AuthorshipLegend;
