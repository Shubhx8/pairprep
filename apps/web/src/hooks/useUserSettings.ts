import { useCallback, useEffect, useRef, useState } from "react";
import {
  mergeUserSettings,
  type UserAppearanceSettings,
  type UserEditorSettings,
  type UserLayoutSettings,
  type UserSettings,
} from "@pairprep/shared";
import {
  applyAppearancePatch,
  applyEditorPatch,
  applyLayoutPatch,
  createResetAllSettings,
  createResetLayoutSettings,
  flushSettingsKeepalive,
  hasLocalUserSettings,
  loadLocalUserSettings,
  saveLocalUserSettings,
  settingsApi,
} from "../lib/settingsClient.js";

export interface UseUserSettingsOptions {
  userId?: string | null;
  isAuthenticated: boolean;
  isAuthLoading?: boolean;
}

const PUT_DEBOUNCE_MS = 200;

export function useUserSettings({
  userId,
  isAuthenticated,
  isAuthLoading = false,
}: UseUserSettingsOptions) {
  const storageScopeId = isAuthenticated ? (userId ?? null) : null;
  const [scopeState, setScopeState] = useState<{
    scopeId: string | null;
    settings: UserSettings;
  }>(() => ({
    scopeId: storageScopeId,
    settings: loadLocalUserSettings(storageScopeId),
  }));
  const [remoteSyncedScope, setRemoteSyncedScope] = useState<string | null>(null);

  if (scopeState.scopeId !== storageScopeId) {
    const loaded = loadLocalUserSettings(storageScopeId);
    setScopeState({ scopeId: storageScopeId, settings: loaded });
  }

  const settings = scopeState.settings;
  const settingsRef = useRef<UserSettings>(settings);
  settingsRef.current = settings;
  const revisionRef = useRef(0);
  const pendingPutRef = useRef<UserSettings | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef(isAuthenticated);
  authRef.current = isAuthenticated;

  // Cancel stale pending saves when user scope changes
  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingPutRef.current = null;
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
        settingsRef.current = merged;
        setScopeState({ scopeId: userId, settings: merged });
        saveLocalUserSettings(merged, userId);
      })
      .catch(() => {
        // Non-fatal: 401 or offline falls back cleanly to localStorage
      })
      .finally(() => {
        if (!cancelled) {
          setRemoteSyncedScope(userId);
        }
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
      const next = updater(settingsRef.current);
      settingsRef.current = next;
      setScopeState({ scopeId: storageScopeId, settings: next });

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

  const updateAppearance = useCallback(
    (patch: Partial<UserAppearanceSettings>, immediate = false) => {
      commitSettings((prev) => applyAppearancePatch(prev, patch), immediate);
    },
    [commitSettings]
  );

  const resetLayout = useCallback(() => {
    commitSettings((prev) => createResetLayoutSettings(prev), true);
  }, [commitSettings]);

  const resetAll = useCallback(() => {
    commitSettings(() => createResetAllSettings(), true);
  }, [commitSettings]);

  const isAppearanceHydrated =
    !isAuthLoading &&
    (!isAuthenticated ||
      hasLocalUserSettings(storageScopeId) ||
      remoteSyncedScope === storageScopeId);

  return {
    settings,
    isAppearanceHydrated,
    updateLayout,
    updateEditor,
    updateAppearance,
    resetLayout,
    resetAll,
  };
}
