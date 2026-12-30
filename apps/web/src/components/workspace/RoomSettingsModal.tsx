import { useEffect, useMemo, useRef, useState, type FC, type FormEvent } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import type { RoomDto, RoomMemberDetailDto } from "@pairprep/shared";
import { apiClient, ApiClientError } from "../../lib/apiClient.js";

export interface RoomSettingsModalProps {
  open: boolean;
  slug: string;
  roomTitle: string;
  roomType: "practice" | "interview";
  roomStatus: string;
  ownerId: string;
  members: readonly RoomMemberDetailDto[];
  onClose: () => void;
  onRenamed: (nextTitle: string) => void;
  onRotated: (newSlug: string) => void;
  onTransferred: (newOwnerId: string, newOwnerMemberDocId: string) => void;
}

export const RoomSettingsModal: FC<RoomSettingsModalProps> = ({
  open,
  slug,
  roomTitle,
  roomType,
  roomStatus,
  ownerId,
  members,
  onClose,
  onRenamed,
  onRotated,
  onTransferred,
}) => {
  const [titleInput, setTitleInput] = useState(roomTitle);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [savingTitle, setSavingTitle] = useState(false);

  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateStatus, setRotateStatus] = useState<string | null>(null);
  const [rotateError, setRotateError] = useState<string | null>(null);

  const [selectedMemberDocId, setSelectedMemberDocId] = useState("");
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const roomTitleRef = useRef(roomTitle);
  const isBusyRef = useRef(false);

  onCloseRef.current = onClose;
  roomTitleRef.current = roomTitle;
  isBusyRef.current = savingTitle || rotating || transferring;

  useEffect(() => {
    if (!open) {
      setConfirmRotate(false);
      setConfirmTransfer(false);
      setTitleError(null);
      setRotateError(null);
      setRotateStatus(null);
      setTransferError(null);
      return;
    }
    setTitleInput(roomTitleRef.current);
    const prevFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusyRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open]);

  const eligibleMembers = useMemo(
    () =>
      members.filter((m) => !m.isGuest && m.memberId !== ownerId && m.role !== "owner"),
    [members, ownerId]
  );

  useEffect(() => {
    if (
      selectedMemberDocId &&
      !eligibleMembers.some((m) => m.id === selectedMemberDocId)
    ) {
      setSelectedMemberDocId("");
      setConfirmTransfer(false);
    }
  }, [eligibleMembers, selectedMemberDocId]);

  if (!open) return null;

  const isClosed = roomStatus === "ended" || roomStatus === "archived";
  const trimmedTitle = titleInput.trim();
  const isTitleChanged = trimmedTitle !== roomTitle.trim();
  const isTitleValid = trimmedTitle.length >= 1 && [...trimmedTitle].length <= 100;

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isClosed) return;
    if (!isTitleValid) {
      setTitleError("Title must be 1 to 100 characters.");
      return;
    }
    if (!isTitleChanged) return;

    setSavingTitle(true);
    setTitleError(null);
    try {
      const res = await apiClient.patch<{ room: RoomDto }>(
        `/rooms/${encodeURIComponent(slug)}`,
        { title: trimmedTitle }
      );
      onRenamed(res.room.title);
    } catch (err) {
      setTitleError(
        err instanceof ApiClientError ? err.message : "Could not rename room."
      );
    } finally {
      setSavingTitle(false);
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    setRotateError(null);
    setRotateStatus(null);
    try {
      const res = await apiClient.post<{ slug: string; room: RoomDto }>(
        `/rooms/${encodeURIComponent(slug)}/rotate-link`,
        {}
      );
      const nextUrl = `${window.location.origin}/r/${encodeURIComponent(res.slug)}`;
      try {
        await navigator.clipboard.writeText(nextUrl);
        setRotateStatus("Invite link rotated and copied. You remain connected.");
      } catch {
        setRotateStatus("Invite link rotated. You remain connected.");
      }
      setConfirmRotate(false);
      onRotated(res.slug);
    } catch (err) {
      setRotateError(
        err instanceof ApiClientError ? err.message : "Could not rotate invite link."
      );
    } finally {
      setRotating(false);
    }
  };

  const handleTransfer = async () => {
    if (!selectedMemberDocId || isClosed) return;
    setTransferring(true);
    setTransferError(null);
    try {
      const res = await apiClient.patch<{ room: RoomDto }>(
        `/rooms/${encodeURIComponent(slug)}`,
        { newOwnerMemberDocId: selectedMemberDocId }
      );
      setConfirmTransfer(false);
      onTransferred(res.room.ownerId, selectedMemberDocId);
      onClose();
    } catch (err) {
      setTransferError(
        err instanceof ApiClientError ? err.message : "Could not transfer ownership."
      );
    } finally {
      setTransferring(false);
    }
  };

  const selectedMember = eligibleMembers.find((m) => m.id === selectedMemberDocId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !savingTitle && !rotating && !transferring) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-settings-title"
        data-testid="room-settings-modal"
        className="w-full max-w-lg max-h-[90vh] rounded-xl border border-border-subtle bg-surface shadow-2xl overflow-hidden outline-none flex flex-col"
      >
        <div className="h-14 shrink-0 px-5 border-b border-border-subtle flex items-center justify-between gap-2">
          <h2
            id="room-settings-title"
            className="text-base font-semibold text-text-primary"
          >
            Room settings
          </h2>
          <button
            type="button"
            aria-label="Close room settings"
            disabled={savingTitle || rotating || transferring}
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary disabled:opacity-50 transition-colors duration-150 ease-out"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-border-subtle">
          {/* Section 1: General / Rename */}
          <form onSubmit={handleRenameSubmit} className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">General</h3>
            <div className="space-y-1.5">
              <label
                htmlFor="room-settings-title-input"
                className="block text-xs font-medium text-text-secondary"
              >
                Room title
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="room-settings-title-input"
                  data-testid="room-settings-title-input"
                  type="text"
                  value={titleInput}
                  disabled={savingTitle || isClosed}
                  maxLength={100}
                  onChange={(e) => {
                    setTitleInput(e.target.value);
                    if (titleError) setTitleError(null);
                  }}
                  className="flex-1 min-w-0 h-10 sm:h-9 rounded-md border border-border-input bg-canvas px-3 text-sm text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                />
                <button
                  type="submit"
                  data-testid="room-settings-save-title"
                  disabled={savingTitle || isClosed || !isTitleChanged || !isTitleValid}
                  className="inline-flex h-10 sm:h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-fg hover:bg-primary-hover disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  {savingTitle ? "Saving…" : "Save"}
                </button>
              </div>
              {titleError && (
                <p className="text-xs text-destructive-text" role="alert">
                  {titleError}
                </p>
              )}
              {isClosed && (
                <p className="text-xs text-text-subtle">Ended rooms cannot be renamed.</p>
              )}
            </div>
          </form>

          {/* Section 2: Invite Link Rotation */}
          <div className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">Invite link</h3>
            <p className="text-xs text-text-secondary leading-relaxed">
              Rotating generates a new URL. Old links stop working immediately; connected
              participants stay synced.
            </p>
            {rotateStatus && (
              <p className="text-xs text-success" role="status">
                {rotateStatus}
              </p>
            )}
            {rotateError && (
              <p className="text-xs text-destructive-text" role="alert">
                {rotateError}
              </p>
            )}
            {confirmRotate ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="room-settings-confirm-rotate"
                  disabled={rotating}
                  onClick={() => void handleRotate()}
                  className="inline-flex h-10 sm:h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                >
                  <RefreshCw
                    className="h-3.5 w-3.5"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  {rotating ? "Rotating…" : "Confirm rotation"}
                </button>
                <button
                  type="button"
                  disabled={rotating}
                  onClick={() => setConfirmRotate(false)}
                  className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="room-settings-rotate-button"
                onClick={() => {
                  setRotateStatus(null);
                  setRotateError(null);
                  setConfirmRotate(true);
                }}
                className="inline-flex h-10 sm:h-9 items-center justify-center gap-1.5 rounded-md border border-border-subtle bg-surface-subtle px-3.5 text-xs font-medium text-text-primary hover:bg-surface-hover transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
              >
                <RefreshCw
                  className="h-3.5 w-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                Rotate invite link
              </button>
            )}
          </div>

          {/* Section 3: Ownership Transfer */}
          <div className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">Ownership</h3>
            {roomType === "interview" ? (
              <p
                data-testid="room-settings-interview-transfer-note"
                className="text-xs text-text-subtle"
              >
                Ownership transfer is not available in interview rooms.
              </p>
            ) : isClosed ? (
              <p className="text-xs text-text-subtle">
                Ownership cannot be transferred after the room has ended.
              </p>
            ) : eligibleMembers.length === 0 ? (
              <p className="text-xs text-text-subtle">
                Invite a signed-in participant to transfer ownership. Guests are not
                eligible.
              </p>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-text-secondary">
                  Transfer ownership to a signed-in participant. Your role becomes editor
                  immediately.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    aria-label="Select new room owner"
                    data-testid="room-settings-transfer-select"
                    value={selectedMemberDocId}
                    disabled={transferring}
                    onChange={(e) => {
                      setSelectedMemberDocId(e.target.value);
                      setConfirmTransfer(false);
                      setTransferError(null);
                    }}
                    className="flex-1 min-w-0 h-10 sm:h-9 rounded-md border border-border-input bg-canvas px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  >
                    <option value="">Select participant</option>
                    {eligibleMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                  {!confirmTransfer && (
                    <button
                      type="button"
                      data-testid="room-settings-transfer-button"
                      disabled={!selectedMemberDocId || transferring}
                      onClick={() => setConfirmTransfer(true)}
                      className="inline-flex h-10 sm:h-9 shrink-0 items-center justify-center rounded-md border border-destructive/40 px-3.5 text-xs font-medium text-destructive-text hover:bg-destructive/10 disabled:opacity-50 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none"
                    >
                      Transfer
                    </button>
                  )}
                </div>

                {confirmTransfer && selectedMember && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="room-settings-confirm-transfer"
                      disabled={transferring}
                      onClick={() => void handleTransfer()}
                      className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md bg-destructive px-3.5 text-xs font-semibold text-destructive-fg hover:opacity-90 disabled:opacity-50"
                    >
                      {transferring
                        ? "Transferring…"
                        : `Transfer to ${selectedMember.displayName}`}
                    </button>
                    <button
                      type="button"
                      disabled={transferring}
                      onClick={() => setConfirmTransfer(false)}
                      className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-secondary hover:text-text-primary"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {transferError && (
                  <p className="text-xs text-destructive-text" role="alert">
                    {transferError}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default RoomSettingsModal;
