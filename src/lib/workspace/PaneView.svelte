<script lang="ts">
  // One pane: its tab strip and its tabs' views. Only the shown tab is visible; other tabs that
  // were shown stay loaded (so switching back is instant) until they are unloaded for being
  // hidden a long time. Tabs never shown yet load when first shown.
  import Icon from "#lib/components/Icon.svelte";
  import type { DocFile } from "#lib/documents.ts";
  import { MAX_PANES, split, closeTab, findTab, layout, presentation, registerDriver, registerSaver, setModified, setPanels, setPosition, type Pane } from "#lib/layout.svelte.ts";
  import { notify } from "#lib/notices.svelte.ts";
  import { needsCover, saveCover, setDocumentInfo } from "#lib/history.svelte.ts";
  import type { LoadedInfo } from "./loaded.ts";
  import TabStrip from "./TabStrip.svelte";
  import StartPage from "./StartPage.svelte";
  import { drag } from "./drag.svelte";

  let {
    pane,
    onOpen,
    onOpenPath,
    onError,
    onFirstPage,
  }: {
    pane: Pane;
    onOpen: (paneId: string) => void;
    /** Opens a file from the history in this pane. */
    onOpenPath: (path: string, paneId: string) => void;
    onError: (message: string) => void;
    onFirstPage: (file: DocFile, ms: number) => void;
  } = $props();

  const PdfView = () => import("#lib/pdf/PdfView.svelte");
  const BookView = () => import("#lib/books/BookView.svelte");

  let focused = $derived(layout.focus === pane.id);

  /** Keeps the title, author and cover in the history, after the first page is up. */
  function loaded(tabId: string, info: LoadedInfo) {
    setTimeout(async () => {
      const id = findTab(tabId)?.docId;
      if (id == null) return;
      try {
        await setDocumentInfo(id, info.title, info.author);
        if (!(await needsCover(id))) return;
        const cover = await info.cover();
        if (cover) await saveCover(id, cover);
      } catch (err) {
        console.warn("Could not keep this document's cover", err);
      }
    }, 800);
  }
  let target = $derived(drag.target && drag.target.pane === pane.id && !("index" in drag.target) ? drag.target : null);
</script>

<section class="pane" aria-label="Pane" onpointerdowncapture={() => (layout.focus = pane.id)} onwheelcapture={() => (layout.focus = pane.id)} onfocusincapture={() => (layout.focus = pane.id)}>
  {#if !presentation.tabId}<TabStrip {pane} {focused} />{/if}
  <div class="body" data-pane-body={pane.id}>
    {#each pane.tabs as tab (tab.id)}
      {@const shown = tab.id === pane.active}
      {#if shown || tab.loaded}
        <div class="view" class:hidden={!shown} role="tabpanel">
          {#if tab.kind === "start"}
            <StartPage
              onOpen={() => onOpen(pane.id)}
              onOpenPath={(path) => onOpenPath(path, pane.id)}
              onOpenPathBeside={layout.panes.length < MAX_PANES
                ? (path) => {
                    const beside = split(pane.id, 1);
                    if (beside) onOpenPath(path, beside.id);
                  }
                : undefined}
              visible={shown}
            />
          {:else if tab.missing || !tab.file}
            <div class="message">
              <Icon name="alert" size={20} />
              <p>Expedite cannot find this file any more:</p>
              <p class="path">{tab.path}</p>
              <button class="btn" onclick={() => closeTab(tab.id)}>Close tab</button>
            </div>
          {:else if tab.kind === "pdf"}
            {#await PdfView() then { default: View }}
              <View
                file={tab.file}
                visible={shown}
                active={shown && focused}
                initial={tab.position}
                onPosition={(p) => setPosition(tab.id, p)}
                onModified={(m) => setModified(tab.id, m)}
                onLoaded={(info) => loaded(tab.id, info)}
                onSaver={(saver) => registerSaver(tab.id, saver)}
                onDriver={(driver) => registerDriver(tab.id, driver)}
                presenting={presentation.tabId === tab.id}
                panels={tab.panels}
                onPanels={(p) => setPanels(tab.id, p)}
                onNotice={notify}
                {onError}
                onFirstPage={(ms) => onFirstPage(tab.file!, ms)}
              />
            {/await}
          {:else}
            {#await BookView() then { default: View }}
              <View
                file={tab.file}
                visible={shown}
                active={shown && focused}
                initial={tab.position}
                onPosition={(p) => setPosition(tab.id, p)}
                {onError}
                onFirstPage={(ms) => onFirstPage(tab.file!, ms)}
                onFocus={() => (layout.focus = pane.id)}
                docId={tab.docId}
                presenting={presentation.tabId === tab.id}
                panels={tab.panels}
                onPanels={(p) => setPanels(tab.id, p)}
                onDriver={(driver) => registerDriver(tab.id, driver)}
                onSaver={(saver) => registerSaver(tab.id, saver)}
                onLoaded={(info) => loaded(tab.id, info)}
              />
            {/await}
          {/if}
        </div>
      {/if}
    {/each}

    {#if target}
      <div
        class="drop-zone"
        class:left={"side" in target && target.side === 0}
        class:right={"side" in target && target.side === 1}
        aria-hidden="true"
      ></div>
    {/if}
  </div>
</section>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
  }

  .body {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  .view {
    position: absolute;
    inset: 0;
  }

  /* Hidden views keep their place but are not drawn. */
  .view.hidden {
    visibility: hidden;
    content-visibility: hidden;
  }

  .message {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 100%;
    padding: 16px;
    text-align: center;
  }

  .message p {
    margin: 0;
  }

  .path {
    color: var(--muted);
    font-size: 12px;
    word-break: break-all;
    margin-bottom: 8px !important;
  }

  .drop-zone {
    position: absolute;
    inset: 6px;
    z-index: 25;
    border: 2px solid var(--accent);
    border-radius: 8px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    pointer-events: none;
  }

  .drop-zone.left {
    right: 50%;
  }

  .drop-zone.right {
    left: 50%;
  }
</style>
