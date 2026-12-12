<script lang="ts">
  // The main window: the title bar and the panes of tabs.
  import { onDestroy, onMount, tick } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { api, inTauri } from "#lib/api.ts";
  import { applyTheme, readThemeSettings } from "#lib/theme.svelte.ts";
  import { initDisplay } from "#lib/display.svelte.ts";
  import { initPanelWidths } from "#lib/panels.svelte.ts";
  import { initBookPrefs } from "#lib/books/prefs.svelte.ts";
  import { initPagePrefs } from "#lib/pages.svelte.ts";
  import { initToolColors } from "#lib/pdf/tools.svelte.ts";
  import { initUpdates, installUpdate, updates } from "#lib/updates.svelte.ts";
  import { modal } from "#lib/modal.svelte.ts";
  import { launchFiles, openBrowserFiles, openPaths, pickFiles, takeWaitingFiles, type DocFile, type Opened } from "#lib/documents.ts";
  import {
    activeActions,
    activeTab,
    presentation,
    stopPresentation,
    togglePresentation,
    requestCloseTab,
    settleAll,
    flushSave,
    cycleTab,
    focusPane,
    focusedPane,
    layout,
    loadSession,
    newTab,
    openFiles,
    reopenClosed,
    restore,
    scheduleSave,
    selectTab,
    split,
    unloadIdle,
  } from "#lib/layout.svelte.ts";
  import TitleBar from "#lib/components/TitleBar.svelte";
  import type { MenuItem } from "#lib/components/AppMenu.svelte";
  import { flushPositions, history, refreshHistory } from "#lib/history.svelte.ts";
  import AppSettings from "#lib/components/AppSettings.svelte";
  import Icon from "#lib/components/Icon.svelte";
  import Workspace from "#lib/workspace/Workspace.svelte";
  import { notices } from "#lib/notices.svelte.ts";
  import ContextMenu from "#lib/components/ContextMenu.svelte";
  import { isEditable } from "#lib/contextmenu.svelte.ts";

  let version = $state("");
  let showSettings = $state(false);
  let settingsPage: string | undefined = $state();
  let menuOpen = $state(false);
  // Views offer Save and the rest when they load, which the layout does not track; reading the
  // menu again each time it opens keeps it current.
  let menuTick = $state(0);

  async function openSettings(page?: string) {
    // Already open on another page: open it again on the one asked for.
    if (showSettings && page) {
      showSettings = false;
      await tick();
    }
    settingsPage = page;
    showSettings = true;
  }

  async function quit() {
    if (!inTauri) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    getCurrentWindow().close();
  }

  // The app's menu, under Expedite's name in the title bar.
  let menu = $derived.by((): MenuItem[] => {
    void menuTick;
    const a = activeActions();
    const recent = history.items.filter((r) => r.exists).slice(0, 10);
    const items: MenuItem[] = [
      { label: "New tab", shortcut: "Ctrl+T", onSelect: () => newTab() },
      { label: "Open file…", shortcut: "Ctrl+O", onSelect: () => open() },
      {
        label: "Open recent",
        empty: "No recent files",
        submenu: recent.map((r) => ({
          label: r.title?.trim() || r.name,
          shortcut: r.path,
          onSelect: async () => take(await openPaths([r.path])),
        })),
      },
      "separator",
      { label: "Save", shortcut: "Ctrl+S", disabled: !a.save, onSelect: () => a.save?.() },
      { label: "Save a copy…", shortcut: "Ctrl+Shift+S", disabled: !a.saveCopy, onSelect: () => a.saveCopy?.() },
    ];
    if (a.exportNotes) items.push({ label: "Export notes…", onSelect: () => a.exportNotes?.() });
    items.push(
      "separator",
      { label: "Print…", shortcut: "Ctrl+P", disabled: !a.print, onSelect: () => a.print?.() },
      "separator",
      { label: "Close tab", shortcut: "Ctrl+W", disabled: !a.tab, onSelect: () => a.tab && requestCloseTab(a.tab.id) },
      "separator",
      { label: "Settings…", shortcut: "Ctrl+,", onSelect: () => openSettings() },
      { label: "About Expedite", onSelect: () => openSettings("about") },
      "separator",
      { label: "Exit", shortcut: "Alt+F4", disabled: !inTauri, onSelect: quit },
    );
    return items;
  });

  function menuOpening() {
    menuTick++;
    refreshHistory().catch(() => {});
  }

  // Alt on its own, or F10, opens the menu, as in other Windows apps.
  let altAlone = false;
  function onkeyup(event: KeyboardEvent) {
    if (event.key === "Alt" && altAlone && modal.open === 0) {
      event.preventDefault();
      if (!menuOpen) menuOpening();
      menuOpen = !menuOpen;
    }
    altAlone = false;
  }
  let error = $state("");
  let dragging = $state(false);
  let ready = $state(false);

  // Timings, for checking the speed targets in docs/PLAN.md. Ctrl+Shift+D shows them.
  let showTimings = $state(false);
  let timings: string[] = $state([]);
  let fromLaunch = false;

  /** Tabs hidden this long unload (keeping their place) to free memory. */
  const UNLOAD_AFTER = 10 * 60_000;

  let title = $derived.by(() => {
    const tab = activeTab(focusedPane());
    return tab && tab.kind !== "start" ? tab.name : "";
  });

  function showError(message: string) {
    error = message;
  }

  function take(opened: Opened, paneId?: string) {
    if (opened.errors.length) showError(opened.errors.join("\n"));
    if (opened.files.length) openFiles(opened.files, paneId).catch((err) => showError(String(err)));
  }

  async function open(paneId?: string) {
    try {
      take(await pickFiles(), paneId);
    } catch (err) {
      showError(String(err));
    }
  }

  function firstPage(file: DocFile, ms: number) {
    const line = `${file.name}: first page in ${Math.round(ms)} ms`;
    const launch = fromLaunch ? ` (${Math.round(performance.now())} ms since the window started)` : "";
    fromLaunch = false;
    timings = [line + launch, ...timings].slice(0, 8);
    console.info(line + launch);
    if (inTauri) invoke("log_timing", { line: line + launch }).catch(() => {});
  }

  /** The pane under a point in the window, for files dropped there. */
  function paneAt(x: number, y: number): string | undefined {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-pane-body], [data-strip]");
    return el?.dataset.paneBody ?? el?.dataset.strip;
  }

  const unlisten: (() => void)[] = [];
  let unloadTimer: ReturnType<typeof setInterval> | undefined;

  onMount(async () => {
    // Ask for the files Expedite was started with at once, alongside the settings and the saved
    // session; when there are any, start loading the reader and PDF.js straight away.
    const launching = launchFiles().catch((err): Opened => ({ files: [], errors: [String(err)] }));
    launching.then((l) => {
      if (l.files.some((f) => f.kind === "pdf")) {
        import("#lib/pdf/PdfView.svelte");
        import("#lib/pdf/pdfjs.ts").then((m) => m.loadPdfjs());
      }
      if (l.files.some((f) => f.kind !== "pdf")) {
        import("#lib/books/BookView.svelte");
        import("#lib/books/foliate.ts").then((m) => m.loadFoliate());
      }
    });
    const session = loadSession().catch(() => null);
    try {
      const [settings, v] = await Promise.all([api.getSettings(), api.appVersion()]);
      version = v;
      applyTheme(readThemeSettings(settings.theme as Record<string, unknown> | undefined));
      initDisplay(settings.display);
      initBookPrefs(settings.books);
      initPagePrefs(settings.pages);
      initPanelWidths(settings.panels);
      initToolColors(settings.pdfTools);
      initUpdates(settings.updates);
    } catch (err) {
      showError(String(err));
    }

    await restore(await session).catch((err) => showError(`Could not restore the open tabs: ${err}`));

    const launched = await launching;
    if (launched.files.length) fromLaunch = true;
    take(launched);

    // In the development browser, ?open=C:/path/to/file.pdf opens files inside the project
    // (Vite serves them at /@fs/). Release builds drop this, because import.meta.env.DEV is false.
    const devOpen = import.meta.env.DEV && !inTauri ? new URLSearchParams(location.search).getAll("open") : [];
    if (devOpen.length) {
      const files: File[] = [];
      for (const path of devOpen) {
        const res = await fetch(`/@fs/${path}`);
        if (res.ok) files.push(new File([await res.blob()], path.split("/").pop() ?? "test.pdf"));
        else showError(`Could not load ${path}: ${res.status}`);
      }
      take(openBrowserFiles(files));
    }

    ready = true;

    if (inTauri) {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      const { listen } = await import("@tauri-apps/api/event");
      unlisten.push(
        await getCurrentWebview().onDragDropEvent(async ({ payload }) => {
          if (payload.type === "enter" || payload.type === "over") dragging = true;
          else if (payload.type === "leave") dragging = false;
          else if (payload.type === "drop") {
            dragging = false;
            const r = window.devicePixelRatio || 1;
            take(await openPaths(payload.paths), paneAt(payload.position.x / r, payload.position.y / r));
          }
        }),
      );
      // Closing the window asks about unsaved annotations first, then saves where each document
      // stands and the layout, which are otherwise saved a moment after they change.
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      unlisten.push(
        await win.onCloseRequested(async (event) => {
          event.preventDefault();
          if (!(await settleAll())) return;
          const saved = Promise.all([flushPositions(), flushSave()]);
          await Promise.race([saved, new Promise((r) => setTimeout(r, 1500))]);
          await win.destroy();
        }),
      );
      // Files opened while Expedite runs: Windows starts a second Expedite, which hands them over.
      unlisten.push(await listen("files-waiting", async () => take(await takeWaitingFiles())));
    }

    unloadTimer = setInterval(() => unloadIdle(UNLOAD_AFTER), 60_000);
  });

  // Presenting fills the screen. It stops if its tab stops being the one shown.
  $effect(() => {
    const on = !!presentation.tabId;
    if (on && !layout.panes.some((p) => p.active === presentation.tabId)) {
      stopPresentation();
      return;
    }
    if (!inTauri) return;
    import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setFullscreen(on).catch(() => {}));
  });

  // Save the layout (debounced) whenever it changes, once the saved one has been restored.
  $effect(() => {
    if (ready) scheduleSave();
  });

  onDestroy(() => {
    unlisten.forEach((fn) => fn());
    clearInterval(unloadTimer);
  });

  function onkeydown(event: KeyboardEvent) {
    altAlone = event.key === "Alt" && !event.repeat;
    if (event.key === "F10" && !event.shiftKey && modal.open === 0) {
      event.preventDefault();
      if (!menuOpen) menuOpening();
      menuOpen = !menuOpen;
      return;
    }
    if (event.key === "Escape" && presentation.tabId && modal.open === 0) {
      event.preventDefault();
      stopPresentation();
      return;
    }
    const ctrl = event.ctrlKey || event.metaKey;
    if (!ctrl || modal.open > 0) return;
    const key = event.key.toLowerCase();
    const handled = () => event.preventDefault();

    if (event.altKey && ["1", "2", "3"].includes(key)) {
      handled();
      focusPane(Number(key) - 1);
    } else if (event.altKey) {
      return;
    } else if (key === "l") {
      handled();
      togglePresentation();
    } else if (key === ",") {
      handled();
      openSettings();
    } else if (key === "o") {
      handled();
      open();
    } else if (key === "t" && event.shiftKey) {
      handled();
      reopenClosed();
    } else if (key === "t") {
      handled();
      newTab();
    } else if (key === "w" || key === "f4") {
      handled();
      const tab = activeTab();
      if (tab) requestCloseTab(tab.id);
    } else if (key === "tab") {
      handled();
      cycleTab(event.shiftKey ? -1 : 1);
    } else if (key === "pagedown" || key === "pageup") {
      handled();
      cycleTab(key === "pagedown" ? 1 : -1);
    } else if (/^[1-9]$/.test(key) && !event.shiftKey) {
      handled();
      selectTab(Number(key));
    } else if (key === "\\") {
      handled();
      split();
    } else if (key === "d" && event.shiftKey) {
      handled();
      showTimings = !showTimings;
    }
  }

  // In the development browser, files can be dropped too.
  function ondragover(event: DragEvent) {
    if (inTauri) return;
    event.preventDefault();
    dragging = true;
  }

  function ondrop(event: DragEvent) {
    if (inTauri) return;
    event.preventDefault();
    dragging = false;
    if (event.dataTransfer?.files.length) take(openBrowserFiles(event.dataTransfer.files), paneAt(event.clientX, event.clientY));
  }
</script>

<!-- The browser's own right-click menu (Back, Reload, Save as…) never shows; parts of the app
     open their own (ContextMenu). Text fields keep theirs, for Cut, Copy and Paste. -->
<svelte:window
  {onkeydown}
  {onkeyup}
  oncontextmenu={(e) => {
    if (!e.defaultPrevented && !isEditable(e.target)) e.preventDefault();
  }}
/>

<div class="app" class:presenting={!!presentation.tabId}>
  <TitleBar {title} {menu} bind:menuOpen onMenuOpening={menuOpening} />

  <main inert={modal.open > 0} {ondragover} ondragleave={() => (dragging = false)} {ondrop}>
    <Workspace
      onOpen={(paneId) => open(paneId)}
      onOpenPath={async (path, paneId) => take(await openPaths([path]), paneId)}
      onError={showError}
      onFirstPage={firstPage}
    />

    {#if dragging}<div class="drop" aria-hidden="true">Drop to open</div>{/if}

    {#if error}
      <div class="error" role="alert">
        <Icon name="alert" size={14} />
        <span>{error}</span>
        <button class="icon-btn" aria-label="Dismiss" onclick={() => (error = "")}><Icon name="x" size={12} /></button>
      </div>
    {/if}

    {#if (updates.status === "available" && updates.dismissed !== updates.version) || updates.status === "downloading"}
      <div class="update" role="status">
        {#if updates.status === "downloading"}
          <span>Downloading Expedite {updates.version}… {Math.round(updates.progress * 100)}%. Expedite restarts when it is ready.</span>
        {:else}
          <span class="update-text">
            <strong>Expedite {updates.version} is available.</strong>
            {#if updates.notes}<span class="muted">{updates.notes}</span>{/if}
          </span>
          <button class="btn" onclick={() => (updates.dismissed = updates.version)}>Later</button>
          <button class="btn primary" onclick={installUpdate}>Update and restart</button>
        {/if}
      </div>
    {/if}

    {#if notices.current}
      <div class="notice" role="status"><Icon name="check" size={14} /> {notices.current}</div>
    {/if}

    {#if showTimings}
      <div class="timings" role="status">
        <strong>Timings</strong>
        {#each timings as t, i (i)}<div>{t}</div>{:else}<div class="muted">Open a document.</div>{/each}
        <div class="muted">{layout.panes.reduce((n, p) => n + p.tabs.filter((t) => t.loaded).length, 0)} tabs loaded</div>
      </div>
    {/if}
  </main>

  <ContextMenu />
  {#if modal.open > 0}<div class="modal-backdrop"></div>{/if}
  {#if showSettings}
    <AppSettings {version} initialPage={settingsPage} onClose={() => (showSettings = false)} onError={showError} />
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  /* Presenting: the document alone. */
  .presenting > :global(.titlebar) {
    display: none;
  }

  main {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  .drop {
    position: absolute;
    inset: 8px;
    z-index: 40;
    display: grid;
    place-items: center;
    border: 2px dashed var(--accent);
    border-radius: 10px;
    background: color-mix(in srgb, var(--bg) 80%, transparent);
    color: var(--accent);
    font-size: 16px;
    font-weight: 600;
    pointer-events: none;
  }

  .error {
    position: absolute;
    bottom: 16px;
    left: 50%;
    translate: -50% 0;
    z-index: 30;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 32px);
    padding: 6px 6px 6px 12px;
    border: 1px solid var(--danger);
    border-radius: var(--radius);
    background: var(--raised);
    color: var(--danger);
    box-shadow: var(--shadow);
    white-space: pre-line;
  }

  .update {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 35;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(520px, calc(100% - 24px));
    padding: 10px 12px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow);
  }

  .update-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .update-text .muted {
    overflow: hidden;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .notice {
    position: absolute;
    bottom: 16px;
    left: 50%;
    translate: -50% 0;
    z-index: 30;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 32px);
    padding: 7px 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow);
    color: var(--fg);
    pointer-events: none;
  }

  .timings {
    position: absolute;
    right: 12px;
    bottom: 12px;
    z-index: 30;
    max-width: 460px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
</style>
