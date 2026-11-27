import Store from "electron-store";
import { configuredAppOrigin } from "./packagedConfig";
import type { DesktopConfig } from "../shared/types";

/**
 * Persistent settings, stored as JSON in the OS-appropriate userData folder
 * (managed by electron-store). The app origin is not a user preference: a
 * packaged client uses its build metadata, while development requires an
 * explicit TRIOZ_APP_URL. Old stored origins are never used.
 */
const defaults: DesktopConfig = {
  appUrl: "",
  autoLaunch: false,
  minimizeToTray: true,
  nativeNotifications: true,
  toggleMuteShortcut: "CommandOrControl+Shift+M",
  pushToTalkShortcut: "",
  replayShortcut: "", // FIX-REPLAY: глобальный бинд «сохранить повтор» (пусто = выключен)
  replayFolder: "", // FIX-REPLAY: пусто = «Видео/TrioZ Replays» по умолчанию
  overlayEnabled: false, // FIX-OVL
  overlaySide: "right",
  overlayShowScreen: true,
};

const store = new Store<DesktopConfig>({ name: "settings", defaults });

/** Read the whole config, applying environment overrides for `appUrl`. */
export function getConfig(): DesktopConfig {
  const stored = {
    appUrl: store.get("appUrl"),
    autoLaunch: store.get("autoLaunch"),
    minimizeToTray: store.get("minimizeToTray"),
    nativeNotifications: store.get("nativeNotifications"),
    toggleMuteShortcut: store.get("toggleMuteShortcut"),
    pushToTalkShortcut: store.get("pushToTalkShortcut"),
    replayShortcut: store.get("replayShortcut"), // FIX-REPLAY
    replayFolder: store.get("replayFolder"), // FIX-REPLAY
    overlayEnabled: store.get("overlayEnabled"), // FIX-OVL
    overlaySide: store.get("overlaySide"),
    overlayShowScreen: store.get("overlayShowScreen"),
  } satisfies DesktopConfig;

  // Ignore old saved origins; there is no migration from the old product.
  return { ...stored, appUrl: configuredAppOrigin() };
}

/** Merge a partial update into the stored config and return the new value. */
export function updateConfig(patch: Partial<DesktopConfig>): DesktopConfig {
  // The renderer cannot redirect the shell to a different server.
  for (const key of [
    "autoLaunch",
    "minimizeToTray",
    "nativeNotifications",
    "toggleMuteShortcut",
    "pushToTalkShortcut",
    "replayShortcut", // FIX-REPLAY
    "replayFolder", // FIX-REPLAY
    "overlayEnabled", // FIX-OVL
    "overlaySide",
    "overlayShowScreen",
  ] as const) {
    if (patch[key] !== undefined) {
      store.set(key, patch[key] as never);
    }
  }
  return getConfig();
}
