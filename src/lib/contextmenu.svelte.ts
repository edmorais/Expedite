// Right-click menus. Expedite replaces the browser's own menu (Back, Reload, Save as, Inspect…)
// with menus that fit what was clicked. A part of the app opens one with `openContextMenu`;
// the page (+page.svelte) shows it. Text fields keep their own Cut, Copy and Paste menu.

import type { MenuItem } from "./components/AppMenu.svelte";

export const contextMenu = $state({
  items: [] as MenuItem[],
  x: 0,
  y: 0,
  open: false,
});

/** Opens a menu at a point in the window. */
export function openContextMenu(x: number, y: number, items: MenuItem[]) {
  // No separator at either end, and never two together, when items are left out.
  const clean: MenuItem[] = [];
  for (const item of items) {
    if (item === "separator" && (clean.length === 0 || clean.at(-1) === "separator")) continue;
    clean.push(item);
  }
  while (clean.at(-1) === "separator") clean.pop();
  if (!clean.length) return;
  Object.assign(contextMenu, { items: clean, x, y, open: true });
}

export function closeContextMenu() {
  contextMenu.open = false;
}

/** Whether right-clicking here should keep the browser's menu: text fields, for Cut and Paste. */
export function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  const field = el.closest("input, textarea, [contenteditable=''], [contenteditable='true']") as HTMLInputElement | null;
  if (!field) return false;
  return !(field instanceof HTMLInputElement) || !["checkbox", "radio", "range", "button", "submit"].includes(field.type);
}

/** Copies text to the clipboard. */
export async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}
