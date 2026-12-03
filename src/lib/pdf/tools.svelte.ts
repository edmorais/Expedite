// The colors of the PDF annotation tools: what the next highlight and the next drawing are made
// with. Kept in the settings.

import { api } from "#lib/api.ts";

export interface ToolColor {
  label: string;
  value: string;
}

/** PDF.js's highlight colors (the same as `annotationEditorHighlightColors` in PdfView). */
export const HIGHLIGHT_COLORS: ToolColor[] = [
  { label: "Yellow", value: "#FFFF98" },
  { label: "Green", value: "#53FFBC" },
  { label: "Blue", value: "#80EBFF" },
  { label: "Pink", value: "#FFCBE6" },
  { label: "Red", value: "#FF4F5F" },
];

export const INK_COLORS: ToolColor[] = [
  { label: "Black", value: "#000000" },
  { label: "Red", value: "#E5383B" },
  { label: "Blue", value: "#1E6FD9" },
  { label: "Green", value: "#1E9E50" },
  { label: "Orange", value: "#F28C28" },
];

export interface ToolColors {
  highlight: string;
  ink: string;
}

const defaults: ToolColors = { highlight: HIGHLIGHT_COLORS[0].value, ink: INK_COLORS[0].value };

export const toolColors = $state<ToolColors>({ ...defaults });

let saving: Promise<unknown> = Promise.resolve();

export function setToolColor(tool: keyof ToolColors, color: string) {
  toolColors[tool] = color;
  const value = { ...toolColors };
  saving = saving.then(() => api.setSetting("pdfTools", value)).catch(() => {});
}

export function initToolColors(saved: unknown) {
  const s = (saved ?? {}) as Partial<ToolColors>;
  const known = (list: ToolColor[], c: unknown) => list.some((x) => x.value === c);
  toolColors.highlight = known(HIGHLIGHT_COLORS, s.highlight) ? s.highlight! : defaults.highlight;
  toolColors.ink = known(INK_COLORS, s.ink) ? s.ink! : defaults.ink;
}
