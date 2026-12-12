// How wide the side panels are: the left sidebar (a PDF's pages and outline, a book's contents)
// and Notes. Drag a panel's edge to change it. Each view has its own widths, kept with its tab,
// so views side by side are sized apart; a newly opened view starts at the width last chosen,
// which is kept in the settings.

import { api } from "./api.ts";

/** "sidebar" is a PDF's; "contents" is a book's, which starts wider for chapter titles. */
export type Panel = "sidebar" | "contents" | "notes";

export const defaultPanelWidths: Record<Panel, number> = { sidebar: 200, contents: 240, notes: 260 };
export const panelLimits: Record<Panel, [number, number]> = { sidebar: [160, 520], contents: [180, 560], notes: [220, 640] };

/** The widths a newly opened view starts with: the last ones chosen. */
export const panelWidths = $state<Record<Panel, number>>({ ...defaultPanelWidths });

export function clampPanelWidth(panel: Panel, width: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width)) return panelWidths[panel];
  const [min, max] = panelLimits[panel];
  return Math.round(Math.min(max, Math.max(min, width)));
}

let saving: Promise<unknown> = Promise.resolve();

/** A view's panel was resized: views opened from now on start at that width. */
export function rememberPanelWidth(panel: Panel, width: number) {
  panelWidths[panel] = clampPanelWidth(panel, width);
  const value = { ...panelWidths };
  saving = saving.then(() => api.setSetting("panels", value)).catch(() => {});
}

export function initPanelWidths(saved: unknown) {
  const s = (saved ?? {}) as Partial<Record<Panel, unknown>>;
  for (const panel of ["sidebar", "contents", "notes"] as const) {
    panelWidths[panel] = typeof s[panel] === "number" ? clampPanelWidth(panel, s[panel]) : defaultPanelWidths[panel];
  }
}
