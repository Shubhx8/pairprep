import type { FC } from "react";
import {
  NEUTRAL_AUTHOR_COLOR_HEX,
  SYSTEM_ACTOR_ID,
  formatAuthorDisplayLabel,
  resolveAuthorInfo,
  type AuthorInfo,
  type ContributionBreakdown,
} from "@pairprep/shared/authorship";
import { getReadableForeground } from "@pairprep/shared";
import { hexToRgba } from "../../lib/liveIndicatorHelpers.js";

export interface AuthoredCodeViewProps {
  authors: readonly AuthorInfo[];
  breakdown: ContributionBreakdown;
  title?: string;
  showAuthors?: boolean;
  changedLines?: ReadonlySet<number>;
  codeContainerRef?: React.RefObject<HTMLDivElement>;
  onManualScroll?: () => void;
}

/**
 * Reusable share-ready read-only per-line authorship viewer and contribution
 * breakdown (PRD ATTR-4, ATTR-5, ATTR-6). Uses GitHub-Blame block-grouped gutters,
 * theme-aware 0.08/0.12 tints via `--pp-author-tint-alpha`, stacked 6px bar, and
 * optional replay changed-line accent fade.
 */
export const AuthoredCodeView: FC<AuthoredCodeViewProps> = ({
  authors,
  breakdown,
  title = "Final Code & Authorship",
  showAuthors = true,
  changedLines,
  codeContainerRef,
  onManualScroll,
}) => {
  const authorMap = new Map<string, AuthorInfo>();
  for (const a of authors) {
    authorMap.set(a.actorId, a);
  }

  let prevBlockKey: string | null = null;
  let prevLineNum = -1;

  return (
    <section
      data-testid="authored-code-view"
      aria-label={title}
      className="rounded-lg border border-border-subtle bg-surface overflow-hidden"
    >
      {/* Header with 6px stacked contribution bar & aligned pill breakdown */}
      <div className="border-b border-border-subtle px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
          <span className="text-[11px] font-mono text-text-subtle tabular-nums">
            {breakdown.totalChars} chars · {breakdown.totalLines} lines
          </span>
        </div>

        {breakdown.totalChars > 0 && breakdown.entries.length > 0 && (
          <div
            aria-hidden="true"
            className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle gap-px"
          >
            {breakdown.entries.map((entry) =>
              entry.charPct > 0 ? (
                <div
                  key={entry.actorId}
                  title={`${formatAuthorDisplayLabel(entry)}: ${entry.charPct.toFixed(1)}% chars`}
                  style={{
                    width: `${entry.charPct}%`,
                    backgroundColor: entry.color,
                  }}
                />
              ) : null
            )}
          </div>
        )}

        {breakdown.entries.length > 0 && (
          <div
            data-testid="authorship-breakdown-list"
            className="flex flex-wrap items-center gap-1.5"
          >
            {breakdown.entries.map((entry) => {
              const label = formatAuthorDisplayLabel(entry);
              const fg = getReadableForeground(entry.color);
              return (
                <div
                  key={entry.actorId}
                  data-testid={`authorship-breakdown-${entry.actorId}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-subtle pl-1 pr-2.5 py-0.5 text-xs"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold font-mono leading-none"
                    style={{ backgroundColor: entry.color, color: fg }}
                  >
                    {entry.initial}
                  </span>
                  <span className="font-medium text-text-primary truncate max-w-[140px]">
                    {label}
                  </span>
                  <span className="font-mono text-[11px] text-text-secondary tabular-nums">
                    {entry.charPct.toFixed(1)}% ({entry.chars}c)
                  </span>
                  <span className="text-border-subtle" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-text-subtle tabular-nums">
                    {entry.linePct.toFixed(1)}% ({entry.lines}L)
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Block-Grouped Per-Line Read-Only Code Table */}
      <div ref={codeContainerRef} onScroll={onManualScroll} className="overflow-auto">
        {breakdown.lineAuthors.length === 0 ? (
          <p className="px-4 py-6 text-xs text-text-subtle text-center">
            No code recorded.
          </p>
        ) : (
          <table className="w-full border-collapse font-mono text-xs leading-5">
            <thead className="sr-only">
              <tr>
                <th scope="col">Author</th>
                <th scope="col">Line</th>
                <th scope="col">Code</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.lineAuthors.map((line) => {
                const isStarter =
                  line.isStarterOnly || line.dominantActorId === SYSTEM_ACTOR_ID;
                const info = resolveAuthorInfo(line.dominantActorId, authorMap);
                const badgeColor = isStarter ? NEUTRAL_AUTHOR_COLOR_HEX : info.color;
                const badgeFg = getReadableForeground(badgeColor);
                const badgeInitial = isStarter ? "S" : info.initial;
                const isChanged = changedLines?.has(line.lineNumber) ?? false;

                const blockKey = line.isMixed
                  ? `mixed:${line.actorIds.join(",")}`
                  : line.dominantActorId;
                const isBlockHead =
                  !line.isBlank &&
                  (line.isMixed ||
                    blockKey !== prevBlockKey ||
                    line.lineNumber !== prevLineNum + 1);

                prevBlockKey = line.isBlank || line.isMixed ? null : blockKey;
                prevLineNum = line.lineNumber;

                const authorTitle = line.isBlank
                  ? "Blank line"
                  : isStarter
                    ? "Starter code"
                    : line.isMixed
                      ? `${formatAuthorDisplayLabel(info)} · Mixed authors (${line.actorIds.length})`
                      : `${formatAuthorDisplayLabel(info)} · Line ${line.lineNumber}`;

                return (
                  <tr
                    key={line.lineNumber}
                    data-line-number={line.lineNumber}
                    data-changed={isChanged ? "true" : undefined}
                    style={
                      showAuthors && !line.isBlank && !isStarter
                        ? {
                            backgroundColor: `color-mix(in srgb, ${info.color} calc(var(--pp-author-tint-alpha, 0.08) * 100%), transparent)`,
                          }
                        : undefined
                    }
                    className={`border-b border-border-subtle/40 last:border-b-0 ${
                      isChanged
                        ? "ring-1 ring-inset ring-primary/45 transition-colors duration-[400ms] motion-reduce:transition-none"
                        : ""
                    }`}
                  >
                    <td className="w-8 px-1.5 py-0 text-center select-none align-middle relative">
                      {showAuthors &&
                        !line.isBlank &&
                        (line.isMixed ? (
                          <span
                            title={authorTitle}
                            aria-label={authorTitle}
                            className="inline-block h-4 align-middle"
                            style={{ borderLeft: `2px dashed ${badgeColor}` }}
                          />
                        ) : isBlockHead ? (
                          <span
                            title={authorTitle}
                            aria-label={authorTitle}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[8.5px] font-bold leading-none"
                            style={{
                              backgroundColor: isStarter ? "transparent" : badgeColor,
                              color: isStarter ? badgeColor : badgeFg,
                              border: isStarter
                                ? `1px solid ${hexToRgba(badgeColor, 0.5)}`
                                : undefined,
                            }}
                          >
                            {badgeInitial}
                          </span>
                        ) : (
                          <span
                            aria-hidden="true"
                            title={authorTitle}
                            className="inline-block w-[2px] h-5 align-middle rounded-full"
                            style={{
                              backgroundColor: isStarter
                                ? hexToRgba(badgeColor, 0.3)
                                : badgeColor,
                            }}
                          />
                        ))}
                    </td>
                    <td className="w-10 px-2 py-0.5 text-right text-text-subtle select-none align-top tabular-nums">
                      {line.lineNumber}
                    </td>
                    <td className="px-3 py-0.5 whitespace-pre text-text-primary align-top">
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};

export default AuthoredCodeView;
