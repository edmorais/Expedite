<script lang="ts">
  // A pane's tabs. Click to show a tab, middle-click or × to close it, drag to move it (within
  // the strip, to another pane, or to a pane's edge to split). Ctrl while dropping copies it.
  import Icon from "#lib/components/Icon.svelte";
  import {
    MAX_PANES,
    activate,
    canReopenClosed,
    closeOtherTabs,
    closeTabsToRight,
    layout,
    moveTab,
    newTab,
    reopenClosed,
    requestCloseTab,
    split,
    sync,
    toggleSync,
    type Pane,
    type Tab,
  } from "#lib/layout.svelte.ts";
  import { copyText, openContextMenu } from "#lib/contextmenu.svelte.ts";
  import { showInFolder } from "#lib/documents.ts";
  import { notify } from "#lib/notices.svelte.ts";
  import { drag, pressTab } from "./drag.svelte";

  let { pane, focused }: { pane: Pane; focused: boolean } = $props();

  // A middle-click closes a tab. The press is taken (so WebView2 does not start auto-scrolling)
  // and the tab closes when the button comes up over the same tab.
  let middlePressed: string | null = null;

  function tabMenu(event: MouseEvent, tab: Tab) {
    event.preventDefault();
    activate(pane.id, tab.id);
    const i = pane.tabs.indexOf(tab);
    const isFile = tab.kind !== "start" && !!tab.path;
    openContextMenu(event.clientX, event.clientY, [
      { label: "Close tab", shortcut: "Ctrl+W", onSelect: () => requestCloseTab(tab.id) },
      { label: "Close other tabs", disabled: pane.tabs.length < 2, onSelect: () => closeOtherTabs(tab.id) },
      { label: "Close tabs to the right", disabled: i === pane.tabs.length - 1, onSelect: () => closeTabsToRight(tab.id) },
      "separator",
      ...(layout.panes.length < MAX_PANES
        ? [
            { label: "Move to a new pane", disabled: pane.tabs.length < 2, onSelect: () => moveTab(tab.id, { pane: pane.id, side: 1 }) },
            { label: "Open in a new pane too", disabled: tab.kind === "start", onSelect: () => moveTab(tab.id, { pane: pane.id, side: 1 }, true) },
          ]
        : []),
      "separator",
      ...(isFile
        ? [
            { label: "Show in folder", onSelect: () => showInFolder(tab.path).catch((err) => notify(String(err))) },
            { label: "Copy path", onSelect: () => copyText(tab.path).then(() => notify("Copied the file's path")) },
          ]
        : []),
      "separator",
      { label: "Reopen closed tab", shortcut: "Ctrl+Shift+T", disabled: !canReopenClosed(), onSelect: reopenClosed },
    ]);
  }

  function stripMenu(event: MouseEvent) {
    if ((event.target as HTMLElement).closest("[data-tab]")) return;
    event.preventDefault();
    openContextMenu(event.clientX, event.clientY, [
      { label: "New tab", shortcut: "Ctrl+T", onSelect: () => newTab(pane.id) },
      { label: "Reopen closed tab", shortcut: "Ctrl+Shift+T", disabled: !canReopenClosed(), onSelect: reopenClosed },
    ]);
  }

  let dropIndex = $derived(drag.target && "index" in drag.target && drag.target.pane === pane.id ? drag.target.index : -1);
  let strip: HTMLElement;

  // Keep the shown tab in view when there are more tabs than fit.
  $effect(() => {
    const id = pane.active;
    strip?.querySelector<HTMLElement>(`[data-tab="${id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
</script>

<div class="strip" class:focused data-strip={pane.id} role="tablist" aria-label="Tabs" tabindex="-1" bind:this={strip} oncontextmenu={stripMenu}>
  <div class="tabs" onwheel={(e) => { if (e.deltaY) strip.querySelector(".tabs")!.scrollLeft += e.deltaY; }}>
    {#each pane.tabs as tab, i (tab.id)}
      {#if dropIndex === i}<span class="drop-mark" aria-hidden="true"></span>{/if}
      <div
        class="tab"
        class:on={tab.id === pane.active}
        class:dragged={drag.tabId === tab.id && !drag.copy}
        class:missing={tab.missing}
        data-tab={tab.id}
        role="tab"
        tabindex={tab.id === pane.active ? 0 : -1}
        aria-selected={tab.id === pane.active}
        title={tab.path || tab.name}
        onpointerdown={(e) => {
          if ((e.target as HTMLElement).closest(".close")) return;
          if (e.button === 0) activate(pane.id, tab.id);
          pressTab(e, tab.id, tab.name);
        }}
        onmousedown={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            middlePressed = tab.id;
          }
        }}
        onmouseup={(e) => {
          if (e.button === 1 && middlePressed === tab.id) {
            e.preventDefault();
            requestCloseTab(tab.id);
          }
          if (e.button === 1) middlePressed = null;
        }}
        onauxclick={(e) => e.button === 1 && e.preventDefault()}
        oncontextmenu={(e) => tabMenu(e, tab)}
        onkeydown={(e) => {
          if (e.key === "Enter" || e.key === " ") activate(pane.id, tab.id);
        }}
      >
        <span class="kind" aria-hidden="true">
          {#if tab.kind === "start"}<Icon name="plus" size={12} />{:else if tab.missing}<Icon name="alert" size={12} />{:else}<Icon name={tab.kind === "pdf" ? "file" : "book"} size={12} />{/if}
        </span>
        <span class="name">{tab.name}</span>
        {#if tab.modified}<span class="dot" title="Unsaved changes" aria-label="Unsaved changes"></span>{/if}
        <button class="close" aria-label="Close {tab.name}" title="Close (Ctrl+W)" onclick={() => requestCloseTab(tab.id)}>
          <Icon name="x" size={11} />
        </button>
      </div>
    {/each}
    {#if dropIndex === pane.tabs.length}<span class="drop-mark" aria-hidden="true"></span>{/if}
    <button class="icon-btn add" aria-label="New tab" title="New tab (Ctrl+T)" onclick={() => newTab(pane.id)}><Icon name="plus" size={14} /></button>
  </div>
  {#if layout.panes.length > 1 && layout.panes[0].id === pane.id}
    <div class="sync">
      <button
        class="icon-btn"
        class:on={sync.on}
        aria-pressed={sync.on}
        aria-label="Scroll panes together"
        title={sync.on ? "Panes scroll together. Click to stop." : "Scroll panes together"}
        onclick={toggleSync}
      >
        <Icon name="link" size={14} />
      </button>
      {#if sync.on}
        <button class="mode" title="Follow by page or by position in the document" onclick={() => (sync.mode = sync.mode === "page" ? "position" : "page")}>
          {sync.mode === "page" ? "By page" : "By position"}
        </button>
      {/if}
    </div>
  {/if}
  {#if layout.panes.length < MAX_PANES}
    <button class="icon-btn" aria-label="Split right" title="Split right (Ctrl+\)" onclick={() => split(pane.id, 1)}><Icon name="columns" size={14} /></button>
  {/if}
</div>

<style>
  .strip {
    display: flex;
    align-items: flex-end;
    flex: none;
    height: 34px;
    padding: 0 4px 0 0;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
  }

  .tabs {
    display: flex;
    align-items: flex-end;
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tab {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 1 200px;
    min-width: 90px;
    height: 30px;
    padding: 0 4px 0 10px;
    border-right: 1px solid var(--line);
    color: var(--muted);
    cursor: default;
    outline-offset: -2px;
  }

  .tab:hover {
    background: var(--hover);
    color: var(--fg);
  }

  .tab.on {
    height: 34px;
    margin-bottom: -1px;
    background: var(--bg);
    color: var(--fg);
  }

  /* The focused pane's shown tab carries the accent. */
  .focused .tab.on::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 2px;
    background: var(--accent);
  }

  .tab.dragged {
    opacity: 0.4;
  }

  .tab.missing .name {
    text-decoration: line-through;
  }

  .kind {
    display: grid;
    flex: none;
    color: var(--muted);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }

  .close {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    opacity: 0;
  }

  .tab:hover .close,
  .tab.on .close,
  .close:focus-visible {
    opacity: 1;
  }

  .close:hover {
    background: var(--hover);
    color: var(--fg);
  }

  .drop-mark {
    flex: none;
    width: 2px;
    height: 24px;
    margin: 0 -1px 4px;
    background: var(--accent);
    z-index: 1;
  }

  .add {
    align-self: center;
    flex: none;
    width: 26px;
    height: 26px;
    margin-left: 2px;
  }

  .sync {
    display: flex;
    align-items: center;
    align-self: center;
    gap: 2px;
    margin-right: 2px;
  }

  .sync .icon-btn {
    width: 26px;
    height: 26px;
  }

  .sync .icon-btn.on {
    color: var(--accent);
  }

  .mode {
    height: 22px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 11px;
    background: var(--raised);
    color: var(--muted);
    font-size: 11px;
    white-space: nowrap;
  }

  .mode:hover {
    color: var(--fg);
  }

  .strip > .icon-btn:last-child {
    align-self: center;
    width: 26px;
    height: 26px;
  }
</style>
