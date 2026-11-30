<script lang="ts">
  // One e-book (EPUB, MOBI, AZW3, FB2, FBZ, CBZ), read with foliate-js and Expedite's toolbar,
  // contents, search, typography and progress bar. Reflowable books follow the theme's colors.
  import { onDestroy, onMount, tick } from "svelte";
  import type { DocFile } from "#lib/documents.ts";
  import type { Position } from "#lib/layout.svelte.ts";
  import { inTauri } from "#lib/api.ts";
  import { currentPalette, theme } from "#lib/theme.svelte.ts";
  import Icon from "#lib/components/Icon.svelte";
  import Outline, { type OutlineNode } from "#lib/pdf/Outline.svelte";
  import { loadFoliate, makeBook, metaText, type FoliateView, type Relocation, type TocItem } from "./foliate";
  import { bookCSS, bookFonts, bookPrefs, footnoteCSS, setBookPrefs } from "./prefs.svelte";
  import { imageToCover } from "#lib/covers.ts";
  import type { LoadedInfo } from "#lib/workspace/loaded.ts";

  let {
    file,
    visible = true,
    active = true,
    initial,
    onPosition,
    onError,
    onFirstPage,
    onFocus,
    onLoaded,
  }: {
    file: DocFile;
    /** Called once the book is open, with its title and author and a way to make a cover. */
    onLoaded?: (info: LoadedInfo) => void;
    visible?: boolean;
    active?: boolean;
    initial?: Position;
    onPosition?: (position: Position) => void;
    onError: (message: string) => void;
    onFirstPage?: (ms: number) => void;
    /** Clicks inside the book (an iframe) do not reach the pane, so they are passed on. */
    onFocus?: () => void;
  } = $props();

  let host: HTMLDivElement;
  let view: FoliateView | null = $state.raw(null);
  let destroyed = false;

  let loading = $state(true);
  let failed = $state("");
  let title = $state("");
  let fixed = $state(false);
  let rtl = $state(false);
  let location: Relocation | null = $state.raw(null);
  let marks: number[] = $state([]);
  let zoom = $state("fit-page");

  let sidebarOpen = $state(false);
  let sidebarTab: "contents" | "results" = $state("contents");
  let toc: OutlineNode[] = $state([]);

  let findOpen = $state(false);
  let findInput: HTMLInputElement | undefined = $state();
  let query = $state("");
  let matchCase = $state(false);
  let wholeWords = $state(false);
  let searching = $state(false);
  let searchProgress = $state(0);
  let results: { label: string; items: { cfi: string; pre: string; match: string; post: string }[] }[] = $state([]);
  let searchRun = $state(0);

  let menu: "type" | null = $state(null);
  let footnote: { view: HTMLElement; href: string } | null = $state.raw(null);
  let footnoteBox: HTMLDivElement | undefined = $state();

  const toNodes = (items: TocItem[] | null | undefined): OutlineNode[] =>
    (items ?? []).map((i) => ({ title: i.label?.trim() || "Untitled", dest: i.href, url: null, items: toNodes(i.subitems) }));

  onMount(async () => {
    const started = performance.now();
    try {
      await loadFoliate();
      const book = await makeBook(file);
      if (destroyed) return book.destroy?.();
      const el = document.createElement("foliate-view") as FoliateView;
      el.style.cssText = "display:block;width:100%;height:100%";
      host.append(el);

      el.addEventListener("relocate", (e) => {
        const detail = (e as CustomEvent<Relocation>).detail;
        location = detail;
        if (!loading) onPosition?.({ cfi: detail.cfi, fraction: detail.fraction });
      });
      el.addEventListener("load", (e) => onSectionLoad((e as CustomEvent<{ doc: Document }>).detail.doc));
      el.addEventListener("external-link", (e) => {
        e.preventDefault();
        openExternal((e as CustomEvent<{ href_: string }>).detail.href_);
      });
      const { FootnoteHandler } = await import("#foliate/footnotes.js");
      // foliate-js is untyped JavaScript; its events carry what is noted on each listener.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const footnotes: any = new FootnoteHandler();
      // The note's view loads only once it is in the page, so it goes into the (still hidden)
      // pop-up before it renders, and the pop-up shows when it has.
      footnotes.addEventListener("before-render", (e: CustomEvent<{ view: FoliateView }>) => {
        const fv = e.detail.view;
        fv.renderer.setAttribute("flow", "scrolled");
        fv.renderer.setAttribute("margin", "0px");
        fv.renderer.setAttribute("gap", "5%");
        fv.renderer.setStyles?.(footnoteCSS());
        footnoteBox?.replaceChildren(fv);
      });
      footnotes.addEventListener("render", (e: CustomEvent<{ view: HTMLElement; href: string }>) => {
        footnote = { view: e.detail.view, href: e.detail.href };
      });
      el.addEventListener("link", (e) => footnotes.handle(el.book, e));

      await el.open(book);
      if (destroyed) return;
      view = el;
      fixed = el.isFixedLayout;
      rtl = book.dir === "rtl";
      title = metaText(book.metadata?.title) || file.name;
      toc = toNodes(book.toc);
      applyLayout();
      el.renderer.setStyles?.(bookCSS());
      await el.init({ lastLocation: initial?.cfi, showTextStart: !initial?.cfi });
      marks = el.getSectionFractions();
      loading = false;
      onFirstPage?.(performance.now() - started);
      onLoaded?.({
        title: metaText(book.metadata?.title) || undefined,
        author: metaText(book.metadata?.author) || undefined,
        cover: async () => {
          const image = await book.getCover?.().catch(() => null);
          return image ? imageToCover(image) : null;
        },
      });
    } catch (err) {
      if (destroyed) return;
      loading = false;
      failed = String((err as Error)?.message ?? err);
      onError(`${file.name}: ${failed}`);
    }
  });

  onDestroy(() => {
    destroyed = true;
    // foliate-js can throw while closing a book that is still loading; nothing is lost.
    try {
      view?.close();
      view?.book?.destroy?.();
    } catch {}
    host?.replaceChildren();
  });

  function onSectionLoad(doc: Document) {
    // Keys and clicks inside the book's iframe do not reach the window.
    doc.addEventListener("keydown", (e) => onkeydown(e, true));
    doc.addEventListener("pointerdown", () => {
      onFocus?.();
      menu = null;
    });
  }

  async function openExternal(href: string) {
    if (!/^(https?|mailto):/i.test(href)) return;
    if (inTauri) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      openUrl(href).catch((err) => onError(String(err)));
    } else window.open(href, "_blank", "noopener");
  }

  // Layout and styles

  function applyLayout() {
    const r = view?.renderer;
    if (!r) return;
    if (fixed) {
      r.setAttribute("zoom", zoom);
      return;
    }
    r.setAttribute("flow", bookPrefs.flow);
    r.setAttribute("max-column-count", String(bookPrefs.columns));
    r.setAttribute("max-inline-size", `${bookPrefs.width}px`);
    r.setAttribute("gap", "6%");
    r.setAttribute("margin", "40px");
  }

  // Follow the theme and the typography settings.
  $effect(() => {
    void theme.mode;
    void theme.colorTheme;
    const css = bookCSS({ ...bookPrefs });
    if (!view?.renderer || fixed) return;
    applyLayout();
    view.renderer.setStyles?.(css);
  });

  $effect(() => {
    void zoom;
    if (view && fixed) applyLayout();
  });

  // Navigation

  const percent = (f: number) => `${Math.round(f * 100)}%`;

  let positionLabel = $derived.by(() => {
    if (!location) return "";
    if (fixed && location.section) return `${location.section.current + 1} of ${location.section.total}`;
    return percent(location.fraction ?? 0);
  });

  function goToFraction(f: number) {
    view?.goToFraction(Math.min(1, Math.max(0, f)));
  }

  function goToToc(item: OutlineNode) {
    if (typeof item.dest === "string") view?.goTo(item.dest);
  }

  // Search across the whole book, listing results by chapter.

  async function openFind() {
    findOpen = true;
    await tick();
    findInput?.focus();
    findInput?.select();
  }

  function closeFind() {
    findOpen = false;
    searchRun++;
    searching = false;
    view?.clearSearch();
    results = [];
    if (sidebarTab === "results") sidebarTab = "contents";
  }

  async function runSearch() {
    if (!view) return;
    const run = ++searchRun;
    view.clearSearch();
    results = [];
    if (!query.trim()) {
      searching = false;
      return;
    }
    searching = true;
    searchProgress = 0;
    sidebarOpen = true;
    sidebarTab = "results";
    try {
      const drawOptions = { color: currentPalette().accent };
      for await (const r of view.search({ query, matchCase, matchWholeWords: wholeWords, drawOptions })) {
        if (run !== searchRun) return;
        if (r === "done") break;
        if ("progress" in r) searchProgress = r.progress;
        else if ("subitems" in r) {
          results = [
            ...results,
            { label: r.label || "Untitled", items: r.subitems.map((s) => ({ cfi: s.cfi, ...s.excerpt })) },
          ];
        }
      }
    } catch (err) {
      onError(String(err));
    } finally {
      if (run === searchRun) searching = false;
    }
  }

  let resultCount = $derived(results.reduce((n, r) => n + r.items.length, 0));

  // Footnotes appear in a pop-up.

  function closeFootnote() {
    footnote = null;
    footnoteBox?.replaceChildren();
  }

  // Keys

  function typing(target: EventTarget | null) {
    const el = target as HTMLElement | null;
    return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
  }

  function onkeydown(event: KeyboardEvent, fromBook = false) {
    if (!view || !visible || event.defaultPrevented) return;
    if (!active && !fromBook) return;
    if (fromBook) onFocus?.();
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key;
    if (ctrl && key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
    } else if (ctrl && (key === "=" || key === "+")) {
      event.preventDefault();
      setBookPrefs({ size: Math.min(250, bookPrefs.size + 10) });
    } else if (ctrl && key === "-") {
      event.preventDefault();
      setBookPrefs({ size: Math.max(60, bookPrefs.size - 10) });
    } else if (ctrl && key === "0") {
      event.preventDefault();
      setBookPrefs({ size: 100 });
    } else if (key === "Escape" && (footnote || findOpen)) {
      event.preventDefault();
      if (footnote) closeFootnote();
      else closeFind();
    } else if (ctrl || event.altKey || (!fromBook && typing(event.target))) {
      // Ctrl shortcuts from inside the book go to the window (tabs, panes).
      if (fromBook && ctrl) window.dispatchEvent(new KeyboardEvent("keydown", event));
      return;
    } else if (key === "ArrowLeft" || key === "h") {
      event.preventDefault();
      view.goLeft();
    } else if (key === "ArrowRight" || key === "l") {
      event.preventDefault();
      view.goRight();
    } else if ((key === "PageDown" || key === " ") && !event.shiftKey) {
      event.preventDefault();
      view.next();
    } else if (key === "PageUp" || (key === " " && event.shiftKey)) {
      event.preventDefault();
      view.prev();
    } else if (key === "Home") {
      event.preventDefault();
      goToFraction(0);
    } else if (key === "End") {
      event.preventDefault();
      goToFraction(1);
    }
  }
</script>

<svelte:window onkeydown={(e) => onkeydown(e)} onclick={() => (menu = null)} />

<div class="reader">
  <div class="toolbar" role="toolbar" aria-label="Reader">
    <div class="group">
      <button class="icon-btn" class:on={sidebarOpen} aria-label="Sidebar" title="Contents and search results" onclick={() => (sidebarOpen = !sidebarOpen)}>
        <Icon name="sidebar" />
      </button>
    </div>

    <div class="group">
      <button class="icon-btn" aria-label="Previous page" title="Previous page" onclick={() => view?.goLeft()}>
        <Icon name={rtl ? "chevron-right" : "arrow-left"} />
      </button>
      <button class="icon-btn" aria-label="Next page" title="Next page" onclick={() => view?.goRight()}>
        <Icon name={rtl ? "arrow-left" : "arrow-right"} />
      </button>
      <span class="where" title={location?.tocItem?.label ?? ""}>
        <span class="pct">{positionLabel}</span>
        {#if location?.tocItem?.label}<span class="muted chapter">{location.tocItem.label}</span>{/if}
      </span>
    </div>

    {#if fixed}
      <div class="group">
        <select class="field zoom" aria-label="Zoom" bind:value={zoom}>
          <option value="fit-page">Page fit</option>
          <option value="fit-width">Page width</option>
          <option value="1">Actual size</option>
        </select>
      </div>
    {:else}
      <div class="group flow" role="radiogroup" aria-label="Layout">
        <button class="icon-btn" class:on={bookPrefs.flow === "paginated"} role="radio" aria-checked={bookPrefs.flow === "paginated"} aria-label="Pages" title="Pages" onclick={() => setBookPrefs({ flow: "paginated" })}>
          <Icon name="scroll-horizontal" />
        </button>
        <button class="icon-btn" class:on={bookPrefs.flow === "scrolled"} role="radio" aria-checked={bookPrefs.flow === "scrolled"} aria-label="Scrolling" title="Scrolling" onclick={() => setBookPrefs({ flow: "scrolled" })}>
          <Icon name="scroll-vertical" />
        </button>
      </div>

      <div class="group">
        <button class="icon-btn" aria-label="Smaller text" title="Smaller text (Ctrl+-)" onclick={() => setBookPrefs({ size: Math.max(60, bookPrefs.size - 10) })}>
          <Icon name="minus" />
        </button>
        <span class="size">{bookPrefs.size}%</span>
        <button class="icon-btn" aria-label="Larger text" title="Larger text (Ctrl+=)" onclick={() => setBookPrefs({ size: Math.min(250, bookPrefs.size + 10) })}>
          <Icon name="plus" />
        </button>
        <div class="menu-anchor">
          <button
            class="icon-btn"
            class:on={menu === "type"}
            aria-label="Text and layout"
            aria-haspopup="dialog"
            aria-expanded={menu === "type"}
            title="Text and layout"
            onclick={(e) => {
              e.stopPropagation();
              menu = menu === "type" ? null : "type";
            }}
          >
            <Icon name="text" />
          </button>
          {#if menu === "type"}
            <div class="menu" role="dialog" aria-label="Text and layout" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === "Escape" && (menu = null)}>
              <label>
                <span>Font</span>
                <select class="field" value={bookFonts.some((f) => f.value === bookPrefs.font) ? bookPrefs.font : "custom"} onchange={(e) => setBookPrefs({ font: e.currentTarget.value === "custom" ? "Georgia" : e.currentTarget.value })}>
                  {#each bookFonts as f (f.value)}<option value={f.value} style:font-family={f.value === "book" ? "" : f.value}>{f.label}</option>{/each}
                  {#if !bookFonts.some((f) => f.value === bookPrefs.font)}<option value="custom">{bookPrefs.font}</option>{/if}
                </select>
              </label>
              <label>
                <span>Other font</span>
                <input class="field" placeholder="Any font on this computer" spellcheck="false" onchange={(e) => e.currentTarget.value.trim() && setBookPrefs({ font: e.currentTarget.value.trim().slice(0, 64) })} />
              </label>
              <label>
                <span>Line spacing</span>
                <input type="range" min="1.1" max="2.2" step="0.1" value={bookPrefs.lineHeight} oninput={(e) => setBookPrefs({ lineHeight: Number(e.currentTarget.value) })} />
                <span class="value">{bookPrefs.lineHeight.toFixed(1)}</span>
              </label>
              <label>
                <span>Text width</span>
                <input type="range" min="480" max="1200" step="40" value={bookPrefs.width} oninput={(e) => setBookPrefs({ width: Number(e.currentTarget.value) })} />
                <span class="value">{bookPrefs.width}</span>
              </label>
              <div class="row">
                <span>Columns</span>
                <div class="segmented">
                  <button class:on={bookPrefs.columns === 1} onclick={() => setBookPrefs({ columns: 1 })}>One</button>
                  <button class:on={bookPrefs.columns === 2} onclick={() => setBookPrefs({ columns: 2 })}>Two when wide</button>
                </div>
              </div>
              <label class="check"><input type="checkbox" checked={bookPrefs.justify} onchange={(e) => setBookPrefs({ justify: e.currentTarget.checked })} /> Justify text</label>
              <label class="check"><input type="checkbox" checked={bookPrefs.hyphenate} onchange={(e) => setBookPrefs({ hyphenate: e.currentTarget.checked })} /> Hyphenate</label>
              <p class="muted note">These apply to every book.</p>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    <div class="spacer"></div>
    <button class="icon-btn" class:on={findOpen} aria-label="Find" title="Find in book (Ctrl+F)" onclick={() => (findOpen ? closeFind() : openFind())}>
      <Icon name="search" />
    </button>
  </div>

  {#if findOpen}
    <div class="findbar" role="search">
      <Icon name="search" size={14} />
      <input
        class="field find"
        bind:this={findInput}
        bind:value={query}
        placeholder="Find in book"
        aria-label="Find in book"
        spellcheck="false"
        onkeydown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            runSearch();
          }
        }}
      />
      <button class="btn" onclick={runSearch} disabled={!query.trim()}>Find</button>
      <button class="icon-btn" class:on={matchCase} aria-pressed={matchCase} aria-label="Match case" title="Match case" onclick={() => (matchCase = !matchCase)}><Icon name="case" /></button>
      <button class="icon-btn" class:on={wholeWords} aria-pressed={wholeWords} aria-label="Whole words" title="Whole words" onclick={() => (wholeWords = !wholeWords)}><Icon name="whole-word" /></button>
      <span class="find-status" role="status">
        {#if searching}Searching… {percent(searchProgress)}{:else if results.length || query}{resultCount ? `${resultCount} found` : searchRun && query ? "Not found" : ""}{/if}
      </span>
      <div class="spacer"></div>
      <button class="icon-btn" aria-label="Close find" title="Close (Esc)" onclick={closeFind}><Icon name="x" size={14} /></button>
    </div>
  {/if}

  <div class="body">
    {#if sidebarOpen}
      <aside class="sidebar">
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={sidebarTab === "contents"} class:on={sidebarTab === "contents"} onclick={() => (sidebarTab = "contents")}>Contents</button>
          <button role="tab" aria-selected={sidebarTab === "results"} class:on={sidebarTab === "results"} onclick={() => (sidebarTab = "results")}>Results{resultCount ? ` (${resultCount})` : ""}</button>
        </div>
        <div class="side-scroll" role="tabpanel">
          {#if sidebarTab === "contents"}
            {#if title}<div class="book-title display">{title}</div>{/if}
            {#if toc.length}
              <Outline items={toc} onGo={goToToc} />
            {:else}
              <p class="muted empty">This book has no table of contents.</p>
            {/if}
          {:else if results.length}
            {#each results as group, g (g)}
              <div class="group-label">{group.label}</div>
              {#each group.items as r, i (i)}
                <button class="result" onclick={() => view?.goTo(r.cfi)}>
                  <span class="muted">{r.pre}</span><mark>{r.match}</mark><span class="muted">{r.post}</span>
                </button>
              {/each}
            {/each}
          {:else}
            <p class="muted empty">{searching ? "Searching…" : "Search results appear here. Press Ctrl+F to search."}</p>
          {/if}
        </div>
      </aside>
    {/if}

    <div class="stage">
      <div class="book" bind:this={host}></div>
      {#if loading && !failed}
        <div class="overlay muted" role="status">Opening {file.name}…</div>
      {/if}
      {#if failed}
        <div class="overlay" role="alert"><Icon name="alert" /> {failed}</div>
      {/if}
      <div class="footnote" class:shown={!!footnote} role="dialog" aria-label="Note" aria-hidden={!footnote}>
        <div class="footnote-body" bind:this={footnoteBox}></div>
        <div class="footnote-actions">
          <button class="btn" onclick={() => { const href = footnote?.href; closeFootnote(); if (href) view?.goTo(href); }}>Go to note</button>
          <button class="btn" onclick={closeFootnote}>Close</button>
        </div>
      </div>
    </div>
  </div>

  {#if !loading && !failed}
    <div class="progress">
      <div class="track">
        {#each marks as m, i (i)}<span class="mark" style:left={percent(m)}></span>{/each}
        <input
          type="range"
          min="0"
          max="1"
          step="0.0005"
          value={location?.fraction ?? 0}
          aria-label="Position in book"
          dir={rtl ? "rtl" : "ltr"}
          onchange={(e) => goToFraction(Number(e.currentTarget.value))}
        />
      </div>
    </div>
  {/if}
</div>

<style>
  .reader {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    container-type: inline-size;
  }

  @container (max-width: 520px) {
    .chapter,
    .flow,
    .size {
      display: none !important;
    }
  }

  .toolbar,
  .findbar {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
    min-height: 38px;
    padding: 0 8px;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .group {
    display: flex;
    align-items: center;
    gap: 2px;
    padding-right: 6px;
    margin-right: 2px;
    border-right: 1px solid var(--line);
    min-width: 0;
  }

  .spacer {
    flex: 1;
  }

  .where {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    padding: 0 6px;
    white-space: nowrap;
  }

  .pct {
    font-variant-numeric: tabular-nums;
  }

  .chapter {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .size {
    min-width: 40px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .zoom {
    height: 26px;
  }

  .menu-anchor {
    position: relative;
  }

  .menu {
    position: fixed;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 300px;
    margin-top: 4px;
    margin-left: -260px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow);
  }

  .menu label,
  .menu .row {
    display: grid;
    grid-template-columns: 90px 1fr auto;
    align-items: center;
    gap: 8px;
  }

  .menu select,
  .menu input.field {
    grid-column: 2 / 4;
    height: 28px;
    min-width: 0;
  }

  .menu input[type="range"] {
    accent-color: var(--accent);
  }

  .menu .value {
    min-width: 34px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .menu .check {
    display: flex;
    gap: 8px;
  }

  .menu .check input {
    accent-color: var(--accent);
  }

  .segmented {
    grid-column: 2 / 4;
    display: inline-flex;
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: 8px;
  }

  .segmented button {
    flex: 1;
    height: 24px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
  }

  .segmented button.on {
    background: var(--accent);
    color: var(--accent-fg);
  }

  .note {
    margin: 0;
    font-size: 12px;
  }

  .findbar {
    gap: 6px;
    background: var(--bg);
  }

  .find {
    width: min(320px, 40vw);
    height: 26px;
  }

  .findbar .btn {
    height: 26px;
  }

  .find-status {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    flex: none;
    width: 240px;
    border-right: 1px solid var(--line);
    background: var(--panel);
  }

  .tabs {
    display: flex;
    gap: 2px;
    padding: 6px 6px 0;
    border-bottom: 1px solid var(--line);
  }

  .tabs button {
    flex: 1;
    height: 28px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--muted);
  }

  .tabs button.on {
    border-bottom-color: var(--accent);
    color: var(--fg);
    font-weight: 600;
  }

  .side-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px;
  }

  .book-title {
    padding: 8px 6px 10px;
    font-weight: 600;
  }

  .empty {
    padding: 12px;
  }

  .group-label {
    padding: 10px 6px 4px;
    font-weight: 600;
    font-size: 12px;
  }

  .result {
    display: block;
    width: 100%;
    padding: 6px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    text-align: left;
    font-size: 12px;
    line-height: 1.4;
  }

  .result:hover {
    background: var(--hover);
  }

  mark {
    background: color-mix(in srgb, var(--accent) 35%, transparent);
    color: var(--fg);
    border-radius: 2px;
  }

  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    background: var(--bg);
  }

  .book {
    position: absolute;
    inset: 0;
  }

  .overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    pointer-events: none;
  }

  .footnote:not(.shown) {
    visibility: hidden;
    pointer-events: none;
  }

  .footnote {
    position: absolute;
    left: 50%;
    bottom: 16px;
    translate: -50% 0;
    z-index: 10;
    display: flex;
    flex-direction: column;
    width: min(560px, calc(100% - 32px));
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--raised);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.3);
    overflow: hidden;
  }

  .footnote-body {
    position: relative;
    flex: none;
    height: min(200px, 30vh);
  }

  .footnote-body :global(foliate-view) {
    position: absolute;
    inset: 8px 12px 0;
    display: block;
  }

  .footnote-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 8px;
    border-top: 1px solid var(--line);
  }

  .progress {
    flex: none;
    padding: 4px 12px 6px;
    border-top: 1px solid var(--line);
    background: var(--panel);
  }

  .track {
    position: relative;
  }

  .track input {
    position: relative;
    width: 100%;
    margin: 0;
    accent-color: var(--accent);
  }

  .mark {
    position: absolute;
    top: 50%;
    width: 1px;
    height: 8px;
    translate: 0 -50%;
    background: var(--muted);
    opacity: 0.5;
    pointer-events: none;
  }
</style>
