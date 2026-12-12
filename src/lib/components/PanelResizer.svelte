<script lang="ts">
  // The edge of a side panel, to drag it wider or narrower. Arrow keys move it too, and a
  // double click puts it back to its usual width. Placed inside the panel, which must be
  // positioned (`position: relative` or absolute). The width is the view's own (bound).
  import { clampPanelWidth, defaultPanelWidths, panelLimits, rememberPanelWidth, type Panel } from "#lib/panels.svelte.ts";

  let {
    panel,
    edge,
    width = $bindable(),
  }: { panel: Panel; /** The panel's edge the handle sits on. */ edge: "left" | "right"; width: number } = $props();

  function setWidth(value: number, remember = true) {
    width = clampPanelWidth(panel, value);
    if (remember) rememberPanelWidth(panel, width);
  }

  let drag: { x: number; width: number } | null = $state(null);

  function down(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { x: event.clientX, width };
    document.documentElement.classList.add("col-resizing");
  }

  function move(event: PointerEvent) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    setWidth(drag.width + (edge === "right" ? dx : -dx), false);
  }

  function up() {
    if (!drag) return;
    drag = null;
    document.documentElement.classList.remove("col-resizing");
    rememberPanelWidth(panel, width);
  }

  function keydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 10;
    const wider = edge === "right" ? "ArrowRight" : "ArrowLeft";
    const narrower = edge === "right" ? "ArrowLeft" : "ArrowRight";
    if (event.key === wider) setWidth(width + step);
    else if (event.key === narrower) setWidth(width - step);
    else if (event.key === "Home") setWidth(panelLimits[panel][0]);
    else if (event.key === "End") setWidth(panelLimits[panel][1]);
    else return;
    event.preventDefault();
  }
</script>

<!-- A focusable separator is a widget (ARIA), which Svelte does not know. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="resizer {edge}"
  class:dragging={drag}
  role="separator"
  aria-orientation="vertical"
  aria-label="Resize panel"
  aria-valuemin={panelLimits[panel][0]}
  aria-valuemax={panelLimits[panel][1]}
  aria-valuenow={width}
  tabindex="0"
  title="Drag to resize. Double-click for the usual width."
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onlostpointercapture={up}
  ondblclick={() => setWidth(defaultPanelWidths[panel])}
  onkeydown={keydown}
></div>

<style>
  .resizer {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 9;
    width: 7px;
    cursor: col-resize;
    touch-action: none;
  }

  .resizer.right {
    right: -4px;
  }

  .resizer.left {
    left: -4px;
  }

  /* A thin line in the accent color while hovered, dragged or focused. */
  .resizer::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 2px;
    width: 3px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.12s 0.15s;
  }

  .resizer:hover::after,
  .resizer.dragging::after,
  .resizer:focus-visible::after {
    opacity: 0.8;
    transition-delay: 0s;
  }

  .resizer:focus-visible {
    outline: none;
  }

  /* While dragging, the pointer stays a resize arrow everywhere, and book pages (in frames)
     do not take the pointer away. */
  :global(.col-resizing),
  :global(.col-resizing *) {
    cursor: col-resize !important;
    user-select: none;
  }

  :global(.col-resizing iframe) {
    pointer-events: none;
  }
</style>
