import { useEffect, useRef, useState, type FC } from "react";
import { Check, Copy, Link2, RefreshCw, X } from "lucide-react";
import type { ShareCreatedDto, ShareStatusDto } from "@pairprep/shared/scorecard";

export interface ShareSummaryModalProps {
  slug: string;
  isOpen: boolean;
  shareStatus: ShareStatusDto;
  onClose: () => void;
  onStatusChange: (next: ShareStatusDto) => void;
}

function formatShareDate(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const ShareSummaryModal: FC<ShareSummaryModalProps> = ({
  slug,
  isOpen,
  shareStatus,
  onClose,
  onStatusChange,
}) => {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(false);

  onCloseRef.current = onClose;
  busyRef.current = busy;

  useEffect(() => {
    if (!isOpen) {
      setCreatedUrl(null);
      setErrorMsg(null);
      setCopied(false);
      return;
    }
    const prevFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      prevFocus?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const createOrRegenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/v1/rooms/${encodeURIComponent(slug)}/share`, {
        method: "POST",
        credentials: "include",
        headers: { "X-Requested-With": "pairprep" },
      });
      if (!res.ok) {
        setErrorMsg("Could not create share link. Try again.");
        return;
      }
      const data = (await res.json()) as ShareCreatedDto;
      setCreatedUrl(data.shareUrl);
      onStatusChange({ active: true, createdAt: data.createdAt });
    } catch {
      setErrorMsg("Network error while creating share link.");
    } finally {
      setBusy(false);
    }
  };

  const revokeLink = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/rooms/${encodeURIComponent(slug)}/share`, {
        method: "DELETE",
        credentials: "include",
        headers: { "X-Requested-With": "pairprep" },
      });
      if (!res.ok && res.status !== 204) {
        setErrorMsg("Could not revoke share link.");
        return;
      }
      setCreatedUrl(null);
      setCopied(false);
      onStatusChange({ active: false, createdAt: null });
    } catch {
      setErrorMsg("Network error while revoking share link.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg("Select the URL and copy it manually.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-summary-dialog-title"
        data-testid="share-summary-modal"
        className="w-full max-w-lg rounded-xl border border-border-subtle bg-surface shadow-2xl overflow-hidden outline-none max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-2">
          <h2
            id="share-summary-dialog-title"
            className="text-base font-semibold text-text-primary flex items-center gap-2"
          >
            <Link2
              className="h-4 w-4 text-text-secondary"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            Share interview summary
          </h2>
          <button
            type="button"
            aria-label="Close share dialog"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary transition-colors duration-150 ease-out"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto overscroll-contain">
          <p className="text-sm text-text-secondary">
            Create a read-only link for hiring debriefs or mentors. Anyone with this link
            can inspect the summary until you revoke it or delete the room.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <div className="font-semibold text-text-primary">Included</div>
              <ul className="space-y-1 text-text-secondary">
                <li className="flex items-center gap-1.5">
                  <Check
                    className="h-3.5 w-3.5 text-success shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Final code &amp; authorship
                </li>
                <li className="flex items-center gap-1.5">
                  <Check
                    className="h-3.5 w-3.5 text-success shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Pass counts &amp; verdicts
                </li>
                <li className="flex items-center gap-1.5">
                  <Check
                    className="h-3.5 w-3.5 text-success shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Rubric scores &amp; notes
                </li>
                <li className="flex items-center gap-1.5">
                  <Check
                    className="h-3.5 w-3.5 text-success shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Read-only replay access
                </li>
              </ul>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-text-primary">Excluded</div>
              <ul className="space-y-1 text-text-secondary">
                <li className="flex items-center gap-1.5">
                  <X
                    className="h-3.5 w-3.5 text-destructive-text shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Hidden test inputs &amp; outputs
                </li>
                <li className="flex items-center gap-1.5">
                  <X
                    className="h-3.5 w-3.5 text-destructive-text shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Candidate private notes
                </li>
                <li className="flex items-center gap-1.5">
                  <X
                    className="h-3.5 w-3.5 text-destructive-text shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Emails &amp; account IDs
                </li>
                <li className="flex items-center gap-1.5">
                  <X
                    className="h-3.5 w-3.5 text-destructive-text shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Editing or room access
                </li>
              </ul>
            </div>
          </div>

          <div className="border-t border-border-subtle pt-4 space-y-3">
            {errorMsg && (
              <p className="text-xs text-destructive-text" role="alert">
                {errorMsg}
              </p>
            )}

            {createdUrl ? (
              <div className="space-y-2">
                <div className="flex items-stretch gap-2">
                  <input
                    type="text"
                    readOnly
                    data-testid="share-link-url-input"
                    aria-label="Shareable summary URL"
                    value={createdUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 rounded-md border border-border-input bg-canvas px-3 py-2 text-xs font-mono text-text-primary"
                  />
                  <button
                    type="button"
                    data-testid="share-link-copy-button"
                    onClick={() => void handleCopy()}
                    className="inline-flex h-10 sm:h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-fg hover:bg-primary-hover transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                  >
                    {copied ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy
                          className="h-3.5 w-3.5"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-text-subtle">
                  Save this URL now. Only its SHA-256 hash is stored on the server.
                </p>
              </div>
            ) : shareStatus.active ? (
              <p className="text-xs text-text-secondary tabular-nums">
                Active link created {formatShareDate(shareStatus.createdAt)}.
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {shareStatus.active ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="share-link-regenerate-button"
                    onClick={() => void createOrRegenerate()}
                    className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-primary hover:bg-surface-hover disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                  >
                    <RefreshCw
                      className="h-3.5 w-3.5"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    Regenerate link
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="share-link-revoke-button"
                    onClick={() => void revokeLink()}
                    className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-md border border-destructive/40 px-3 text-xs font-medium text-destructive-text hover:bg-destructive/10 disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                  >
                    Revoke link
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  data-testid="share-link-create-button"
                  onClick={() => void createOrRegenerate()}
                  className="inline-flex h-10 sm:h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-fg hover:bg-primary-hover disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                >
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  Create share link
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShareSummaryModal;
