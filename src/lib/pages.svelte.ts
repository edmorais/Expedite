// How pages look: PDF pages in dark mode, and book pages in light mode. Kept in the settings.

import { api } from "./api.ts";
import { currentPalette, theme } from "./theme.svelte.ts";

/** PDF pages in dark mode: as they are, inverted, or drawn in the theme's colors. */
export type DarkPdf = "original" | "invert" | "theme";

export interface PagePrefs {
  darkPdf: DarkPdf;
  /** Books in light mode get a sepia page instead of the theme's. */
  sepia: boolean;
}

export const defaultPagePrefs: PagePrefs = { darkPdf: "theme", sepia: false };

export const pagePrefs = $state<PagePrefs>({ ...defaultPagePrefs });

let saving: Promise<unknown> = Promise.resolve();

export function setPagePrefs(change: Partial<PagePrefs>) {
  Object.assign(pagePrefs, change);
  const value = { ...pagePrefs };
  saving = saving.then(() => api.setSetting("pages", value)).catch(() => {});
}

export function initPagePrefs(saved: unknown) {
  Object.assign(pagePrefs, defaultPagePrefs, (saved ?? {}) as Partial<PagePrefs>);
}

/** The PDF page mode in effect now: in light mode, pages always keep their own colors. */
export function pdfPageMode(): DarkPdf {
  return theme.mode === "dark" ? pagePrefs.darkPdf : "original";
}

/** Colors for PDF.js to draw pages in, for the theme mode; null keeps the page's own. */
export function pdfPageColors(): { background: string; foreground: string } | null {
  if (pdfPageMode() !== "theme") return null;
  const p = currentPalette();
  return { background: p.raised, foreground: p.fg };
}

export const SEPIA = { page: "#f4ecd8", text: "#4b3a28", link: "#8a5a2b" };
