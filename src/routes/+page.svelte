<script lang="ts">
  // The main window: the title bar and one document, or the start page. Tabs and panes come in M2.
  import { onDestroy, onMount } from "svelte";
  import { api, inTauri } from "$lib/api";
  import { invoke } from "@tauri-apps/api/core";
  import { applyTheme, readThemeSettings } from "$lib/theme.svelte";
  import { initDisplay } from "$lib/display.svelte";
  import { modal } from "$lib/modal.svelte";
  import { launchFiles, openBrowserFiles, openPaths, pickFiles, type DocFile, type Opened } from "$lib/documents";
  import TitleBar from "$lib/components/TitleBar.svelte";
  import AppSettings from "$lib/components/AppSettings.svelte";
  import Mark from "$lib/components/Mark.svelte";
  import Icon from "$lib/components/Icon.svelte";

  let version = $state("");
  let showSettings = $state(false);
  let error = $state("");
  let current: DocFile | null = $state(null);
  let dragging = $state(false);

  // Timings, for checking the speed targets in docs/PLAN.md. Ctrl+Shift+D shows them.
  let showTimings = $state(false);
  let timings: string[] = $state([]);
  let fromLaunch = false;

  // The reader loads only when a document opens, so the window shows without it.
  const PdfView = () => import("$lib/pdf/PdfView.svelte");

  function showError(message: string) {
    error = message;
  }

  function take(opened: Opened) {
    if (opened.errors.length) showError(opened.errors.join("\n"));
    const pdf = opened.files.find((f) => f.kind === "pdf");
    if (pdf) current = pdf;
    else if (opened.files.length) showError("E-books open in a later version of Expedite. For now, open a PDF.");
  }

  async function open() {
    try {
      take(await pickFiles());
    } catch (err) {
      showError(String(err));
    }
  }

  function firstPage(ms: number) {
    const line = `${current?.name}: first page in ${Math.round(ms)} ms`;
    const launch = fromLaunch ? ` (${Math.round(performance.now())} ms since the window started)` : "";
    fromLaunch = false;
    timings = [line + launch, ...timings].slice(0, 8);
    console.info(line + launch);
    if (inTauri) invoke("log_timing", { line: line + launch }).catch(() => {});
  }

  let unlistenDrop: (() => void) | undefined;

  onMount(async () => {
    // Ask for the files Expedite was started with at once, alongside the settings; and when
    // there are any, start loading the reader and PDF.js while the rest gets ready.
    const launching = launchFiles().catch((err): Opened => ({ files: [], errors: [String(err)] }));
    launching.then((l) => {
      if (l.files.some((f) => f.kind === "pdf")) {
        PdfView();
        import("$lib/pdf/pdfjs").then((m) => m.loadPdfjs());
      }
    });
    try {
      const [settings, v] = await Promise.all([api.getSettings(), api.appVersion()]);
      version = v;
      applyTheme(readThemeSettings(settings.theme as Record<string, unknown> | undefined));
      initDisplay(settings.display);
    } catch (err) {
      showError(String(err));
    }

    // In the development browser, ?open=C:/path/to/file.pdf opens a file inside the project
    // (Vite serves it at /@fs/). Release builds drop this, because import.meta.env.DEV is false.
    const devOpen = import.meta.env.DEV && !inTauri && new URLSearchParams(location.search).get("open");
    if (devOpen) {
      const res = await fetch(`/@fs/${devOpen}`);
      if (res.ok) take(openBrowserFiles([new File([await res.blob()], devOpen.split("/").pop() ?? "test.pdf")]));
      else showError(`Could not load ${devOpen}: ${res.status}`);
    }

    const launched = await launching;
    if (launched.files.length) fromLaunch = true;
    take(launched);

    if (inTauri) {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      unlistenDrop = await getCurrentWebview().onDragDropEvent(async ({ payload }) => {
        if (payload.type === "enter") dragging = true;
        else if (payload.type === "leave") dragging = false;
        else if (payload.type === "drop") {
          dragging = false;
          take(await openPaths(payload.paths));
        }
      });
    }
  });

  onDestroy(() => unlistenDrop?.());

  function onkeydown(event: KeyboardEvent) {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key === ",") {
      event.preventDefault();
      showSettings = true;
    } else if (ctrl && event.key.toLowerCase() === "o") {
      event.preventDefault();
      open();
    } else if (ctrl && event.key.toLowerCase() === "w" && current) {
      event.preventDefault();
      current = null;
    } else if (ctrl && event.shiftKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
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
    if (event.dataTransfer?.files.length) take(openBrowserFiles(event.dataTransfer.files));
  }
</script>

<svelte:window {onkeydown} />

<div class="app">
  <TitleBar title={current?.name ?? ""} onOpen={open} onSettings={() => (showSettings = true)} />

  <main inert={modal.open > 0} {ondragover} ondragleave={() => (dragging = false)} {ondrop}>
    {#if current}
      {#key current.key}
        {#await PdfView() then { default: View }}
          <View file={current} onError={showError} onFirstPage={firstPage} />
        {/await}
      {/key}
    {:else}
      <div class="start">
        <Mark size={72} />
        <h1>Expedite</h1>
        <p class="muted">Open a PDF, or drop one here.</p>
        <button class="btn primary" onclick={open}><Icon name="folder-open" size={14} /> Open file…</button>
        <p class="muted hint">Ctrl+O</p>
      </div>
    {/if}

    {#if dragging}<div class="drop" aria-hidden="true">Drop to open</div>{/if}

    {#if error}
      <div class="error" role="alert">
        <Icon name="alert" size={14} />
        <span>{error}</span>
        <button class="icon-btn" aria-label="Dismiss" onclick={() => (error = "")}><Icon name="x" size={12} /></button>
      </div>
    {/if}

    {#if showTimings}
      <div class="timings" role="status">
        <strong>Timings</strong>
        {#each timings as t, i (i)}<div>{t}</div>{:else}<div class="muted">Open a document.</div>{/each}
      </div>
    {/if}
  </main>

  {#if modal.open > 0}<div class="modal-backdrop"></div>{/if}
  {#if showSettings}
    <AppSettings {version} onClose={() => (showSettings = false)} onError={showError} />
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  main {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  .start {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 100%;
    text-align: center;
  }

  h1 {
    margin: 10px 0 0;
    font-size: 28px;
  }

  p {
    margin: 0 0 14px;
  }

  .hint {
    margin-top: 2px;
    font-size: 12px;
  }

  .drop {
    position: absolute;
    inset: 8px;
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
