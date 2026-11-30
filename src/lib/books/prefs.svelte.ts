// How books look: layout and typography. One set for all books, kept in the settings.
//
// Books render inside iframes, so the theme's colors and the bundled fonts are passed in as a
// style sheet (`bookCSS`), with the fonts' files linked by absolute URL.

import { api } from "#lib/api.ts";
import { currentPalette, theme } from "#lib/theme.svelte.ts";
import { bookPageColors } from "#lib/pages.svelte.ts";
import literataNormal from "@fontsource-variable/literata/files/literata-latin-standard-normal.woff2?url";
import literataItalic from "@fontsource-variable/literata/files/literata-latin-standard-italic.woff2?url";
import sourceSansNormal from "@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2?url";
import sourceSansItalic from "@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-italic.woff2?url";
import interNormal from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import interItalic from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?url";
import frauncesNormal from "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url";
import frauncesItalic from "@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2?url";
import plexNormal from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2?url";
import plexItalic from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-italic.woff2?url";

export type Flow = "paginated" | "scrolled";

export interface BookPrefs {
  flow: Flow;
  /** Most columns side by side in paginated mode (fewer when the pane is narrow). */
  columns: 1 | 2;
  /** "book" keeps the book's own fonts; otherwise a font family name. */
  font: string;
  /** Percent of the book's own size. */
  size: number;
  lineHeight: number;
  /** Most width of a column of text, in px. */
  width: number;
  justify: boolean;
  hyphenate: boolean;
}

export const defaultBookPrefs: BookPrefs = {
  flow: "paginated",
  columns: 2,
  font: "book",
  size: 100,
  lineHeight: 1.5,
  width: 720,
  justify: true,
  hyphenate: true,
};

export const bookPrefs = $state<BookPrefs>({ ...defaultBookPrefs });

/** Fonts offered for books: the bundled ones, Windows' own, and any font typed in. */
export const bookFonts = [
  { value: "book", label: "The book's own" },
  { value: "Literata Variable", label: "Literata" },
  { value: "Source Sans 3 Variable", label: "Source Sans 3" },
  { value: "Fraunces Variable", label: "Fraunces" },
  { value: "Inter Variable", label: "Inter" },
  { value: "IBM Plex Sans Variable", label: "IBM Plex Sans" },
  { value: "Georgia", label: "Georgia" },
  { value: "Segoe UI", label: "Segoe UI" },
];

let saving: Promise<unknown> = Promise.resolve();

export function setBookPrefs(change: Partial<BookPrefs>) {
  Object.assign(bookPrefs, change);
  const value = { ...bookPrefs };
  saving = saving.then(() => api.setSetting("books", value)).catch(() => {});
}

export function initBookPrefs(saved: unknown) {
  Object.assign(bookPrefs, defaultBookPrefs, (saved ?? {}) as Partial<BookPrefs>);
}

const abs = (url: string) => new URL(url, location.href).href;

function face(family: string, normal: string, italic: string, weights = "100 900") {
  return `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weights}; font-display: block; src: url("${abs(normal)}") format("woff2"); }
@font-face { font-family: "${family}"; font-style: italic; font-weight: ${weights}; font-display: block; src: url("${abs(italic)}") format("woff2"); }`;
}

function fontFaces(): string {
  return [
    face("Literata Variable", literataNormal, literataItalic, "200 900"),
    face("Source Sans 3 Variable", sourceSansNormal, sourceSansItalic, "200 900"),
    face("Inter Variable", interNormal, interItalic),
    face("Fraunces Variable", frauncesNormal, frauncesItalic),
    face("IBM Plex Sans Variable", plexNormal, plexItalic),
  ].join("\n");
}

/** The style sheet for reflowable books: the theme's page colors and the reader's typography. */
export function bookCSS(prefs: BookPrefs = bookPrefs): string {
  void theme.mode; // Recompute when the theme changes.
  const palette = currentPalette();
  // White or sepia pages stay light in dark mode too.
  const own = bookPageColors();
  const p = own ? { ...palette, fg: own.text, bg: own.page, accent: own.link } : palette;
  const scheme = own ? "light" : theme.mode;
  const font =
    prefs.font === "book"
      ? ""
      : `body, p, li, blockquote, dd, div, span, td, th { font-family: "${prefs.font.replace(/["\\]/g, "")}", Georgia, serif !important; }`;
  return `
${fontFaces()}
@namespace epub "http://www.idpf.org/2007/ops";
html {
  color-scheme: ${scheme};
  color: ${p.fg};
  background: ${p.bg};
  font-size: ${prefs.size}% !important;
}
body { color: ${p.fg}; background: transparent !important; }
a:link, a:visited { color: ${p.accent}; }
p, li, blockquote, dd {
  line-height: ${prefs.lineHeight} !important;
  text-align: ${prefs.justify ? "justify" : "start"};
  hyphens: ${prefs.hyphenate ? "auto" : "manual"};
  -webkit-hyphens: ${prefs.hyphenate ? "auto" : "manual"};
  widows: 2;
  orphans: 2;
}
[align="left"] { text-align: left; }
[align="right"] { text-align: right; }
[align="center"] { text-align: center; }
[align="justify"] { text-align: justify; }
${font}
pre { white-space: pre-wrap !important; }
img, svg { max-width: 100%; }
::selection { background: color-mix(in srgb, ${p.accent} 35%, transparent); }
aside[epub|type~="endnote"],
aside[epub|type~="footnote"],
aside[epub|type~="note"],
aside[epub|type~="rearnote"] { display: none; }
`;
}

/** Footnote pop-ups show the note's text only, in the theme's colors. */
export function footnoteCSS(): string {
  const p = currentPalette();
  const own = bookPageColors();
  return `${bookCSS({ ...bookPrefs })}
html { background: ${own ? own.page : p.raised}; }
aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: block; }
body { margin: 0 !important; }`;
}
