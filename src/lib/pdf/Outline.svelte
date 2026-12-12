<script lang="ts" module>
  export interface OutlineNode {
    title: string;
    dest: string | unknown[] | null;
    url: string | null;
    items: OutlineNode[];
  }
</script>

<script lang="ts">
  // The document's outline (its bookmarks), as a tree. Click an entry to go there. It follows
  // the reading: the entry for where the reader is now is marked, and the sections holding it
  // open by themselves (and close again when the reading moves on, unless opened by hand).
  import { tick, untrack } from "svelte";
  import Icon from "#lib/components/Icon.svelte";
  import Self from "./Outline.svelte";

  let {
    items,
    onGo,
    current,
    depth = 0,
  }: {
    items: OutlineNode[];
    onGo: (item: OutlineNode) => void;
    /** The entry for where the reader is now, as its index at each level of the tree. */
    current?: number[];
    depth?: number;
  } = $props();

  // Top-level entries start expanded when there are only a few of them.
  let open: Record<number, boolean> = $state({});
  const isOpen = (i: number) => open[i] ?? (depth === 0 && items.length <= 12);

  // At this level: the entry on the way to the current one, and whether it is the current one.
  const here = $derived(current?.[0]);
  const isCurrent = $derived(current?.length === 1);
  const rest = $derived(current && current.length > 1 ? current.slice(1) : undefined);

  /** The section opened here to follow the reading, to close again when it moves on. */
  let followed: number | null = null;
  // Only when the reading moves: a section closed by hand stays closed until then.
  $effect(() => {
    const i = here;
    untrack(() => {
      if (followed !== null && followed !== i) {
        delete open[followed];
        followed = null;
      }
      if (i !== undefined && items[i]?.items.length && !isOpen(i)) {
        open[i] = true;
        followed = i;
      }
    });
  });

  function toggle(i: number) {
    open[i] = !isOpen(i);
    // Opened or closed by hand: the reading leaves it as it is.
    if (followed === i) followed = null;
  }

  // Keep the current entry in sight, on the whole tree's list.
  let list: HTMLUListElement | undefined = $state();
  const currentKey = $derived(current?.join("."));
  $effect(() => {
    if (depth !== 0 || currentKey === undefined) return;
    tick().then(() => list?.querySelector(".row.current")?.scrollIntoView({ block: "nearest" }));
  });
</script>

<ul role={depth === 0 ? "tree" : "group"} bind:this={list}>
  {#each items as item, i (i)}
    <li role="treeitem" aria-selected={here === i && isCurrent} aria-expanded={item.items.length ? isOpen(i) : undefined}>
      <div class="row" class:current={here === i && isCurrent} style:padding-left="{depth * 14 + 4}px">
        {#if item.items.length}
          <button class="twisty" aria-label={isOpen(i) ? "Collapse" : "Expand"} onclick={() => toggle(i)}>
            <Icon name={isOpen(i) ? "chevron-down" : "chevron-right"} size={12} />
          </button>
        {:else}
          <span class="twisty"></span>
        {/if}
        <button class="title" title={item.title} onclick={() => onGo(item)}>{item.title}</button>
      </div>
      {#if item.items.length && isOpen(i)}
        <Self items={item.items} {onGo} current={here === i ? rest : undefined} depth={depth + 1} />
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .row:hover {
    background: var(--hover);
  }

  .row.current {
    background: var(--hover);
    box-shadow: inset 2px 0 var(--accent);
  }

  .row.current .title {
    color: var(--fg);
    font-weight: 600;
  }

  .twisty {
    display: grid;
    place-items: center;
    flex: none;
    width: 18px;
    height: 24px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted);
  }

  .title {
    flex: 1;
    min-width: 0;
    padding: 4px 6px 4px 0;
    border: 0;
    background: none;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
