import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { X } from "lucide-react";
import {
  SCORECARD_AUTOSAVE_DEBOUNCE_MS,
  SCORECARD_COMMENTS_MAX_CHARS,
  SCORECARD_RATING_LABELS,
  SCORECARD_RUBRIC_KEYS,
  SCORECARD_RUBRIC_LABELS,
  type ScorecardDto,
  type ScorecardRubricKey,
  type ScorecardScores,
} from "@pairprep/shared/scorecard";

export interface ScorecardPanelProps {
  slug: string;
  isOpen: boolean;
  onClose: () => void;
  /** Registers an async flush function so RoomPage awaits saves before POST /interview/end. */
  onRegisterFlush?: (fn: (() => Promise<void>) | null) => void;
}

type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

function formatShortTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const ScorecardPanel: FC<ScorecardPanelProps> = ({
  slug,
  isOpen,
  onClose,
  onRegisterFlush,
}) => {
  const [scores, setScores] = useState<ScorecardScores>({});
  const [comments, setComments] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [lastSavedIso, setLastSavedIso] = useState<string | null>(null);

  const scoresRef = useRef<ScorecardScores>({});
  const commentsRef = useRef("");
  const versionRef = useRef<number | undefined>(undefined);
  const isDirtyRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingKeyRef = useRef<string | null>(null);
  const pendingPayloadJsonRef = useRef<string | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);

  scoresRef.current = scores;
  commentsRef.current = comments;

  const loadScorecard = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/rooms/${encodeURIComponent(slug)}/summary`, {
        credentials: "include",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { scorecard?: ScorecardDto | null };
      if (body.scorecard) {
        setScores(body.scorecard.scores ?? {});
        setComments(body.scorecard.comments ?? "");
        scoresRef.current = body.scorecard.scores ?? {};
        commentsRef.current = body.scorecard.comments ?? "";
        versionRef.current = body.scorecard.version;
        setLastSavedIso(body.scorecard.updatedAt);
        setSaveStatus("saved");
      } else {
        versionRef.current = 0;
        setSaveStatus("idle");
      }
      isDirtyRef.current = false;
      pendingKeyRef.current = null;
      pendingPayloadJsonRef.current = null;
    } catch {
      // Keep editable state cleanly
    } finally {
      setLoaded(true);
    }
  }, [slug]);

  useEffect(() => {
    if (!loaded && isOpen) {
      void loadScorecard();
    }
  }, [isOpen, loaded, loadScorecard]);

  const executeSave = useCallback(
    (useKeepalive = false): Promise<void> => {
      if (!slug || !isDirtyRef.current) {
        return inFlightRef.current ?? Promise.resolve();
      }

      const payload = {
        scores: scoresRef.current,
        comments: commentsRef.current,
        ...(versionRef.current !== undefined
          ? { expectedVersion: versionRef.current }
          : {}),
      };
      const payloadJson = JSON.stringify(payload);
      // Reuse Idempotency-Key strictly when retrying the exact same payload
      const idempotencyKey =
        pendingPayloadJsonRef.current === payloadJson && pendingKeyRef.current
          ? pendingKeyRef.current
          : makeUuid();
      pendingPayloadJsonRef.current = payloadJson;
      pendingKeyRef.current = idempotencyKey;

      setSaveStatus("saving");

      const run = (async () => {
        try {
          const res = await fetch(`/api/v1/rooms/${encodeURIComponent(slug)}/scorecard`, {
            method: "PUT",
            keepalive: useKeepalive,
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              "X-Requested-With": "pairprep",
              "Idempotency-Key": idempotencyKey,
            },
            body: payloadJson,
          });

          if (res.status === 409) {
            setSaveStatus("conflict");
            return;
          }
          if (!res.ok) {
            setSaveStatus("error");
            return;
          }

          const data = (await res.json()) as {
            scorecard: ScorecardDto;
            updatedAt: string;
          };
          versionRef.current = data.scorecard.version;
          setLastSavedIso(data.updatedAt);

          // Clear dirty flag only if nothing changed while request was in flight
          if (pendingPayloadJsonRef.current === payloadJson) {
            isDirtyRef.current = false;
            pendingKeyRef.current = null;
            pendingPayloadJsonRef.current = null;
            setSaveStatus("saved");
          }
        } catch {
          setSaveStatus("error");
        }
      })();

      const tracked = run.finally(() => {
        if (inFlightRef.current === tracked) {
          inFlightRef.current = null;
        }
      });
      inFlightRef.current = tracked;
      return tracked;
    },
    [slug]
  );

  const flushPendingSave = useCallback(async () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (inFlightRef.current) {
      await inFlightRef.current;
    }
    if (isDirtyRef.current) {
      await executeSave(false);
    }
  }, [executeSave]);

  useEffect(() => {
    onRegisterFlush?.(flushPendingSave);
    return () => {
      onRegisterFlush?.(null);
    };
  }, [onRegisterFlush, flushPendingSave]);

  // Flush on pagehide using keepalive: true (zero data loss on tab close)
  useEffect(() => {
    const onPageHide = () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (isDirtyRef.current) {
        void executeSave(true);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (isDirtyRef.current) {
        void executeSave(true);
      }
    };
  }, [executeSave]);

  const scheduleAutosave = useCallback(() => {
    isDirtyRef.current = true;
    pendingKeyRef.current = null;
    pendingPayloadJsonRef.current = null;
    setSaveStatus("saving");
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void executeSave(false);
    }, SCORECARD_AUTOSAVE_DEBOUNCE_MS);
  }, [executeSave]);

  const handleSelectRating = (key: ScorecardRubricKey, value: number) => {
    const next = { ...scoresRef.current, [key]: value };
    setScores(next);
    scoresRef.current = next;
    scheduleAutosave();
  };

  const handleRatingKeyDown = (
    key: ScorecardRubricKey,
    e: ReactKeyboardEvent<HTMLDivElement>
  ) => {
    const current = scoresRef.current[key] ?? 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      handleSelectRating(key, Math.min(5, Math.max(1, current + 1)));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      handleSelectRating(key, Math.max(1, current <= 1 ? 1 : current - 1));
    } else if (/^[1-5]$/.test(e.key)) {
      e.preventDefault();
      handleSelectRating(key, Number(e.key));
    }
  };

  const handleClose = () => {
    void flushPendingSave();
    onClose();
  };

  if (!isOpen) return null;

  const statusText =
    saveStatus === "saving"
      ? "Saving…"
      : saveStatus === "saved" && lastSavedIso
        ? `Saved ${formatShortTime(lastSavedIso)}`
        : saveStatus === "error"
          ? "Not saved"
          : saveStatus === "conflict"
            ? "Updated elsewhere"
            : "Autosaves";

  return (
    <aside
      data-testid="scorecard-panel"
      aria-label="Interview scorecard"
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[390px] bg-surface border-l border-border-subtle shadow-2xl flex flex-col"
    >
      <div className="h-12 shrink-0 border-b border-border-subtle px-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-text-primary">Scorecard</h2>
        <div className="flex items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            data-testid="scorecard-save-status"
            className={`text-xs tabular-nums ${
              saveStatus === "error"
                ? "text-destructive-text"
                : saveStatus === "conflict"
                  ? "text-warning"
                  : "text-text-subtle"
            }`}
          >
            {statusText}
          </span>
          {saveStatus === "error" && (
            <button
              type="button"
              onClick={() => void executeSave(false)}
              className="text-xs font-medium text-destructive-text underline hover:opacity-80"
            >
              Retry
            </button>
          )}
          <button
            type="button"
            aria-label="Close scorecard"
            onClick={handleClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary transition-colors duration-150 ease-out"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {saveStatus === "conflict" && (
        <div className="border-b border-border-subtle bg-warning/10 px-4 py-2 flex items-center justify-between gap-2 text-xs text-warning">
          <span>Updated in another tab.</span>
          <button
            type="button"
            onClick={() => void loadScorecard()}
            className="font-medium underline"
          >
            Reload latest
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-5">
        {SCORECARD_RUBRIC_KEYS.map((key) => {
          const val = scores[key];
          return (
            <div key={key} className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-text-primary">
                  {SCORECARD_RUBRIC_LABELS[key]}
                </span>
                <span className="text-xs font-mono text-text-secondary tabular-nums">
                  {val ? `${val} / 5 · ${SCORECARD_RATING_LABELS[val]}` : "— / 5"}
                </span>
              </div>
              <div
                role="radiogroup"
                aria-label={SCORECARD_RUBRIC_LABELS[key]}
                onKeyDown={(e) => handleRatingKeyDown(key, e)}
                className="grid grid-cols-5 gap-1.5"
              >
                {[1, 2, 3, 4, 5].map((n) => {
                  const selected = val === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`scorecard-rate-${key}-${n}`}
                      onClick={() => handleSelectRating(key, n)}
                      className={`h-10 sm:h-9 rounded-md border text-xs font-mono font-medium tabular-nums transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        selected
                          ? "border-primary bg-primary text-primary-fg font-semibold"
                          : "border-border-subtle bg-surface-subtle text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="border-t border-border-subtle pt-4 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor="scorecard-panel-comments"
              className="text-sm font-medium text-text-primary"
            >
              Notes
            </label>
            <span className="text-[11px] font-mono text-text-subtle tabular-nums">
              {comments.length} / {SCORECARD_COMMENTS_MAX_CHARS}
            </span>
          </div>
          <textarea
            id="scorecard-panel-comments"
            data-testid="scorecard-comments-input"
            value={comments}
            maxLength={SCORECARD_COMMENTS_MAX_CHARS}
            rows={7}
            placeholder="Record concrete observations on approach, code structure, and edge cases."
            onChange={(e) => {
              const next = e.target.value;
              setComments(next);
              commentsRef.current = next;
              scheduleAutosave();
            }}
            className="w-full rounded-md border border-border-input bg-canvas px-3 py-2 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-y"
          />
        </div>
      </div>

      <div className="shrink-0 border-t border-border-subtle px-4 py-2.5 text-xs text-text-subtle">
        Visible to candidate only after you end the interview.
      </div>
    </aside>
  );
};

export default ScorecardPanel;
