import { BarChart3 } from "lucide-react";

export interface TrackProgressCounts {
  total: number;
  solved: number;
  easy: { total: number; solved: number };
  medium: { total: number; solved: number };
  hard: { total: number; solved: number };
}

export interface TrackProgressCardProps {
  title: string;
  counts: TrackProgressCounts;
}

const RADIUS = 44;
const STROKE = 8;
const SIZE = 108;
const CENTER = SIZE / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const GAP = 3;

/**
 * Upper-right NeetCode-style segmented SVG progress donut (zero chart libraries).
 * Strictly guards `total === 0` so SVG dash attributes never produce NaN.
 */
export function TrackProgressCard({ title, counts }: TrackProgressCardProps) {
  const safeTotal = Math.max(0, counts.total);
  const safeSolved = Math.min(safeTotal, Math.max(0, counts.solved));

  const segments = [
    {
      key: "easy",
      label: "Easy",
      solved: counts.easy.solved,
      total: counts.easy.total,
      strokeClass: "stroke-success",
      textClass: "text-success",
    },
    {
      key: "medium",
      label: "Medium",
      solved: counts.medium.solved,
      total: counts.medium.total,
      strokeClass: "stroke-warning",
      textClass: "text-warning",
    },
    {
      key: "hard",
      label: "Hard",
      solved: counts.hard.solved,
      total: counts.hard.total,
      strokeClass: "stroke-destructive",
      textClass: "text-destructive-text",
    },
  ] as const;

  let cursorOffset = 0;
  const arcs = segments.map((seg) => {
    const segLen =
      safeTotal > 0 ? Math.max(0, (seg.solved / safeTotal) * CIRCUMFERENCE) : 0;
    const drawLen = segLen > GAP ? segLen - GAP : segLen;
    const dashOffset = -cursorOffset;
    cursorOffset += segLen;
    return {
      ...seg,
      drawLen: Number.isFinite(drawLen) ? drawLen : 0,
      dashOffset: Number.isFinite(dashOffset) ? dashOffset : 0,
    };
  });

  return (
    <section
      data-testid="track-progress-card"
      aria-label={`${title} progress`}
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
        <BarChart3 className="h-3.5 w-3.5 text-warning shrink-0" aria-hidden="true" />
        <span className="truncate">{title}</span>
      </div>

      <div className="flex items-center justify-between gap-3">
        <dl className="flex-1 space-y-2 text-xs">
          {segments.map((seg) => (
            <div key={seg.key} className="flex items-center justify-between gap-2">
              <dt className={`font-medium ${seg.textClass}`}>{seg.label}</dt>
              <dd className="font-mono tabular-nums text-text-primary">
                <span className="font-semibold">{seg.solved}</span>
                <span className="text-text-subtle">/{seg.total}</span>
              </dd>
            </div>
          ))}
        </dl>

        <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
          <svg
            width={SIZE}
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="-rotate-90"
            role="img"
            aria-label={`${safeSolved} of ${safeTotal} problems solved`}
          >
            <circle
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              strokeWidth={STROKE}
              className="stroke-border-subtle"
            />
            {safeTotal > 0 &&
              arcs.map(
                (arc) =>
                  arc.drawLen > 0 && (
                    <circle
                      key={arc.key}
                      cx={CENTER}
                      cy={CENTER}
                      r={RADIUS}
                      fill="none"
                      strokeWidth={STROKE}
                      strokeLinecap="butt"
                      strokeDasharray={`${arc.drawLen} ${CIRCUMFERENCE}`}
                      strokeDashoffset={arc.dashOffset}
                      className={`${arc.strokeClass} transition-[stroke-dasharray,stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none`}
                    />
                  )
              )}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
            <span
              data-testid="progress-donut-solved"
              className="text-2xl font-bold leading-none text-text-primary tabular-nums"
            >
              {safeSolved}
            </span>
            <span className="mt-1 text-[10px] font-medium text-text-subtle tabular-nums leading-tight">
              /{safeTotal}
              <br />
              Solved
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
