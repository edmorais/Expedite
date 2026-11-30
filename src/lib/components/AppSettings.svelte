<script lang="ts" module>
  // The section last shown, so the dialog opens where it was left during this session.
  let lastPage = "appearance";
</script>

<script lang="ts">
  // App-wide settings. Changes apply at once.
  import { untrack } from "svelte";
  import { openDialog } from "#lib/modal.svelte.ts";
  import { api, inTauri } from "#lib/api.ts";
  import {
    applyTheme,
    cleanFontName,
    colorThemes,
    currentSettings,
    customTypeTheme,
    fontInstalled,
    theme,
    typeThemes,
    type Appearance,
    type ThemeSettings,
  } from "#lib/theme.svelte.ts";
  import { display, setTextSize, textSizes } from "#lib/display.svelte.ts";
  import { pagePrefs, setPagePrefs, type BookPage, type DarkPdf } from "#lib/pages.svelte.ts";
  import { fileTypes, openDefaultApps, setFileType, type FileType } from "#lib/filetypes.ts";
  import { checkForUpdates, installUpdate, setAutoUpdates, updates } from "#lib/updates.svelte.ts";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import Icon from "./Icon.svelte";
  import Mark from "./Mark.svelte";
  import SideNav, { type NavPage } from "./SideNav.svelte";

  let {
    version,
    initialPage,
    onClose,
    onError,
  }: { version: string; initialPage?: string; onClose: () => void; onError: (message: string) => void } = $props();

  const REPO = "https://github.com/edmorais/Expedite";
  const open = (url: string) =>
    inTauri ? openUrl(url).catch((err) => onError(String(err))) : window.open(url, "_blank");

  let dialog: HTMLDialogElement;

  const pages: NavPage[] = [
    { id: "appearance", label: "Appearance", icon: "palette" },
    { id: "reading", label: "Reading", icon: "book" },
    { id: "files", label: "File types", icon: "file" },
    { id: "updates", label: "Updates", icon: "sync" },
    { id: "about", label: "About", icon: "info" },
  ];
  let page = $state(untrack(() => initialPage) ?? lastPage);
  $effect(() => {
    lastPage = page;
  });

  $effect(() => openDialog(dialog));

  // Saves run one after another, so quick changes are stored in the order they were made.
  let saving: Promise<unknown> = Promise.resolve();

  function choose(change: Partial<ThemeSettings>) {
    const settings: ThemeSettings = { ...currentSettings(), ...change };
    applyTheme(settings);
    saving = saving.then(() => api.setSetting("theme", settings)).catch((err) => onError(String(err)));
  }

  // The custom font: typed by the user, applied after a short pause in typing.
  let customName = $state(theme.customFont);
  let customTimer: ReturnType<typeof setTimeout> | undefined;
  let custom = $derived(customTypeTheme(customName));
  let installed = $derived(fontInstalled(customName));

  function typeCustom(value: string) {
    customName = value;
    clearTimeout(customTimer);
    customTimer = setTimeout(() => choose({ typeTheme: "custom", customFont: cleanFontName(value) }), 400);
  }

  const darkPdfOptions: { id: DarkPdf; label: string; hint: string }[] = [
    { id: "theme", label: "Theme colors", hint: "Text and background in the theme's colors. Images keep theirs." },
    { id: "invert", label: "Invert", hint: "Light text on dark pages. Images invert too." },
    { id: "original", label: "Original", hint: "Pages keep their own colors." },
  ];

  // File types: read from Windows when the section shows.
  let types: FileType[] = $state([]);
  let typesError = $state("");
  $effect(() => {
    if (page !== "files" || !inTauri) return;
    fileTypes().then((t) => (types = t)).catch((err) => (typesError = String(err)));
  });

  async function toggleType(kind: string, on: boolean) {
    typesError = "";
    try {
      types = await setFileType(kind, on);
    } catch (err) {
      typesError = String(err);
      types = await fileTypes().catch(() => types);
    }
  }

  const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  const bookPageOptions: { id: BookPage; label: string }[] = [
    { id: "theme", label: "Theme colors" },
    { id: "white", label: "White" },
    { id: "sepia", label: "Sepia" },
  ];

  const appearances: { id: Appearance; label: string }[] = [
    { id: "system", label: "Follow Windows" },
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
  ];
</script>

<dialog bind:this={dialog} onclose={onClose} aria-labelledby="app-settings-title">
  <header>
    <h2 id="app-settings-title">Settings</h2>
    <button class="icon-btn" aria-label="Close" onclick={() => dialog.close()}><Icon name="x" /></button>
  </header>

  <div class="layout">
    <SideNav {pages} bind:current={page} label="Settings sections" />
    <div class="body" role="tabpanel" id="panel-{page}" aria-labelledby="tab-{page}" tabindex="-1">
      {#if page === "appearance"}
        <div class="row">
          <section>
            <h3>Mode</h3>
            <div class="segmented" role="radiogroup" aria-label="Mode">
              {#each appearances as option (option.id)}
                <button
                  role="radio"
                  aria-checked={theme.appearance === option.id}
                  class:on={theme.appearance === option.id}
                  onclick={() => choose({ appearance: option.id })}
                >
                  {option.label}
                </button>
              {/each}
            </div>
          </section>

          <section>
            <h3>Text size</h3>
            <div class="segmented" role="radiogroup" aria-label="Text size">
              {#each textSizes as size (size.value)}
                <button
                  role="radio"
                  aria-checked={display.textSize === size.value}
                  class:on={display.textSize === size.value}
                  onclick={() => setTextSize(size.value)}
                >
                  {size.label}
                </button>
              {/each}
            </div>
            <p class="hint">Makes Expedite's toolbars, tabs and menus larger or smaller.</p>
          </section>
        </div>

        <section>
          <h3>Colors</h3>
          <div class="cards" role="radiogroup" aria-label="Color theme">
            {#each colorThemes as option (option.id)}
              {@const p = option[theme.mode]}
              <button
                class="card"
                role="radio"
                aria-checked={theme.colorTheme === option.id}
                class:on={theme.colorTheme === option.id}
                title={option.description}
                onclick={() => choose({ colorTheme: option.id })}
              >
                <!-- A tiny window: a tab strip over two panes, one with its tab selected. -->
                <span class="swatch" style:background={p.panel} style:border-color={p.line}>
                  <span class="tabs">
                    <span class="tab" style:background={p.bg}><span class="dot" style:background={p.accent}></span></span>
                    <span class="tab" style:background={p.bg}></span>
                  </span>
                  <span class="panes" style:background={p.line}>
                    <span class="pane" style:background={p.bg}>
                      <span class="page" style:background={p.raised} style:border-color={p.line}>
                        <span class="line" style:background={p.fg}></span>
                        <span class="line short" style:background={p.muted}></span>
                      </span>
                    </span>
                    <span class="pane" style:background={p.bg}>
                      <span class="page" style:background={p.raised} style:border-color={p.line}>
                        <span class="line" style:background={p.accent}></span>
                        <span class="line short" style:background={p.muted}></span>
                      </span>
                    </span>
                  </span>
                </span>
                <span class="label">{option.name}</span>
              </button>
            {/each}
          </div>
        </section>

        <section>
          <h3>Type</h3>
          <div class="cards" role="radiogroup" aria-label="Type theme">
            {#each typeThemes as option (option.id)}
              <button
                class="card"
                role="radio"
                aria-checked={theme.typeTheme === option.id}
                class:on={theme.typeTheme === option.id}
                onclick={() => choose({ typeTheme: option.id })}
              >
                <span class="specimen">
                  <span class="big" style:font-family={option.display}>Expedite</span>
                  <span class="small" style:font-family={option.ui}>The quick brown fox reads 1,234 pages.</span>
                </span>
                <span class="label">{option.name}</span>
                <span class="desc">{option.description}</span>
              </button>
            {/each}
            <div
              class="card custom"
              role="radio"
              tabindex="0"
              aria-checked={theme.typeTheme === "custom"}
              class:on={theme.typeTheme === "custom"}
              onclick={() => choose({ typeTheme: "custom", customFont: cleanFontName(customName) })}
              onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") choose({ typeTheme: "custom", customFont: cleanFontName(customName) });
              }}
            >
              <span class="specimen">
                <span class="big" style:font-family={custom.display}>Expedite</span>
                <span class="small" style:font-family={custom.ui}>The quick brown fox reads 1,234 pages.</span>
              </span>
              <span class="label">Custom</span>
              <input
                class="field"
                placeholder="Font name, e.g. Georgia"
                aria-label="Custom font name"
                spellcheck="false"
                value={customName}
                oninput={(e) => typeCustom(e.currentTarget.value)}
                onclick={(e) => e.stopPropagation()}
              />
              <span class="desc" class:warn={customName.trim() !== "" && !installed}>
                {#if customName.trim() === ""}
                  Any font on this computer
                {:else if installed}
                  Installed on this computer
                {:else}
                  Not found; Segoe UI is used instead
                {/if}
              </span>
            </div>
          </div>
        </section>
      {:else if page === "reading"}
        <section>
          <h3>PDF pages in dark mode</h3>
          <div class="segmented" role="radiogroup" aria-label="PDF pages in dark mode">
            {#each darkPdfOptions as o (o.id)}
              <button role="radio" aria-checked={pagePrefs.darkPdf === o.id} class:on={pagePrefs.darkPdf === o.id} onclick={() => setPagePrefs({ darkPdf: o.id })}>
                {o.label}
              </button>
            {/each}
          </div>
          <p class="hint">{darkPdfOptions.find((o) => o.id === pagePrefs.darkPdf)?.hint} In light mode, PDF pages always keep their own colors.</p>
        </section>
        {#each [{ key: "lightBook", title: "Book pages in light mode" }, { key: "darkBook", title: "Book pages in dark mode" }] as const as row (row.key)}
          <section>
            <h3>{row.title}</h3>
            <div class="segmented" role="radiogroup" aria-label={row.title}>
              {#each bookPageOptions as o (o.id)}
                <button role="radio" aria-checked={pagePrefs[row.key] === o.id} class:on={pagePrefs[row.key] === o.id} onclick={() => setPagePrefs({ [row.key]: o.id })}>
                  {o.label}
                </button>
              {/each}
            </div>
          </section>
        {/each}
        <p class="hint note">White and sepia pages stay light in dark mode, for reading on paper-like pages at night. Fonts, spacing and columns are in each book's text menu.</p>
      {:else if page === "files"}
        <section>
          <h3>Open with Expedite</h3>
          {#if !inTauri}
            <p class="hint">File types are set in the Expedite app.</p>
          {:else}
            <div class="types">
              {#each types as t (t.kind)}
                <label class="check">
                  <input type="checkbox" checked={t.registered} onchange={(e) => toggleType(t.kind, e.currentTarget.checked)} />
                  <span>{t.label}</span>
                  <span class="muted ext">.{t.kind}</span>
                </label>
              {/each}
            </div>
            {#if typesError}<p class="hint warn">{typesError}</p>{/if}
            <p class="hint">
              Checked types list Expedite in File Explorer's "Open with" menu. Expedite never takes a type over:
              Windows asks you, or you choose below.
            </p>
          {/if}
        </section>
        <section>
          <h3>Default app</h3>
          <button class="btn" disabled={!inTauri} onclick={() => openDefaultApps().catch((err) => onError(String(err)))}>
            <Icon name="external" size={14} /> Make Expedite the default…
          </button>
          <p class="hint">Opens Windows' Default apps page for Expedite, where you choose the types it opens with a double-click.</p>
        </section>
      {:else if page === "updates"}
        <section>
          <h3>Updates</h3>
          <label class="check">
            <input type="checkbox" checked={updates.auto} onchange={(e) => setAutoUpdates(e.currentTarget.checked)} />
            Check for updates automatically, once a day
          </label>
          <div class="update-row">
            <button class="btn" onclick={checkForUpdates} disabled={!inTauri || updates.status === "checking" || updates.status === "downloading"}>
              <Icon name="sync" size={14} /> Check now
            </button>
            <span class="hint inline" role="status">
              {#if updates.status === "checking"}
                Checking…
              {:else if updates.status === "none"}
                Expedite {version} is the latest version.
              {:else if updates.status === "available"}
                Expedite {updates.version} is available.
              {:else if updates.status === "downloading"}
                Downloading… {Math.round(updates.progress * 100)}%
              {:else if updates.status === "error"}
                Could not check for updates: {updates.error}
              {:else if updates.lastCheck}
                Last checked {when(updates.lastCheck)}.
              {/if}
            </span>
            {#if updates.status === "available"}
              <button class="btn primary" onclick={installUpdate}>Update and restart</button>
            {/if}
          </div>
          <p class="hint">Updates come from Expedite's releases on GitHub, and are installed only when you choose to.</p>
        </section>
      {:else}
        <section class="about">
          <h3>About</h3>
          <div class="about-row">
            <Mark size={40} />
            <div>
              <div class="display about-name">Expedite {version}</div>
              <div class="hint inline">A fast PDF and EPUB reader. Free software under the MIT License.</div>
              <div class="hint inline">By Eduardo Morais and Claude Opus 5.5</div>
            </div>
          </div>
          <div class="links">
            <button class="link" onclick={() => open(REPO)}>Website</button>
            <button class="link" onclick={() => open(`${REPO}/issues`)}>Report a problem</button>
            <button class="link" onclick={() => open(`${REPO}/blob/main/THIRD-PARTY-NOTICES.md`)}>Third-party software</button>
          </div>
        </section>
      {/if}
    </div>
  </div>

  <footer>
    <button class="btn" onclick={() => dialog.close()}>Done</button>
  </footer>
</dialog>

<style>
  /* The dialog follows the window: it grows and shrinks with it (up to a comfortable width),
     the cards reflow, and only the middle scrolls, so the title and Done stay in view. */
  dialog {
    width: min(1040px, calc(100vw - 64px));
    height: min(720px, calc(100vh - 64px));
    padding: 0;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.3);
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  .layout {
    display: flex;
    flex: 1;
    min-height: 0;
    border-top: 1px solid var(--line);
  }

  .body {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding-top: 16px;
    outline: none;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    column-gap: 12px;
  }

  header,
  footer {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
  }

  footer {
    justify-content: flex-end;
    border-top: 1px solid var(--line);
  }

  h2 {
    margin: 0;
    font-size: 18px;
  }

  h3 {
    margin: 0 0 8px;
    font-size: 13px;
  }

  section {
    padding: 0 20px 18px;
  }

  .hint {
    margin: 6px 0 0;
    color: var(--muted);
    font-size: 12px;
  }

  .hint.note {
    margin: 0 20px 18px;
  }

  .hint.inline {
    margin: 0;
  }

  .about-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .about-name {
    font-size: 15px;
    font-weight: 600;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .check input {
    margin: 0;
    accent-color: var(--accent);
  }

  .types {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px 16px;
  }

  .ext {
    font-size: 12px;
  }

  .hint.warn {
    color: var(--danger);
  }

  .update-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 10px;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 10px;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
  }

  .segmented {
    display: inline-flex;
    padding: 2px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
  }

  .segmented button {
    height: 28px;
    padding: 0 14px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
  }

  .segmented button.on {
    background: var(--accent);
    color: var(--accent-fg);
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
    gap: 10px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    text-align: left;
  }

  .card:hover {
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line));
  }

  .card.on {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .card.custom {
    cursor: pointer;
  }

  .card.custom .field {
    width: 100%;
    margin-top: 4px;
  }

  .label {
    margin-top: 6px;
    font-weight: 600;
  }

  .desc {
    color: var(--muted);
    font-size: 12px;
  }

  .desc.warn {
    color: var(--danger);
  }

  .swatch {
    display: flex;
    flex-direction: column;
    height: 46px;
    overflow: hidden;
    border: 1px solid;
    border-radius: 5px;
  }

  .tabs {
    display: flex;
    gap: 3px;
    height: 9px;
    padding: 2px 4px 0;
  }

  .tab {
    display: flex;
    align-items: center;
    width: 26px;
    padding-left: 3px;
    border-radius: 2px 2px 0 0;
  }

  .dot {
    width: 9px;
    height: 3px;
    border-radius: 2px;
  }

  .panes {
    display: flex;
    flex: 1;
    gap: 1px;
  }

  .pane {
    display: flex;
    flex: 1;
    justify-content: center;
    padding: 4px 0 0;
  }

  .page {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 60%;
    padding: 4px;
    border: 1px solid;
    border-bottom: 0;
    border-radius: 1px 1px 0 0;
  }

  .line {
    height: 3px;
    border-radius: 2px;
  }

  .line.short {
    width: 65%;
    opacity: 0.6;
  }

  .specimen {
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 74px;
    padding: 0 8px;
    border-radius: 5px;
    background: var(--bg);
  }

  .big {
    font-size: 24px;
    font-weight: 600;
    line-height: 1.1;
  }

  .small {
    font-size: 12px;
    color: var(--muted);
  }
</style>
