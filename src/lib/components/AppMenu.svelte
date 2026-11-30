<script lang="ts" module>
  export type MenuItem =
    | "separator"
    | {
        label: string;
        shortcut?: string;
        disabled?: boolean;
        onSelect?: () => void;
        /** Items shown to the side. */
        submenu?: MenuItem[];
        /** Shown, greyed out, when the submenu is empty. */
        empty?: string;
      };
</script>

<script lang="ts">
  // The app's menu, opened from the title bar's mark and name. Arrow keys move through it,
  // Right and Left open and close a submenu, Enter chooses, Escape closes.
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import Mark from "./Mark.svelte";

  let {
    items,
    open = $bindable(false),
    onOpening,
  }: { items: MenuItem[]; open?: boolean; onOpening?: () => void } = $props();

  let button: HTMLButtonElement;
  let menu: HTMLDivElement | undefined = $state();
  let sub: number | null = $state(null);

  // When the menu opens (by click, Alt or F10), the keys go to it.
  $effect(() => {
    if (open) tick().then(() => menu?.focus());
  });

  async function toggle(focusFirst = false) {
    open = !open;
    sub = null;
    if (open) {
      onOpening?.();
      await tick();
      if (focusFirst) focusItem(menu, 0);
    }
  }

  function close(refocus = false) {
    open = false;
    sub = null;
    if (refocus) button?.focus();
  }

  function choose(item: Exclude<MenuItem, "separator">) {
    if (item.disabled || item.submenu) return;
    close();
    item.onSelect?.();
  }

  function enabledItems(container: Element | null | undefined): HTMLButtonElement[] {
    return [...(container?.querySelectorAll<HTMLButtonElement>(":scope > [role=menuitem]:not([aria-disabled=true]), :scope > .sub-wrap > [role=menuitem]:not([aria-disabled=true])") ?? [])];
  }

  function focusItem(container: Element | null | undefined, index: number) {
    const list = enabledItems(container);
    list[(index + list.length) % list.length]?.focus();
  }

  async function onkeydown(event: KeyboardEvent) {
    const list = (event.target as HTMLElement).closest("[role=menu]");
    const items = enabledItems(list);
    const i = items.indexOf(event.target as HTMLButtonElement);
    if (event.key === "ArrowDown") focusItem(list, i + 1);
    else if (event.key === "ArrowUp") focusItem(list, i - 1);
    else if (event.key === "Home") focusItem(list, 0);
    else if (event.key === "End") focusItem(list, -1);
    else if (event.key === "ArrowRight") {
      const index = Number((event.target as HTMLElement).dataset.index);
      const item = (event.target as HTMLElement).dataset.submenu ? index : null;
      if (item === null) return;
      sub = item;
      await tick();
      focusItem(menu?.querySelector(".submenu"), 0);
    } else if (event.key === "ArrowLeft" && list?.classList.contains("submenu")) {
      const parent = menu?.querySelector<HTMLButtonElement>(`[data-index="${sub}"]`);
      sub = null;
      parent?.focus();
    } else if (event.key === "Escape") {
      close(true);
    } else if (event.key === "Tab") {
      close();
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (open && !(e.target as HTMLElement).closest(".app-menu")) close();
  }}
  onblur={() => close()}
/>

<div class="app-menu">
  <button
    class="brand"
    bind:this={button}
    aria-haspopup="menu"
    aria-expanded={open}
    title="Menu (Alt)"
    onclick={() => toggle()}
    onkeydown={(e) => {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (!open) toggle(true);
        else focusItem(menu, 0);
      }
    }}
  >
    <Mark size={16} />
    <span class="name display">Expedite</span>
    <Icon name="chevron-down" size={12} />
  </button>

  {#if open}
    <div class="menu" role="menu" aria-label="Expedite" tabindex="-1" bind:this={menu} {onkeydown}>
      {#each items as item, i (i)}
        {#if item === "separator"}
          <div class="sep" role="separator"></div>
        {:else}
          <div class="sub-wrap">
          <button
            role="menuitem"
            class:has-sub={!!item.submenu}
            class:open={sub === i}
            aria-disabled={item.disabled ? "true" : undefined}
            aria-haspopup={item.submenu ? "menu" : undefined}
            aria-expanded={item.submenu ? sub === i : undefined}
            data-index={i}
            data-submenu={item.submenu ? "1" : undefined}
            tabindex="-1"
            onclick={() => (item.submenu ? (sub = sub === i ? null : i) : choose(item))}
            onpointerenter={() => (sub = item.submenu ? i : null)}
          >
            <span class="label">{item.label}</span>
            {#if item.shortcut}<span class="shortcut">{item.shortcut}</span>{/if}
            {#if item.submenu}<Icon name="chevron-right" size={12} />{/if}
          </button>
          {#if item.submenu && sub === i}
            <div class="menu submenu" role="menu" aria-label={item.label} tabindex="-1" {onkeydown}>
              {#each item.submenu as child, j (j)}
                {#if child === "separator"}
                  <div class="sep" role="separator"></div>
                {:else}
                  <button
                    role="menuitem"
                    aria-disabled={child.disabled ? "true" : undefined}
                    tabindex="-1"
                    title={child.shortcut}
                    onclick={() => choose(child)}
                  >
                    <span class="label">{child.label}</span>
                  </button>
                {/if}
              {:else}
                <div class="empty">{item.empty ?? "Nothing here"}</div>
              {/each}
            </div>
          {/if}
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .app-menu {
    position: relative;
    display: flex;
    align-items: center;
    padding-left: 6px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 28px;
    padding: 0 8px 0 6px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--fg);
  }

  .brand:hover,
  .brand[aria-expanded="true"] {
    background: var(--hover);
  }

  .brand :global(svg) {
    color: var(--muted);
  }

  .name {
    font-size: 14px;
    font-weight: 600;
  }

  .menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 6px;
    z-index: 150;
    display: flex;
    flex-direction: column;
    min-width: 250px;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.25);
    outline: none;
  }

  .sub-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .submenu {
    top: -5px;
    left: calc(100% + 2px);
    min-width: 240px;
    max-width: 360px;
  }

  [role="menuitem"] {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    height: 30px;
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
