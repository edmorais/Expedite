<script lang="ts">
  // What a new tab shows: recent files with their covers, pinned ones first, and Open file.
  // Search by name, title or author. Missing files can be found again (Locate…) or removed.
  import { ask } from "#lib/dialogs.ts";
  import Icon from "#lib/components/Icon.svelte";
  import Mark from "#lib/components/Mark.svelte";
  import { inTauri } from "#lib/api.ts";
  import { copyText, openContextMenu } from "#lib/contextmenu.svelte.ts";
  import { showInFolder } from "#lib/documents.ts";
  import { notify } from "#lib/notices.svelte.ts";
  import {
    clearHistory,
    coverUrl,
    forget,
    history,
    locate,
    refreshHistory,
    setPinned,
    whenOpened,
    type Recent,
  } from "#lib/history.svelte.ts";

  let {
    onOpen,
    onOpenPath,
    onOpenPathBeside,
    visible = true,
  }: {
    onOpen: () => void;
    onOpenPath: (path: string) => void;
    /** Opens a file in a new pane beside this one; missing when there is no room for one. */
    onOpenPathBeside?: (path: string) => void;
    visible?: boolean;
  } = $props();

  function cardMenu(event: MouseEvent, r: Recent) {
    event.preventDefault();
    if (!r.exists) {
      openContextMenu(event.clientX, event.clientY, [
        { label: "Locate…", onSelect: () => locate(r.id) },
        { label: "Remove from recent files", onSelect: () => forget(r.id) },
      ]);
      return;
    }
    openContextMenu(event.clientX, event.clientY, [
      { label: "Open", onSelect: () => onOpenPath(r.path) },
      ...(onOpenPathBeside ? [{ label: "Open in a new pane", onSelect: () => onOpenPathBeside!(r.path) }] : []),
      "separator",
      { label: r.pinned ? "Unpin" : "Pin to the top", onSelect: () => setPinned(r.id, !r.pinned) },
      "separator",
      { label: "Show in folder", onSelect: () => showInFolder(r.path).catch((err) => notify(String(err))) },
      { label: "Copy path", onSelect: () => copyText(r.path).then(() => notify("Copied the file's path")) },
      "separator",
      { label: "Remove from recent files", onSelect: () => forget(r.id) },
    ]);
  }

  let query = $state("");
  let now = $state(Date.now());

  // The history may have changed while this page was hidden; read it again when it shows.
  $effect(() => {
    if (!visible) return;
    now = Date.now();
    refreshHistory().catch(() => {});
  });

  const label = (r: Recent) => r.title?.trim() || r.name;
  const kindLabel = (k: string) => (k === "pdf" ? "PDF" : k.toUpperCase());

  let matching = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history.items;
    return history.items.filter((r) => [r.name, r.title, r.author].some((s) => s?.toLowerCase().includes(q)));
  });
  let pinned = $derived(matching.filter((r) => r.pinned));
  let recent = $derived(matching.filter((r) => !r.pinned));

  async function clearAll() {
    if (await ask("Clear the list of recent files?\n\nFiles you open again still open where you left them.", "Clear history")) {
      await clearHistory();
    }
  }
</script>

{#snippet card(r: Recent)}
  <div class="card" class:missing={!r.exists} title={r.path} role="listitem" oncontextmenu={(e) => cardMenu(e, r)}>
    <button class="open" onclick={() => r.exists && onOpenPath(r.path)} disabled={!r.exists} aria-label="Open {label(r)}">
      <span class="cover">
        {#if r.cover && r.exists}
          <img src={coverUrl(r.cover)} alt="" loading="lazy" draggable="false" />
        {:else}
          <span class="placeholder">
            <span class="ph-title">{label(r)}</span>
            <span class="ph-kind">{kindLabel(r.kind)}</span>
          </span>
        {/if}
        {#if r.progress != null && r.progress > 0.005 && r.exists}
          <span class="progress" style:width="{Math.round(Math.min(1, r.progress) * 100)}%"></span>
        {/if}
      </span>
      <span class="title">{label(r)}</span>
      <span class="meta muted">
        {#if !r.exists}
          Missing
        {:else}
          {r.author ? `${r.author} · ` : ""}{whenOpened(r.lastOpened, now)}
        {/if}
      </span>
    </button>
    <div class="actions">
      {#if r.exists}
        <button class="icon-btn" class:on={r.pinned} aria-label={r.pinned ? "Unpin" : "Pin"} title={r.pinned ? "Unpin" : "Pin to the top"} onclick={() => setPinned(r.id, !r.pinned)}>
          <Icon name="star" size={13} filled={r.pinned} />
        </button>
      {/if}
      <button class="icon-btn" aria-label="Remove from recent files" title="Remove from recent files" onclick={() => forget(r.id)}>
        <Icon name="x" size={13} />
      </button>
    </div>
    {#if !r.exists}
      <div class="missing-actions">
        <button class="btn" onclick={() => locate(r.id)}>Locate…</button>
      </div>
    {/if}
  </div>
{/snippet}

<div class="start">
  <header>
    <div class="brand">
      <Mark size={28} />
      <h1>Expedite</h1>
    </div>
    <div class="tools">
      {#if history.items.length}
        <label class="search">
          <Icon name="search" size={14} />
          <input
            bind:value={query}
            placeholder="Search recent files"
            aria-label="Search recent files"
            spellcheck="false"
            onkeydown={(e) => {
              if (e.key === "Escape") query = "";
            }}
          />
        </label>
      {/if}
      <button class="btn primary" onclick={onOpen}><Icon name="folder-open" size={14} /> Open file…</button>
    </div>
  </header>

  {#if !history.loaded}
    <div></div>
  {:else if !history.items.length}
    <div class="empty">
      <Mark size={64} />
      <p>Open a PDF or an e-book, or drop one here. The files you open show here next time.</p>
      <p class="muted keys">Ctrl+O to open · Ctrl+T for a new tab · Ctrl+\ to split</p>
    </div>
  {:else}
    <div class="lists">
      {#if pinned.length}
        <section>
          <h2>Pinned</h2>
          <div class="grid">
            {#each pinned as r (r.id)}{@render card(r)}{/each}
          </div>
        </section>
      {/if}
      {#if recent.length}
        <section>
          <h2>Recent</h2>
          <div class="grid">
            {#each recent as r (r.id)}{@render card(r)}{/each}
          </div>
        </section>
      {/if}
      {#if !matching.length}
        <p class="muted none">No recent file matches “{query}”.</p>
      {/if}
      {#if inTauri}
        <div class="foot">
          <button class="link" onclick={clearAll}>Clear history</button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .start {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow-y: auto;
    container-type: inline-size;
  }

  header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 18px 24px 14px;
    background: var(--bg);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  h1 {
    margin: 0;
    font-size: 20px;
  }

  .tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    width: min(260px, 60vw);
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--muted);
  }

  .search:focus-within {
    border-color: var(--accent);
  }

  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--fg);
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 24px;
    text-align: center;
  }

  .empty p {
    max-width: 380px;
    margin: 8px 0 0;
  }

  .keys {
    font-size: 12px;
  }

  .lists {
    padding: 0 24px 24px;
  }

  section + section {
    margin-top: 18px;
  }

  h2 {
    margin: 4px 0 10px;
    color: var(--muted);
    font-size: 13px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 18px 14px;
  }

  @container (max-width: 420px) {
    .grid {
      grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    }

    header,
    .lists {
      padding-left: 14px;
      padding-right: 14px;
    }
  }

  .card {
    position: relative;
    min-width: 0;
  }

  .open {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
  }

  .open:disabled {
    cursor: default;
  }

  .cover {
    position: relative;
    display: block;
    aspect-ratio: 2 / 3;
    margin-bottom: 5px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--panel);
    box-shadow: 0 0 0 1px var(--line), var(--shadow);
    transition: transform 0.12s ease;
  }

  .open:not(:disabled):hover .cover {
    transform: translateY(-2px);
  }

  .cover img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }

  .placeholder {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 100%;
    padding: 12px 10px;
    background: linear-gradient(160deg, color-mix(in srgb, var(--accent) 22%, var(--raised)), var(--panel));
  }

  .ph-title {
    display: -webkit-box;
    overflow: hidden;
    font-family: var(--font-cover);
    font-size: 15px;
    line-height: 1.2;
    word-break: break-word;
    line-clamp: 6;
    -webkit-line-clamp: 6;
    -webkit-box-orient: vertical;
  }

  .ph-kind {
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
  }

  .progress {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    background: var(--accent);
  }

  .title {
    display: -webkit-box;
    overflow: hidden;
    font-weight: 600;
    line-height: 1.25;
    word-break: break-word;
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .meta {
    overflow: hidden;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    position: absolute;
    top: 4px;
    right: 4px;
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.1s;
  }

  .card:hover .actions,
  .card:focus-within .actions,
  .actions:has(:global(.on)) {
    opacity: 1;
  }

  .actions .icon-btn {
    width: 24px;
    height: 24px;
    background: color-mix(in srgb, var(--raised) 90%, transparent);
    box-shadow: var(--shadow);
  }

  .actions .icon-btn.on {
    color: var(--accent);
  }

  .card.missing .cover {
    opacity: 0.45;
  }

  .card.missing .meta {
    color: var(--danger);
  }

  .missing-actions {
    position: absolute;
    top: 38%;
    left: 0;
    right: 0;
    display: flex;
    justify-content: center;
  }

  .none {
    margin: 12px 0;
  }

  .foot {
    margin-top: 24px;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: 12px;
    text-decoration: underline;
  }

  .link:hover {
    color: var(--fg);
  }
</style>
