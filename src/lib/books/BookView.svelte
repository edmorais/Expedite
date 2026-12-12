<script lang="ts">
  // One e-book (EPUB, MOBI, AZW3, FB2, FBZ, CBZ), read with foliate-js and Expedite's toolbar,
  // contents, search, typography and progress bar. Reflowable books follow the theme's colors.
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import type { DocFile } from "#lib/documents.ts";
  import type { Position } from "#lib/layout.svelte.ts";
  import { inTauri } from "#lib/api.ts";
  import { currentPalette, theme } from "#lib/theme.svelte.ts";
  import Icon from "#lib/components/Icon.svelte";
  import PanelResizer from "#lib/components/PanelResizer.svelte";
  import { clampPanelWidth } from "#lib/panels.svelte.ts";
  import Outline, { type OutlineNode } from "#lib/pdf/Outline.svelte";
  import { loadFoliate, makeBook, metaText, type FoliateView, type Relocation, type TocItem } from "./foliate";
  import { bookCSS, bookFonts, bookPrefs, footnoteCSS, setBookPrefs } from "./prefs.svelte";
  import { imageToCover } from "#lib/covers.ts";
  import type { LoadedInfo } from "#lib/workspace/loaded.ts";
  import {
    NOTE_COLORS,
    addNote,
    colorHex,
    deleteNote,
    exportNotes,
    listNotes,
    notesMarkdown,
    updateNote,
    type Note,
    type NoteColor,
  } from "./notes.ts";
  import { notify } from "#lib/notices.svelte.ts";
  import { LASER_CURSOR, setLaser } from "#lib/laser.ts";
  import { copyText, openContextMenu } from "#lib/contextmenu.svelte.ts";
  import { showInFolder } from "#lib/documents.ts";
  import { togglePresentation, type ViewPanels } from "#lib/layout.svelte.ts";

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
    docId = null,
    onDriver,
    onSaver,
    presenting = false,
    panels,
    onPanels,
  }: {
    /** Which side panels to open with, as the tab last had them. */
    panels?: ViewPanels;
    /** Called when side panels open or close, so they come back next time. */
    onPanels?: (panels: ViewPanels) => void;
    /** Shown full screen, alone: the book's pages with nothing around them. */
    presenting?: boolean;
    /** Offers this view's Export notes to the app menu. Returns the withdrawal. */
    onSaver?: (saver: { save(): Promise<boolean>; exportNotes(): Promise<void> }) => () => void;
    /** Offers a way for other panes to move this view (synced scrolling). Returns the withdrawal. */
    onDriver?: (driver: { goToPage(page: number): void; goToFraction(fraction: number): void }) => () => void;
    file: DocFile;
    /** The book's entry in the history, which its highlights and notes belong to. */
    docId?: number | null;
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
  // Fixed-layout books (comics, picture books) zoom; it is kept with the position.
  const zooms = ["fit-page", "fit-width", "1"];
  const startZoom = untrack(() => initial?.scale);
  let zoom = $state(typeof startZoom === "string" && zooms.includes(startZoom) ? startZoom : "fit-page");
  const here = (cfi: string, fraction: number): Position => (fixed ? { cfi, fraction, scale: zoom } : { cfi, fraction });

  // Search results are not kept, so the sidebar comes back on the contents.
  const startPanels = untrack(() => panels);
  let sidebarOpen = $state(startPanels?.sidebar ?? false);
  let sidebarTab: "contents" | "results" = $state("contents");
  let notesOpen = $state(startPanels?.notes ?? false);
  // This view's own panel widths, so views side by side are sized apart.
  let sidebarWidth = $state(clampPanelWidth("contents", startPanels?.sidebarWidth));
  let notesWidth = $state(clampPanelWidth("notes", startPanels?.notesWidth));
  $effect(() => {
    const now = { sidebar: sidebarOpen, section: "contents", notes: notesOpen, sidebarWidth, notesWidth };
    untrack(() => onPanels?.(now));
  });
  let toc: OutlineNode[] = $state([]);
  /** The contents entry for where the reader is now, as its index at each level. */
  const tocHere = $derived.by(() => {
    const href = location?.tocItem?.href;
    if (!href) return undefined;
    const find = (nodes: OutlineNode[], path: number[]): number[] | undefined => {
      for (const [i, n] of nodes.entries()) {
        if (n.dest === href) return [...path, i];
        const deeper = find(n.items, [...path, i]);
        if (deeper) return deeper;
      }
    };
    return find(toc, []);
  });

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

  // Highlights and notes
  let stage: HTMLDivElement = $state()!;
  let notes: Note[] = $state([]);
  let author = $state("");
  type Spot = { x: number; top: number; bottom: number };
  let selection: ({ index: number; range: Range } & Spot) | null = $state.raw(null);
  let editing: ({ note: Note; text: string } & Spot) | null = $state(null);
  let compareCfi: (a: string, b: string) => number = () => 0;
  let Overlayer: { highlight: unknown } | null = null;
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
        if (!loading) onPosition?.(here(detail.cfi, detail.fraction));
      });
      el.addEventListener("load", (e) => {
        const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail;
        onSectionLoad(doc, index);
      });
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

      const [overlayer, cfi, saved] = await Promise.all([
        import("#foliate/overlayer.js"),
        import("#foliate/epubcfi.js"),
        listNotes(docId, file.key).catch(() => [] as Note[]),
      ]);
      Overlayer = overlayer.Overlayer;
      compareCfi = cfi.compare;
      notes = sortNotes(saved);
      el.addEventListener("create-overlay", () => {
        for (const n of notes) el.addAnnotation({ value: n.cfi });
      });
      el.addEventListener("draw-annotation", (e) => {
        const { draw, annotation } = (e as CustomEvent<{ draw: (f: unknown, o: unknown) => void; annotation: { value: string } }>).detail;
        const n = notes.find((x) => x.cfi === annotation.value);
        draw(Overlayer!.highlight, { color: colorHex(n?.color ?? "yellow") });
      });
      el.addEventListener("show-annotation", (e) => {
        const { value, range } = (e as CustomEvent<{ value: string; range: Range }>).detail;
        const n = notes.find((x) => x.cfi === value);
        if (n) openEditor(n, spotOf(range));
      });

      await el.open(book);
      if (destroyed) return;
      view = el;
      author = metaText(book.metadata?.author);
      fixed = el.isFixedLayout;
      rtl = book.dir === "rtl";
      title = metaText(book.metadata?.title) || file.name;
      toc = toNodes(book.toc);
      applyLayout();
      el.renderer.setStyles?.(bookCSS());
      await el.init({ lastLocation: initial?.cfi, showTextStart: !initial?.cfi });
      marks = el.getSectionFractions();
      withdrawSaver = onSaver?.({ save: async () => true, exportNotes: () => exportAll() });
      withdrawDriver = onDriver?.({
        goToPage: () => {},
        goToFraction: (f) => el.goToFraction(Math.min(1, Math.max(0, f))),
      });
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

  $effect(() => {
    if (presenting && view) view.renderer.focus?.();
  });

  let withdrawDriver: (() => void) | undefined;
  let withdrawSaver: (() => void) | undefined;

  onDestroy(() => {
    destroyed = true;
    withdrawDriver?.();
    withdrawSaver?.();
    // foliate-js can throw while closing a book that is still loading; nothing is lost.
    try {
      view?.close();
      view?.book?.destroy?.();
    } catch {}
    host?.replaceChildren();
  });

  function onSectionLoad(doc: Document, index: number) {
    // Keys and clicks inside the book's iframe do not reach the window.
    doc.addEventListener("keydown", (e) => onkeydown(e, true));
    doc.addEventListener("wheel", () => onFocus?.(), { passive: true });
    doc.addEventListener("pointerdown", () => {
      onFocus?.();
      menu = null;
      selection = null;
    });
    // Selecting text offers to highlight it.
    doc.addEventListener("pointerup", (e) => {
      if (e.button === 0) setTimeout(() => checkSelection(doc, index), 0);
    });
    doc.addEventListener("contextmenu", (e) => bookMenu(e, doc, index));
    if (presenting) setLaser(doc, true);
  }

  // Presenting, the pointer is a laser dot, inside the book's pages too.
  $effect(() => {
    const on = presenting;
    for (const { doc } of view?.renderer?.getContents?.() ?? []) setLaser(doc, on);
  });

  /** The right-click menu inside the book (its iframe), placed where the pointer is. */
  function bookMenu(event: MouseEvent, doc: Document, index: number) {
    event.preventDefault();
    onFocus?.();
    const frame = (doc.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
    const x = (frame?.left ?? 0) + event.clientX;
    const y = (frame?.top ?? 0) + event.clientY;
    const sel = doc.getSelection();
    const range = sel && !sel.isCollapsed && sel.toString().trim() ? sel.getRangeAt(0) : null;
    const selected = range ? range.toString().replace(/\s+/g, " ").trim() : "";
    const short = selected.length > 32 ? selected.slice(0, 30).trimEnd() + "…" : selected;
    const keep = () => {
      if (range) selection = { index, range, ...spotOf(range) };
    };
    openContextMenu(x, y, [
      ...(range && !fixed
        ? [
            { label: "Copy", shortcut: "Ctrl+C", onSelect: () => copyText(selected) },
            {
              label: "Highlight",
              submenu: NOTE_COLORS.map((c) => ({
                label: c.label,
                onSelect: () => {
                  keep();
                  highlight(c.id);
                },
              })),
            },
            {
              label: "Add a note",
              onSelect: () => {
                keep();
                highlight("yellow", true);
              },
            },
            {
              label: `Find “${short}”`,
              onSelect: async () => {
                query = selected;
                await openFind();
                runSearch();
              },
            },
            "separator" as const,
          ]
        : range
          ? [{ label: "Copy", shortcut: "Ctrl+C", onSelect: () => copyText(selected) }, "separator" as const]
          : []),
      ...(!fixed
        ? [
            { label: "Larger text", shortcut: "Ctrl+=", onSelect: () => setBookPrefs({ size: Math.min(250, bookPrefs.size + 10) }) },
            { label: "Smaller text", shortcut: "Ctrl+-", onSelect: () => setBookPrefs({ size: Math.max(60, bookPrefs.size - 10) }) },
            "separator" as const,
          ]
        : []),
      { label: presenting ? "Stop presenting" : "Present", shortcut: "Ctrl+L", onSelect: () => togglePresentation() },
      { label: "Notes", onSelect: () => (notesOpen = true) },
      "separator",
      ...(file.path ? [{ label: "Show in folder", onSelect: () => showInFolder(file.path).catch((err) => onError(String(err))) }] : []),
    ]);
  }

  // Highlights and notes

  function sortNotes(list: Note[]): Note[] {
    return [...list].sort((a, b) => {
      try {
        return compareCfi(a.cfi, b.cfi);
      } catch {
        return a.id - b.id;
      }
    });
  }

  /** Where a range in the book is, in the stage's coordinates. */
  function spotOf(range: Range): Spot {
    const r = range.getBoundingClientRect();
    const frame = (range.startContainer.ownerDocument?.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    const left = (frame?.left ?? 0) + r.left - s.left;
    const top = (frame?.top ?? 0) + r.top - s.top;
    return { x: Math.min(Math.max(left + r.width / 2, 120), s.width - 120), top, bottom: top + r.height };
  }

  function checkSelection(doc: Document, index: number) {
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim() || fixed) {
      selection = null;
      return;
    }
    const range = sel.getRangeAt(0);
    selection = { index, range, ...spotOf(range) };
  }

  async function highlight(color: NoteColor, withNote = false) {
    if (!view || !selection) return;
    const { index, range } = selection;
    const spot: Spot = { x: selection.x, top: selection.top, bottom: selection.bottom };
    try {
      const cfi = view.getCFI(index, range);
      const quote = range.toString().replace(/\s+/g, " ").trim();
      const chapter = location?.tocItem?.label?.trim() || null;
      const note = await addNote(docId, file.key, { cfi, color, quote, chapter, note: null });
      notes = sortNotes([...notes, note]);
      view.addAnnotation({ value: cfi });
      view.deselect();
      selection = null;
      if (withNote) openEditor(note, spot);
    } catch (err) {
      onError(String(err));
    }
  }

  let noteBox: HTMLTextAreaElement | undefined = $state();

  async function openEditor(note: Note, spot: Spot) {
    selection = null;
    editing = { note, text: note.note ?? "", ...spot };
    // A click in the book leaves the focus in its iframe; bring it out to the note.
    await tick();
    noteBox?.focus();
  }

  async function setColor(color: NoteColor) {
    if (!editing || !view) return;
    const { note } = editing;
    await updateNote(docId, file.key, note.id, color, editing.text);
    note.color = color;
    notes = notes.map((n) => (n.id === note.id ? { ...n, color } : n));
    editing.note = { ...note, color };
    view.addAnnotation({ value: note.cfi });
  }

  async function closeEditor() {
    if (!editing) return;
    const { note, text } = editing;
    editing = null;
    const clean = text.trim() || null;
    if (clean !== (note.note ?? null)) {
      await updateNote(docId, file.key, note.id, note.color, clean);
      notes = notes.map((n) => (n.id === note.id ? { ...n, note: clean } : n));
    }
  }

  async function removeNote(note: Note) {
    editing = null;
    await deleteNote(docId, file.key, note.id);
    notes = notes.filter((n) => n.id !== note.id);
    view?.deleteAnnotation({ value: note.cfi });
  }

  async function exportAll() {
    if (!notes.length) {
      notify("This book has no highlights or notes to export yet.");
      return;
    }
    try {
      const path = await exportNotes(title || file.name, notesMarkdown(title || file.name, author, notes));
      if (path) notify(`Exported notes: ${path.split(/[\\/]/).pop()}`);
    } catch (err) {
      onError(String(err));
    }
  }

  function noteMenu(event: MouseEvent, n: Note) {
    event.preventDefault();
    const edit = async () => {
      await view?.goTo(n.cfi);
      openEditor(n, { x: stage.clientWidth / 2, top: stage.clientHeight / 3, bottom: stage.clientHeight / 3 });
    };
    openContextMenu(event.clientX, event.clientY, [
      { label: "Go to highlight", onSelect: () => view?.goTo(n.cfi) },
      { label: n.note ? "Edit note" : "Add a note", onSelect: edit },
      { label: "Copy text", onSelect: () => copyText(n.quote + (n.note ? `\n\n${n.note}` : "")) },
      "separator",
      { label: "Delete highlight", onSelect: () => removeNote(n) },
    ]);
  }

  /** Notes grouped by chapter, in reading order. */
  let noteGroups = $derived.by(() => {
    const groups: { chapter: string; notes: Note[] }[] = [];
    for (const n of notes) {
      const chapter = n.chapter || "Untitled";
      if (groups.at(-1)?.chapter !== chapter) groups.push({ chapter, notes: [] });
      groups.at(-1)!.notes.push(n);
    }
    return groups;
  });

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
    if (!view || !fixed) return;
    applyLayout();
    const at = untrack(() => location);
    if (at?.cfi && !untrack(() => loading)) onPosition?.(here(at.cfi, at.fraction));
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
    } else if (key === "Escape" && (footnote || findOpen || editing || selection)) {
      event.preventDefault();
      if (editing) closeEditor();
      else if (selection) {
        view.deselect();
        selection = null;
      } else if (footnote) closeFootnote();
      else closeFind();
    } else if (key === "Escape" && fromBook) {
      // Escape inside the book (to stop presenting) goes to the window.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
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

<div class="reader" class:presenting style:--laser-cursor={LASER_CURSOR}>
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
        <button class="icon-btn" aria-label="Present" title="Present full screen (Ctrl+L)" onclick={() => togglePresentation()}><Icon name="present" /></button>
      </div>
    {:else}
      <div class="group flow" role="radiogroup" aria-label="Layout">
        <button class="icon-btn" class:on={bookPrefs.flow === "paginated"} role="radio" aria-checked={bookPrefs.flow === "paginated"} aria-label="Pages" title="Pages" onclick={() => setBookPrefs({ flow: "paginated" })}>
          <Icon name="scroll-horizontal" />
        </button>
        <button class="icon-btn" class:on={bookPrefs.flow === "scrolled"} role="radio" aria-checked={bookPrefs.flow === "scrolled"} aria-label="Scrolling" title="Scrolling" onclick={() => setBookPrefs({ flow: "scrolled" })}>
          <Icon name="scroll-vertical" />
        </button>
        <button class="icon-btn" aria-label="Present" title="Present full screen (Ctrl+L)" onclick={() => togglePresentation()}><Icon name="present" /></button>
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
    <button class="icon-btn" class:on={notesOpen} aria-pressed={notesOpen} aria-label="Notes" title="Highlights and notes" onclick={() => (notesOpen = !notesOpen)}>
      <Icon name="notes" />
    </button>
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
      <aside class="sidebar" style:width="{sidebarWidth}px">
        <PanelResizer panel="contents" edge="right" bind:width={sidebarWidth} />
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={sidebarTab === "contents"} class:on={sidebarTab === "contents"} onclick={() => (sidebarTab = "contents")}>Contents</button>
          <button role="tab" aria-selected={sidebarTab === "results"} class:on={sidebarTab === "results"} onclick={() => (sidebarTab = "results")}>Results{resultCount ? ` (${resultCount})` : ""}</button>
        </div>
        <div class="side-scroll" role="tabpanel">
          {#if sidebarTab === "contents"}
            {#if title}<div class="book-title display">{title}</div>{/if}
            {#if toc.length}
              <Outline items={toc} onGo={goToToc} current={tocHere} />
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

    <div class="stage" bind:this={stage}>
      <div class="book" bind:this={host}></div>
      {#if selection}
        <div
          class="selbar"
          role="toolbar"
          aria-label="Highlight"
          style:left="{selection.x}px"
          style:top="{selection.top > 56 ? selection.top - 46 : selection.bottom + 8}px"
        >
          {#each NOTE_COLORS as c (c.id)}
            <button class="swatch-btn" style:--c={c.hex} aria-label="Highlight {c.label.toLowerCase()}" title="Highlight {c.label.toLowerCase()}" onclick={() => highlight(c.id)}></button>
          {/each}
          <button class="btn note-btn" onclick={() => highlight("yellow", true)}><Icon name="pen" size={13} /> Note</button>
        </div>
      {/if}
      {#if editing}
        <div
          class="editor"
          role="dialog"
          aria-label="Highlight"
          style:left="{editing.x}px"
          style:top="{editing.bottom + 230 < stage.clientHeight ? editing.bottom + 8 : Math.max(8, editing.top - 238)}px"
        >
          <div class="editor-colors">
            {#each NOTE_COLORS as c (c.id)}
              <button class="swatch-btn" class:on={editing.note.color === c.id} style:--c={c.hex} aria-label={c.label} title={c.label} onclick={() => setColor(c.id)}></button>
            {/each}
            <div class="spacer"></div>
            <button class="icon-btn" aria-label="Delete highlight" title="Delete highlight" onclick={() => removeNote(editing!.note)}><Icon name="x" size={14} /></button>
          </div>
          <blockquote style:--note={colorHex(editing.note.color)}>{editing.note.quote}</blockquote>
          <textarea class="field" bind:this={noteBox} bind:value={editing.text} placeholder="Add a note" rows="4"
            onkeydown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) closeEditor(); }}></textarea>
          <div class="editor-actions">
            <button class="btn primary" onclick={closeEditor}>Done</button>
          </div>
        </div>
      {/if}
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

    {#if notesOpen}
      <aside class="notes-panel" aria-label="Notes" style:width="{notesWidth}px">
        <PanelResizer panel="notes" edge="left" bind:width={notesWidth} />
        <header>
          <h2>Notes{#if notes.length} <span class="count">{notes.length}</span>{/if}</h2>
          {#if notes.length}
            <button class="icon-btn" aria-label="Export notes" title="Export notes as Markdown…" onclick={exportAll}><Icon name="external" size={13} /></button>
          {/if}
          <button class="icon-btn" aria-label="Close notes" title="Close" onclick={() => (notesOpen = false)}><Icon name="x" size={13} /></button>
        </header>
        <div class="notes-scroll">
          {#if notes.length}
            {#each noteGroups as group, g (g)}
              <div class="group-label">{group.chapter}</div>
              {#each group.notes as n (n.id)}
                <div class="note-item" style:--note={colorHex(n.color)} role="listitem" oncontextmenu={(e) => noteMenu(e, n)}>
                  <button class="note-go" onclick={() => view?.goTo(n.cfi)}>
                    <span class="quote">{n.quote}</span>
                    {#if n.note}<span class="note-text">{n.note}</span>{/if}
                  </button>
                  <button class="icon-btn edit" aria-label="Edit" title="Edit" onclick={async () => { await view?.goTo(n.cfi); openEditor(n, { x: stage.clientWidth / 2, top: stage.clientHeight / 3, bottom: stage.clientHeight / 3 }); }}>
                    <Icon name="pen" size={12} />
                  </button>
                </div>
              {/each}
            {/each}
          {:else}
            <p class="muted empty">Select text in the book to highlight it or add a note.</p>
          {/if}
        </div>
      </aside>
    {/if}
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

  /* pdf_viewer.css styles a .sidebar of its own (rounded, shadowed, padded), and once a PDF is
     open its styles apply everywhere: these undo them. */
  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    min-width: 0;
    max-width: 45%;
    padding: 0;
    border: 0;
    border-right: 1px solid var(--line);
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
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


  /* Notes: their own panel on the right. */
  .notes-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    max-width: 45%;
    border-left: 1px solid var(--line);
    background: var(--panel);
  }

  .notes-panel header {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    height: 36px;
    padding: 0 4px 0 12px;
    border-bottom: 1px solid var(--line);
  }

  .notes-panel h2 {
    flex: 1;
    margin: 0;
    font-size: 13px;
  }

  .notes-panel .count {
    color: var(--muted);
    font-weight: 400;
  }

  .notes-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px;
  }

  /* In a narrow pane, the panel floats over the page instead of squeezing it. */
  @container (max-width: 620px) {
    .notes-panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 8;
      max-width: calc(100% - 48px);
      box-shadow: var(--shadow);
    }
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

  /* Presenting: the book alone, with a laser pointer. */
  .presenting .stage,
  .presenting .stage :global(*) {
    cursor: var(--laser-cursor) !important;
  }

  .presenting > .toolbar,
  .presenting > .findbar,
  .presenting > .progress,
  .presenting .sidebar,
  .presenting .notes-panel {
    display: none;
  }

  .selbar,
  .editor {
    position: absolute;
    z-index: 12;
    translate: -50% 0;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--raised);
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.25);
  }

  .selbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
  }

  .swatch-btn {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }

  .swatch-btn:hover,
  .swatch-btn.on {
    border-color: var(--fg);
  }

  .note-btn {
    height: 26px;
    margin-left: 4px;
  }

  .editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(340px, calc(100% - 24px));
    padding: 10px;
  }

  .editor-colors {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .editor blockquote {
    max-height: 80px;
    margin: 0;
    padding: 2px 0 2px 10px;
    overflow: auto;
    border-left: 3px solid var(--note);
    color: var(--muted);
    font-size: 12px;
  }

  .editor textarea {
    height: auto;
    padding: 6px 8px;
    resize: vertical;
    font: inherit;
  }

  .editor-actions {
    display: flex;
    justify-content: flex-end;
  }


  .note-item {
    position: relative;
    display: flex;
    margin: 2px 0;
    border-left: 3px solid var(--note);
    border-radius: 0 var(--radius) var(--radius) 0;
  }

  .note-item:hover {
    background: var(--hover);
  }

  .note-go {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: 6px 8px;
    border: 0;
    background: none;
    text-align: left;
    font-size: 12px;
  }

  .quote {
    display: -webkit-box;
    overflow: hidden;
    line-height: 1.4;
    line-clamp: 4;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
  }

  .note-text {
    color: var(--muted);
    font-style: italic;
  }

  .edit {
    flex: none;
    width: 24px;
    height: 24px;
    margin: 4px;
    opacity: 0;
  }

  .note-item:hover .edit,
  .edit:focus-visible {
    opacity: 1;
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
