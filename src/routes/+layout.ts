// Tauri has no Node.js server for server-side rendering, so the app runs as a single-page app
// (adapter-static with an index.html fallback).
// See https://v2.tauri.app/start/frontend/sveltekit/
export const ssr = false;

import { applyCachedTheme } from "#lib/theme.svelte.ts";
import { applyCachedDisplay } from "#lib/display.svelte.ts";

export function load() {
  // The last used theme and text size, before anything is drawn.
  applyCachedTheme();
  applyCachedDisplay();
}
