<script lang="ts">
  // Expedite's own title bar, in place of the Windows one. Drag it to move the window;
  // double-click it to maximize.
  import { onDestroy, onMount } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { inTauri } from "#lib/api.ts";
  import Icon from "./Icon.svelte";
  import Mark from "./Mark.svelte";

  let { title = "", onOpen, onSettings }: { title?: string; onOpen: () => void; onSettings: () => void } = $props();

  let maximized = $state(false);
  let focused = $state(true);
  const unlisten: (() => void)[] = [];
  const win = inTauri ? getCurrentWindow() : null;

  async function refresh() {
    maximized = (await win?.isMaximized().catch(() => false)) ?? false;
  }

  onMount(async () => {
    if (!win) return;
    refresh();
    unlisten.push(await win.onResized(refresh));
    unlisten.push(await win.onFocusChanged(({ payload }) => (focused = payload)));
  });

  onDestroy(() => unlisten.forEach((fn) => fn()));
</script>

<header class="titlebar" class:blurred={!focused} data-tauri-drag-region>
  <div class="brand" data-tauri-drag-region>
    <Mark size={18} />
    <span class="name display">Expedite</span>
  </div>
  <button class="icon-btn" aria-label="Open file" title="Open file (Ctrl+O)" onclick={onOpen}>
    <Icon name="folder-open" size={15} />
  </button>
  <div class="rest" data-tauri-drag-region>
    {#if title}<span class="doc-title" data-tauri-drag-region>{title}</span>{/if}
  </div>
  <button class="icon-btn settings" aria-label="Settings" title="Settings (Ctrl+,)" onclick={onSettings}>
    <Icon name="settings" size={15} />
  </button>
  <div class="controls">
    <button class="control" aria-label="Minimize" title="Minimize" onclick={() => win?.minimize()}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" /></svg>
    </button>
    <button
      class="control"
      aria-label={maximized ? "Restore" : "Maximize"}
      title={maximized ? "Restore" : "Maximize"}
      onclick={async () => {
        await win?.toggleMaximize();
        refresh();
      }}
    >
      {#if maximized}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" fill="none" stroke="currentColor" />
        </svg>
      {:else}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" />
        </svg>
      {/if}
    </button>
    <button class="control close" aria-label="Close" title="Close" onclick={() => win?.close()}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
    </button>
  </div>
</header>

<style>
  .titlebar {
    display: flex;
    align-items: stretch;
    flex: none;
    height: var(--titlebar-h);
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    user-select: none;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
  }

  /* Clicks fall through to the drag region underneath. */
  .brand > :global(*) {
    pointer-events: none;
  }

  .name {
    font-size: 14px;
    font-weight: 600;
  }

  .icon-btn {
    align-self: center;
  }

  .rest {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    min-width: 24px;
    overflow: hidden;
  }

  .doc-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    pointer-events: none;
  }

  .settings {
    margin-right: 6px;
  }

  .blurred .name,
  .blurred .control {
    opacity: 0.55;
  }

  .controls {
    display: flex;
  }

  .control {
    display: grid;
    place-items: center;
    width: 46px;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--fg);
  }

  .control:hover {
    background: var(--hover);
  }

  .control.close:hover {
    background: #c42b1c;
    color: #ffffff;
  }

  .control svg {
    shape-rendering: crispEdges;
  }
</style>
