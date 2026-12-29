import { useState, useEffect, type FormEvent } from "react";
import { useAuth } from "../lib/authContext.js";
import { apiClient, ApiClientError } from "../lib/apiClient.js";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from "./ui/Modal.js";
import { Button } from "./ui/Button.js";
import { Input } from "./ui/Input.js";
import { toast } from "./ui/Toast.js";
import type { UserPrivateDto } from "@pairprep/shared";
import { User, Shield, Mail, CheckCircle2 } from "lucide-react";

export interface ProfileModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProfileModal({ open, onOpenChange }: ProfileModalProps) {
  const { user, refreshMe } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName || "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteInput, setDeleteInput] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.displayName) {
      setDisplayName(user.displayName);
    }
  }, [user]);

  useEffect(() => {
    if (!open) {
      setShowDeleteConfirm(false);
      setDeleteInput("");
      setDeleteError(null);
    }
  }, [open]);

  if (!user) return null;

  const isDeleteReady = deleteInput === "DELETE" && !isDeletingAccount;

  const handleDeleteAccount = async () => {
    if (!isDeleteReady) return;
    setIsDeletingAccount(true);
    setDeleteError(null);
    try {
      const res = await fetch("/api/v1/me", {
        method: "DELETE",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "pairprep",
        },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!res.ok && res.status !== 204) {
        let msg = "Could not delete account. Please try again.";
        try {
          const body = (await res.json()) as { error?: { message?: string } };
          if (body?.error?.message) msg = body.error.message;
        } catch {
          // keep fallback
        }
        setDeleteError(msg);
        return;
      }
      toast.success("Account deleted");
      onOpenChange(false);
      window.location.assign("/");
    } catch {
      setDeleteError("Network error while deleting account.");
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();

    if (!trimmed || trimmed.length < 1 || [...trimmed].length > 40) {
      setError("Display name must be between 1 and 40 characters.");
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await apiClient.patch<UserPrivateDto>("/me", {
        displayName: trimmed,
      });

      await refreshMe();
      toast.success("Profile updated successfully");
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Failed to update profile. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!isDeletingAccount) onOpenChange(next);
      }}
    >
      <ModalContent className="w-[calc(100vw-2rem)] max-w-[min(28rem,calc(100vw-2rem))] p-4 sm:p-6 max-h-[90vh] overflow-y-auto overscroll-contain">
        <form onSubmit={handleSubmit} className="space-y-5">
          <ModalHeader>
            <div className="flex items-center gap-2 text-primary mb-1">
              <User className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Account Settings
              </span>
            </div>
            <ModalTitle>Edit Profile</ModalTitle>
            <ModalDescription>
              Manage your display name and view authenticated account credentials.
            </ModalDescription>
          </ModalHeader>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
            >
              {error}
            </div>
          )}

          <div className="space-y-4">
            <Input
              id="profile-display-name"
              label="Display Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
              helperText="1–40 characters visible in collaborative rooms and scorecards."
              disabled={isSubmitting || isDeletingAccount}
            />

            <div className="rounded-xl border border-border-subtle bg-surface-subtle p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between text-text-secondary">
                <span className="flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-text-subtle" /> Auth Provider
                </span>
                <span className="font-mono uppercase font-semibold text-text-primary">
                  {user.provider}
                </span>
              </div>

              {user.email && (
                <div className="flex items-center justify-between gap-2 text-text-secondary pt-1 border-t border-border-subtle">
                  <span className="flex items-center gap-1.5 shrink-0">
                    <Mail className="h-3.5 w-3.5 text-text-subtle" /> Registered Email
                  </span>
                  <span className="font-mono text-text-primary truncate min-w-0">
                    {user.email}
                  </span>
                </div>
              )}
            </div>
          </div>

          <ModalFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting || isDeletingAccount}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSubmitting}
              disabled={isDeletingAccount}
            >
              <CheckCircle2 className="h-4 w-4 mr-1.5" /> Save Changes
            </Button>
          </ModalFooter>
        </form>

        {/* Danger Zone (T26 DELETE /api/v1/me) */}
        <div
          data-testid="profile-danger-zone"
          className="mt-5 pt-5 border-t border-border-subtle space-y-3"
        >
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-destructive-text">Danger zone</h3>
            <p className="text-xs text-text-secondary leading-relaxed">
              Permanently delete your account, owned rooms, custom problems, and saved
              bookmarks. Rooms owned by others stay intact with your messages labeled
              &ldquo;Deleted User&rdquo;.
            </p>
          </div>

          {!showDeleteConfirm ? (
            <button
              type="button"
              data-testid="profile-delete-account-trigger"
              onClick={() => {
                setDeleteInput("");
                setDeleteError(null);
                setShowDeleteConfirm(true);
              }}
              className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md border border-destructive/40 px-3.5 text-xs font-medium text-destructive-text hover:bg-destructive/10 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Delete account
            </button>
          ) : (
            <div
              data-testid="profile-delete-confirm-panel"
              className="pt-3 border-t border-destructive/30 space-y-3"
            >
              <div className="space-y-1 text-xs text-text-secondary">
                <p>
                  <span className="font-semibold text-text-primary">Deleted:</span> Owned
                  rooms, custom problems, profile, reflections, and active sessions.
                </p>
                <p>
                  <span className="font-semibold text-text-primary">Kept:</span> Other
                  users&rsquo; rooms (&ldquo;Deleted User&rdquo; fallback).
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="delete-account-confirm-input"
                  className="block text-xs font-medium text-text-primary"
                >
                  Type <span className="font-mono font-semibold">DELETE</span> to confirm
                </label>
                <input
                  id="delete-account-confirm-input"
                  data-testid="delete-account-confirm-input"
                  type="text"
                  autoComplete="off"
                  value={deleteInput}
                  disabled={isDeletingAccount}
                  onChange={(e) => {
                    setDeleteInput(e.target.value);
                    if (deleteError) setDeleteError(null);
                  }}
                  placeholder="DELETE"
                  className="w-full h-10 sm:h-9 rounded-md border border-border-input bg-canvas px-3 text-sm font-mono text-text-primary placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                />
              </div>

              {deleteError && (
                <p className="text-xs text-destructive-text" role="alert">
                  {deleteError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isDeletingAccount}
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setDeleteInput("");
                    setDeleteError(null);
                  }}
                  className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md border border-border-subtle bg-surface-subtle px-3 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="profile-confirm-delete-account"
                  disabled={!isDeleteReady}
                  onClick={() => void handleDeleteAccount()}
                  className="inline-flex h-10 sm:h-9 items-center justify-center rounded-md bg-destructive px-3.5 text-xs font-semibold text-destructive-fg hover:opacity-90 disabled:opacity-40 transition-[transform,colors] duration-150 ease-out enabled:active:scale-[0.96] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isDeletingAccount ? "Deleting account…" : "Permanently delete"}
                </button>
              </div>
            </div>
          )}
        </div>
      </ModalContent>
    </Modal>
  );
}
