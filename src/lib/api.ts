// Typed wrappers around the Rust backend's commands.
//
// Outside Tauri (the UI in a normal browser, during development) there is no backend, so the
// calls answer from localStorage instead. Release builds always run inside Tauri.

import { invoke } from "@tauri-apps/api/core";

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const DEV_SETTINGS = "expedite.dev.settings";

function devSettings(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(DEV_SETTINGS) ?? "{}");
  } catch {
    return {};
  }
}

export const api = {
  appVersion: (): Promise<string> => (inTauri ? invoke("app_version") : Promise.resolve("dev")),

  /** All app-wide settings, as one object keyed by setting name. */
  getSettings: (): Promise<Record<string, unknown>> =>
    inTauri ? invoke("get_settings") : Promise.resolve(devSettings()),

  setSetting: (key: string, value: unknown): Promise<void> => {
    if (inTauri) return invoke("set_setting", { key, value });
    localStorage.setItem(DEV_SETTINGS, JSON.stringify({ ...devSettings(), [key]: value }));
    return Promise.resolve();
  },
};
