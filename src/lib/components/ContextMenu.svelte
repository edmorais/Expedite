<script lang="ts">
  // The right-click menu (see contextmenu.svelte.ts). It opens where the pointer is, kept inside
  // the window. Arrow keys move through it, Right and Left open and close a submenu, Enter
  // chooses, Escape closes.
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { closeContextMenu, contextMenu } from "#lib/contextmenu.svelte.ts";
  import type { MenuItem } from "./AppMenu.svelte";

  let menu: HTMLDivElement | undefined = $state();
  let sub: number | null = $state(null);
  let left = $state(0);
  let top = $state(0);
  let flipSub = $state(false);
  // Moving the pointer to a submenu often crosses the items below its parent; the submenu stays
  // open a moment so it can be reached.
  let closing: ReturnType<typeof setTimeout> | undefined;
  function hover(i: number, hasSub: boolean) {
    clearTimeout(closing);
    if (hasSub) sub = i;
    else if (sub !== null) closing = setTimeout(() => (sub = null), 300);
  }

  // Place the menu where it was asked for, moved in from the edges if it would not fit.
  $effect(() => {
    if (!contextMenu.open) return;
    void contextMenu.items;
    sub = null;
    left = contextMenu.x;
    top = contextMenu.y;
    tick().then(() => {
      if (!menu) return;
      const r = menu.getBoundingClientRect();
      left = Math.max(4, Math.min(contextMenu.x, window.innerWidth - r.width - 4));
      top = Math.max(4, Math.min(contextMenu.y, window.innerHeight - r.height - 4));
      flipSub = left + r.width * 2 > window.innerWidth;
      menu.focus();
    });
  });

  $effect(() => {
    if (!contextMenu.open) clearTimeout(closing);
  });

  function choose(item: Exclude<MenuItem, "separator">) {
    if (item.disabled || item.submenu) return;
    closeContextMenu();
    item.onSelect?.();
  }

  function enabledItems(container: Element | null | undefined): HTMLButtonElement[] {
    return [
      ...(container?.querySelectorAll<HTMLButtonElement>(
        ":scope > [role=menuitem]:not([aria-disabled=true]), :scope > .sub-wrap > [role=menuitem]:not([aria-disabled=true])",
      ) ?? []),
    ];
  }

  function focusItem(container: Element | null | undefined, index: number) {
    const list = enabledItems(container);
    list[(index + list.length) % list.length]?.focus();
  }

  async function onkeydown(event: KeyboardEvent) {
    const list = (event.target as HTMLElement).closest("[role=menu]");
    const i = enabledItems(list).indexOf(event.target as HTMLButtonElement);
    if (event.key === "ArrowDown") focusItem(list, i + 1);
    else if (event.key === "ArrowUp") focusItem(list, i - 1);
    else if (event.key === "Home") focusItem(list, 0);
    else if (event.key === "End") focusItem(list, -1);
    else if (event.key === "ArrowRight") {
      const el = event.target as HTMLElement;
      if (!el.dataset.submenu) return;
      sub = Number(el.dataset.index);
      await tick();
      focusItem(menu?.querySelector(".submenu"), 0);
    } else if (event.key === "ArrowLeft" && list?.classList.contains("submenu")) {
      const parent = menu?.querySelector<HTMLButtonElement>(`[data-index="${sub}"]`);
      sub = null;
      parent?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      closeContextMenu();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (contextMenu.open && !(e.target as HTMLElement).closest(".context-menu")) closeContextMenu();
  }}
  onblur={closeContextMenu}
  onresize={closeContextMenu}
/>

{#snippet list(items: MenuItem[], isSub: boolean)}
  {#each items as item, i (i)}
    {#if item === "separator"}
      <div class="sep" role="separator"></div>
    {:else}
      <div class="sub-wrap">
        <button
          role="menuitem"
          class:open={!isSub && sub === i}
          aria-disabled={item.disabled ? "true" : undefined}
          aria-haspopup={item.submenu ? "menu" : undefined}
          aria-expanded={item.submenu ? sub === i : undefined}
          data-index={i}
          data-submenu={item.submenu ? "1" : undefined}
          tabindex="-1"
          onclick={() => (item.submenu ? (sub = sub === i ? null : i) : choose(item))}
          onpointerenter={() => {
            if (!isSub) hover(i, !!item.submenu);
          }}
        >
          <span class="label">{item.label}</span>
          {#if item.shortcut}<span class="shortcut">{item.shortcut}</span>{/if}
          {#if item.submenu}<Icon name="chevron-right" size={12} />{/if}
        </button>
        {#if !isSub && item.submenu && sub === i}
          <div
            class="menu submenu"
            class:flip={flipSub}
            role="menu"
            aria-label={item.label}
            tabindex="-1"
            {onkeydown}
            onpointerenter={() => clearTimeout(closing)}
          >
            {#if item.submenu.length}
              {@render list(item.submenu, true)}
            {:else}
              <div class="empty">{item.empty ?? "Nothing here"}</div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  {/each}
{/snippet}

{#if contextMenu.open}
  <div
    class="menu context-menu"
    role="menu"
    aria-label="Context menu"
    tabindex="-1"
    bind:this={menu}
    style:left="{left}px"
    style:top="{top}px"
    {onkeydown}
    oncontextmenu={(e) => e.preventDefault()}
  >
    {@render list(contextMenu.items, false)}
  </div>
{/if}

<style>
  .menu {
    position: fixed;
    z-index: 300;
    display: flex;
    flex-direction: column;
    min-width: 210px;
    max-width: 340px;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.25);
    outline: none;
    user-select: none;
  }

  .sub-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .submenu {
    position: absolute;
    top: -5px;
    left: calc(100% + 2px);
  }

  .submenu.flip {
    left: auto;
    right: calc(100% + 2px);
  }

  [role="menuitem"] {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--fg);
    text-align: left;
    white-space: nowrap;
  }

  [role="menuitem"]:hover,
  [role="menuitem"]:focus-visible,
  [role="menuitem"].open {
    background: var(--hover);
    outline: none;
  }

  [role="menuitem"][aria-disabled="true"] {
    color: var(--muted);
    opacity: 0.6;
    cursor: default;
  }

  [role="menuitem"][aria-disabled="true"]:hover {
    background: none;
  }

  .label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .shortcut {
    color: var(--muted);
    font-size: 12px;
  }

  .sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--line);
  }

  .empty {
    padding: 6px 10px;
    color: var(--muted);
  }
</style>
