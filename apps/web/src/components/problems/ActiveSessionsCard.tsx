import { useState, useRef, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Check, Copy } from "lucide-react";
import type { RoomDto } from "@pairprep/shared";
import { cn } from "../../lib/utils.js";

export interface ActiveSessionsCardProps {
  rooms: RoomDto[];
  isLoading: boolean;
}

export function ActiveSessionsCard({ rooms, isLoading }: ActiveSessionsCardProps) {
  const navigate = useNavigate();
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const activeRooms = rooms
    .filter((r) => r.status === "open" || r.status === "live")
    .slice(0, 3);

  const handleCopy = async (slug: string) => {
    const url = `${window.location.origin}/r/${slug}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedSlug(slug);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedSlug(null), 1500);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  };

  return (
    <section
      data-testid="active-sessions-card"
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-text-primary tracking-tight tabular-nums">
          Active Sessions ({activeRooms.length})
        </h2>
        <Link
          to="/dashboard"
          className="text-[11px] font-medium text-text-secondary hover:text-primary transition-colors inline-flex items-center gap-0.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          View all
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      </div>

      {isLoading ? (
        <p className="text-xs text-text-subtle py-2">Loading sessions...</p>
      ) : activeRooms.length === 0 ? (
        <p className="text-xs text-text-subtle py-1">No active sessions right now.</p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {activeRooms.map((room) => (
            <li
              key={room.id}
              className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full shrink-0",
                      room.status === "live" ? "bg-success" : "bg-primary"
                    )}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-medium text-text-primary truncate">
                    {room.title}
                  </span>
                </div>
                <p className="text-[11px] text-text-subtle mt-0.5 capitalize tabular-nums">
                  {room.type} · {room.language} · {room.memberCount}/
                  {room.type === "interview" ? 2 : 6}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy(room.slug)}
                  aria-label={`Copy invite link for ${room.title}`}
                  title="Copy invite link"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-subtle bg-surface-subtle text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copiedSlug === room.slug ? (
                    <Check className="h-3 w-3 text-success" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/r/${room.slug}`)}
                  className="inline-flex h-7 items-center rounded-md border border-border-subtle bg-surface-subtle px-2 text-[11px] font-medium text-text-primary hover:border-primary/40 hover:text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Resume
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
