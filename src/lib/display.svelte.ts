// Text size: the whole window's zoom. Kept in Expedite's database, and cached locally so the
// window opens at the right size.

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, inTauri } from "./api";

export const textSizes = [
  { value: 0.9, label: "Small" },
  { value: 1, label: "Normal" },
  { value: 1.1, label: "Large" },
  { value: 1.25, label: "Larger" },
  { value: 1.5, label: "Largest" },
];

export const display = $state({ textSize: 1 });

const CACHE_KEY = "expedite.display";
let saving: Promise<unknown> = Promise.resolve();

function cache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(display));
  } catch {
    // Storage may be unavailable; the database has the setting too.
  }
}

function cssZoom() {
  document.documentElement.style.setProperty("zoom", String(display.textSize));
}

function applyZoom() {
  if (inTauri) getCurrentWebview().setZoom(display.textSize).catch(cssZoom);
  else cssZoom();
}

export function setTextSize(scale: number) {
  display.textSize = scale;
  applyZoom();
  cache();
  const value = { textSize: scale };
  saving = saving.then(() => api.setSetting("display", value)).catch(() => {});
}

function apply(values: Partial<typeof display>) {
  if (typeof values.textSize === "number") display.textSize = values.textSize;
  applyZoom();
}

/** At startup, before the database answers. */
export function applyCachedDisplay() {
  try {
    apply(JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}"));
  } catch {
    apply({});
  }
}

/** With the settings from Expedite's database. */
export function initDisplay(saved: unknown) {
  apply((saved ?? {}) as Partial<typeof display>);
  cache();
}
