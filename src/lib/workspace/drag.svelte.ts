// Dragging tabs, with pointer events. (On Windows, Tauri's own handling of dropped files turns
// off HTML drag and drop inside the window, so tabs cannot use it.)
//
// Drop a tab on a tab strip to move it there, on the middle of a pane to move it into that pane,
// or near a pane's left or right edge to open a new pane there. Hold Ctrl to copy instead.

import { MAX_PANES, layout, moveTab } from "#lib/layout.svelte.ts";

export type DropTarget =
  | { pane: string; index: number }
  | { pane: string; side: 0 | 1 }
  | { pane: string; into: true };

export const drag = $state({
  tabId: null as string | null,
  name: "",
  x: 0,
  y: 0,
  copy: false,
  target: null as DropTarget | null,
});

const THRESHOLD = 6;
/** Share of a pane's width, at each edge, that splits instead of moving into it. */
const EDGE = 0.22;

function findTarget(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const strip = el?.closest<HTMLElement>("[data-strip]");
  if (strip) {
    const tabs = [...strip.querySelectorAll<HTMLElement>("[data-tab]")];
    let index = tabs.length;
    for (let i = 0; i < tabs.length; i++) {
      const r = tabs[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) {
        index = i;
        break;
      }
    }
    return { pane: strip.dataset.strip!, index };
  }
  const body = el?.closest<HTMLElement>("[data-pane-body]");
  if (body) {
    const r = body.getBoundingClientRect();
    const f = (x - r.left) / r.width;
    const pane = body.dataset.paneBody!;
    if (layout.panes.length < MAX_PANES && (f < EDGE || f > 1 - EDGE)) return { pane, side: f < EDGE ? 0 : 1 };
    return { pane, into: true };
  }
  return null;
}

/** Starts watching a press on a tab; it becomes a drag once the pointer moves a little. */
export function pressTab(event: PointerEvent, tabId: string, name: string) {
  if (event.button !== 0) return;
  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < THRESHOLD) return;
      dragging = true;
      drag.tabId = tabId;
      drag.name = name;
      document.body.classList.add("dragging-tab");
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.copy = e.ctrlKey;
    drag.target = findTarget(e.clientX, e.clientY);
  };

  const end = (e: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    if (!dragging) return;
    const target = findTarget(e.clientX, e.clientY);
    finish();
    if (!target) return;
    if ("side" in target) moveTab(tabId, { pane: target.pane, side: target.side }, e.ctrlKey);
    else if ("into" in target) moveTab(tabId, { pane: target.pane }, e.ctrlKey);
    else moveTab(tabId, { pane: target.pane, index: target.index }, e.ctrlKey);
  };

  const cancel = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    finish();
  };

  const escape = (e: KeyboardEvent) => {
    if (e.key === "Escape" && dragging) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", escape, true);
}

function finish() {
  drag.tabId = null;
  drag.target = null;
  document.body.classList.remove("dragging-tab");
}
