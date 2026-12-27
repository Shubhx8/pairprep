import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Clock, ArrowRight } from "lucide-react";
import { Button } from "../ui/Button.js";

function extractRoomSlug(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /\/r\/([A-Za-z0-9_-]+)/.exec(trimmed);
  if (match && match[1]) return match[1];
  if (/^[A-Za-z0-9_-]{6,64}$/.test(trimmed)) return trimmed;
  return null;
}

export interface QuickLaunchCardProps {
  onStartInterview: (durationMin: number) => void;
}

export function QuickLaunchCard({ onStartInterview }: QuickLaunchCardProps) {
  const navigate = useNavigate();
  const [joinInput, setJoinInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    const slug = extractRoomSlug(joinInput);
    if (!slug) {
      setJoinError("Paste a room URL (/r/...) or invite slug.");
      return;
    }
    setJoinError(null);
    navigate(`/r/${slug}`);
  };

  return (
    <section
      data-testid="quick-launch-card"
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-4"
    >
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-text-primary tracking-tight">
          <Clock className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
          <span>Quick Mock Interview</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {[30, 45, 60].map((min) => (
            <button
              key={min}
              type="button"
              data-testid={`quick-interview-${min}`}
              onClick={() => onStartInterview(min)}
              className="h-8 rounded-lg border border-border-subtle bg-surface-subtle text-xs font-mono font-medium tabular-nums text-text-primary hover:border-primary/40 hover:text-primary transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:active:scale-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {min}m
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleJoin}
        className="pt-3 border-t border-border-subtle space-y-2"
      >
        <label
          htmlFor="quick-join-room-input"
          className="block text-xs font-medium text-text-secondary"
        >
          Join by link
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id="quick-join-room-input"
            type="text"
            value={joinInput}
            onChange={(e) => {
              setJoinInput(e.target.value);
              if (joinError) setJoinError(null);
            }}
            placeholder="/r/slug or invite code"
            className="flex-1 min-w-0 h-8 rounded-lg border border-border-input bg-canvas px-2.5 text-xs font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            className="h-8 px-2.5 text-xs shrink-0 gap-1"
          >
            Join
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Button>
        </div>
        {joinError && (
          <p role="alert" className="text-[11px] text-destructive-text">
            {joinError}
          </p>
        )}
      </form>
    </section>
  );
}
