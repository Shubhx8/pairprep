import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_VERSION,
  mergeUserSettings,
  type UserEditorSettings,
  type UserLayoutSettings,
  type UserSettings,
} from "@pairprep/shared";
import { apiRequest, ApiClientError, resolveApiUrl } from "./apiClient.js";
import { loadHighlightsEnabled, saveHighlightsEnabled } from "./liveIndicatorHelpers.js";

const GUEST_STORAGE_KEY = "pairprep:user-settings:v1";
const USER_STORAGE_KEY_PREFIX = "pairprep:user-settings:v1:";

export function getSettingsStorageKey(userId?: string | null): string {
  return userId ? `${USER_STORAGE_KEY_PREFIX}${userId}` : GUEST_STORAGE_KEY;
}

export function loadLocalUserSettings(userId?: string | null): UserSettings {
  if (typeof window === "undefined") {
    return mergeUserSettings(undefined);
  }
  try {
    const raw = window.localStorage.getItem(getSettingsStorageKey(userId));
    const base = raw ? mergeUserSettings(JSON.parse(raw)) : mergeUserSettings(undefined);
    if (!raw) {
      // Preserve T13 standalone localStorage toggle if user hasn't saved v1 settings yet
      base.editor.liveHighlights = loadHighlightsEnabled();
    }
    return base;
  } catch {
    return mergeUserSettings(undefined);
  }
}

export function saveLocalUserSettings(
  settings: UserSettings,
  userId?: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getSettingsStorageKey(userId), JSON.stringify(settings));
    saveHighlightsEnabled(settings.editor.liveHighlights);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export const settingsApi = {
  getSettings: (): Promise<UserSettings> => apiRequest<UserSettings>("/me/settings"),
  putSettings: (settings: UserSettings): Promise<UserSettings> =>
    apiRequest<UserSettings>("/me/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
};

export function flushSettingsKeepalive(settings: UserSettings): void {
  if (typeof fetch === "undefined") return;
  try {
    void fetch(resolveApiUrl("/me/settings"), {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "pairprep",
      },
      body: JSON.stringify(settings),
      credentials: "include",
      keepalive: true,
    }).catch(() => {
      // Best-effort unload flush
    });
  } catch {
    // Ignore
  }
}

export type SettingsUpdater = UserSettings | ((prev: UserSettings) => UserSettings);

export function applyLayoutPatch(
  prev: UserSettings,
  patch: Partial<UserLayoutSettings>
): UserSettings {
  return {
    ...prev,
    version: USER_SETTINGS_VERSION,
    layout: {
      ...prev.layout,
      ...patch,
    },
  };
}

export function applyEditorPatch(
  prev: UserSettings,
  patch: Partial<UserEditorSettings>
): UserSettings {
  return {
    ...prev,
    version: USER_SETTINGS_VERSION,
    editor: {
      ...prev.editor,
      ...patch,
    },
  };
}

export function createResetLayoutSettings(prev: UserSettings): UserSettings {
  return {
    ...prev,
    version: USER_SETTINGS_VERSION,
    layout: { ...DEFAULT_USER_SETTINGS.layout },
  };
}

export { ApiClientError };
