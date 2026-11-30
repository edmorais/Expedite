// How pages look: PDF pages in dark mode, and book pages in each mode. Kept in the settings.

import { api } from "./api.ts";
import { currentPalette, theme } from "./theme.svelte.ts";

/** PDF pages in dark mode: as they are, inverted, or drawn in the theme's colors. */
export type DarkPdf = "original" | "invert" | "theme";

/** Book pages: in the theme's colors, or always white or sepia. */
export type BookPage = "theme" | "white" | "sepia";

export interface PagePrefs {
  darkPdf: DarkPdf;
  lightBook: BookPage;
  darkBook: BookPage;
}

export const defaultPagePrefs: PagePrefs = { darkPdf: "theme", lightBook: "theme", darkBook: "theme" };

export const pagePrefs = $state<PagePrefs>({ ...defaultPagePrefs });

let saving: Promise<unknown> = Promise.resolve();

export function setPagePrefs(change: Partial<PagePrefs>) {
  Object.assign(pagePrefs, change);
  const value = { ...pagePrefs };
  saving = saving.then(() => api.setSetting("pages", value)).catch(() => {});
}

export function initPagePrefs(saved: unknown) {
  const s = (saved ?? {}) as Partial<PagePrefs> & { sepia?: boolean };
  // Before 0.9.1, there was one choice: sepia book pages in light mode.
  if (s.sepia && !s.lightBook) s.lightBook = "sepia";
  delete s.sepia;
  Object.assign(pagePrefs, defaultPagePrefs, s);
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
export const WHITE = { page: "#ffffff", text: "#1c1c1c", link: "#2f5fa8" };

/** The book page's own colors for the theme mode now, or null to use the theme's. */
export function bookPageColors(): { page: string; text: string; link: string } | null {
  const choice = theme.mode === "dark" ? pagePrefs.darkBook : pagePrefs.lightBook;
  return choice === "sepia" ? SEPIA : choice === "white" ? WHITE : null;
}
