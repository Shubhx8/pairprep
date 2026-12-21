import { useCallback, useEffect, useRef, useState } from "react";
import {
  mergeUserSettings,
  type UserEditorSettings,
  type UserLayoutSettings,
  type UserSettings,
} from "@pairprep/shared";
import {
  applyEditorPatch,
  applyLayoutPatch,
  createResetLayoutSettings,
  flushSettingsKeepalive,
  loadLocalUserSettings,
  saveLocalUserSettings,
  settingsApi,
} from "../lib/settingsClient.js";

export interface UseUserSettingsOptions {
  userId?: string | null;
  isAuthenticated: boolean;
}

const PUT_DEBOUNCE_MS = 200;

export function useUserSettings({ userId, isAuthenticated }: UseUserSettingsOptions) {
  const storageScopeId = isAuthenticated ? (userId ?? null) : null;
  const [settings, setSettings] = useState<UserSettings>(() =>
    loadLocalUserSettings(storageScopeId)
  );

  const revisionRef = useRef(0);
  const pendingPutRef = useRef<UserSettings | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef(isAuthenticated);
  authRef.current = isAuthenticated;

  // Re-load local cache when user scope changes
  useEffect(() => {
    setSettings(loadLocalUserSettings(storageScopeId));
  }, [storageScopeId]);

  // Hydrate from server for authenticated users, guarding against clobbering early edits
  useEffect(() => {
    if (!isAuthenticated || !userId) return;

    const startRevision = revisionRef.current;
    let cancelled = false;

    void settingsApi
      .getSettings()
      .then((remote) => {
        if (cancelled) return;
        if (revisionRef.current !== startRevision) return;
        const merged = mergeUserSettings(remote);
        setSettings(merged);
        saveLocalUserSettings(merged, userId);
      })
      .catch(() => {
        // Non-fatal: 401 or offline falls back cleanly to localStorage
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userId]);

  // Flush pending server save on pagehide / unmount
  useEffect(() => {
    const flushNow = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (authRef.current && pendingPutRef.current) {
        const payload = pendingPutRef.current;
        pendingPutRef.current = null;
        flushSettingsKeepalive(payload);
      }
    };

    window.addEventListener("pagehide", flushNow);
    return () => {
      window.removeEventListener("pagehide", flushNow);
      flushNow();
    };
  }, []);

  const commitSettings = useCallback(
    (updater: (prev: UserSettings) => UserSettings, immediate = false) => {
      revisionRef.current += 1;
      setSettings((prev) => {
        const next = updater(prev);
        saveLocalUserSettings(next, storageScopeId);

        if (authRef.current) {
          pendingPutRef.current = next;
          if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          if (immediate) {
            const payload = next;
            pendingPutRef.current = null;
            void settingsApi.putSettings(payload).catch(() => {
              // Keep localStorage intact if network save fails
            });
          } else {
            timerRef.current = setTimeout(() => {
              timerRef.current = null;
              const payload = pendingPutRef.current;
              pendingPutRef.current = null;
              if (payload && authRef.current) {
                void settingsApi.putSettings(payload).catch(() => {
                  // Ignore transient network errors
                });
              }
            }, PUT_DEBOUNCE_MS);
          }
        }

        return next;
      });
    },
    [storageScopeId]
  );

  const updateLayout = useCallback(
    (patch: Partial<UserLayoutSettings>, immediate = false) => {
      commitSettings((prev) => applyLayoutPatch(prev, patch), immediate);
    },
    [commitSettings]
  );

  const updateEditor = useCallback(
    (patch: Partial<UserEditorSettings>, immediate = false) => {
      commitSettings((prev) => applyEditorPatch(prev, patch), immediate);
    },
    [commitSettings]
  );

  const resetLayout = useCallback(() => {
    commitSettings((prev) => createResetLayoutSettings(prev), true);
  }, [commitSettings]);

  return {
    settings,
    updateLayout,
    updateEditor,
    resetLayout,
  };
}
