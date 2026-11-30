<script lang="ts">
  // The panes, side by side, with draggable dividers between them. Double-click a divider to make
  // the panes equal.
  import type { DocFile } from "#lib/documents.ts";
  import { equalize, layout, presentation, resizeAt } from "#lib/layout.svelte.ts";
  import PaneView from "./PaneView.svelte";
  import { drag } from "./drag.svelte";

  let {
    onOpen,
    onOpenPath,
    onError,
    onFirstPage,
  }: {
    onOpen: (paneId: string) => void;
    onOpenPath: (path: string, paneId: string) => void;
    onError: (message: string) => void;
    onFirstPage: (file: DocFile, ms: number) => void;
  } = $props();

  let el: HTMLElement;
  let resizing = $state(false);
  // While presenting, only the pane with the presented tab shows.
  let presentingPane = $derived(presentation.tabId ? layout.panes.find((p) => p.tabs.some((t) => t.id === presentation.tabId))?.id : undefined);

  function startResize(event: PointerEvent, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    resizing = true;
    const slots = [...el.querySelectorAll<HTMLElement>(":scope > .slot")];
    const left = slots[index].getBoundingClientRect().left;
    const pair = slots[index].offsetWidth + slots[index + 1].offsetWidth;
    const share = layout.panes[index].size + layout.panes[index + 1].size;
    const move = (e: PointerEvent) => resizeAt(index, ((e.clientX - left) / pair) * share);
    const up = () => {
      resizing = false;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
</script>

<div class="workspace" class:resizing bind:this={el}>
  {#each layout.panes as pane, i (pane.id)}
    {#if i > 0 && !presentingPane}
      <div
        class="divider"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panes"
        tabindex="-1"
        onpointerdown={(e) => startResize(e, i - 1)}
        ondblclick={equalize}
      ></div>
    {/if}
    <div class="slot" style:flex-grow={pane.size} class:hidden={presentingPane && presentingPane !== pane.id}>
      <PaneView {pane} {onOpen} {onOpenPath} {onError} {onFirstPage} />
    </div>
  {/each}
</div>

{#if drag.tabId}
  <div class="ghost" style:left="{drag.x + 12}px" style:top="{drag.y + 10}px" aria-hidden="true">
    {drag.copy ? "Copy: " : ""}{drag.name}
  </div>
{/if}

<style>
  .workspace {
    display: flex;
    height: 100%;
  }

  .slot {
    flex-basis: 0;
    min-width: 0;
  }

  .slot.hidden {
    display: none;
  }

  .divider {
    flex: none;
    width: 5px;
    margin: 0 -2px;
    z-index: 5;
    cursor: col-resize;
    background: linear-gradient(to right, transparent 2px, var(--line) 2px, var(--line) 3px, transparent 3px);
  }

  .divider:hover,
  .resizing .divider {
    background: linear-gradient(to right, transparent 1px, var(--accent) 1px, var(--accent) 4px, transparent 4px);
  }

  /* While resizing, pages underneath must not catch the pointer. */
  .resizing :global(.slot) {
    pointer-events: none;
  }

  .ghost {
    position: fixed;
    z-index: 200;
    max-width: 240px;
    padding: 4px 10px;
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
  }

  :global(body.dragging-tab) {
    cursor: grabbing;
  }
</style>
