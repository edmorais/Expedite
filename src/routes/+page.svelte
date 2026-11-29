<script lang="ts">
  // The main window: the title bar and, for now, the start page. Tabs and panes come in M2.
  import { onMount } from "svelte";
  import { api } from "$lib/api";
  import { applyTheme, readThemeSettings } from "$lib/theme.svelte";
  import { initDisplay } from "$lib/display.svelte";
  import { modal } from "$lib/modal.svelte";
  import TitleBar from "$lib/components/TitleBar.svelte";
  import AppSettings from "$lib/components/AppSettings.svelte";
  import Mark from "$lib/components/Mark.svelte";
  import Icon from "$lib/components/Icon.svelte";

  let version = $state("");
  let showSettings = $state(false);
  let error = $state("");

  function showError(message: string) {
    error = message;
  }

  onMount(async () => {
    try {
      const [settings, v] = await Promise.all([api.getSettings(), api.appVersion()]);
      version = v;
      applyTheme(readThemeSettings(settings.theme as Record<string, unknown> | undefined));
      initDisplay(settings.display);
    } catch (err) {
      showError(String(err));
    }
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey && event.key === ",") {
      event.preventDefault();
      showSettings = true;
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="app">
  <TitleBar onSettings={() => (showSettings = true)} />

  <main inert={modal.open > 0}>
    <div class="start">
      <Mark size={72} />
      <h1>Expedite</h1>
      <p class="muted">A fast PDF and EPUB reader.</p>
      <button class="btn" onclick={() => (showSettings = true)}>
        <Icon name="settings" size={14} /> Settings
      </button>
    </div>
    {#if error}
      <div class="error" role="alert">
        <Icon name="alert" size={14} />
        <span>{error}</span>
        <button class="icon-btn" aria-label="Dismiss" onclick={() => (error = "")}><Icon name="x" size={12} /></button>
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
    display: grid;
    place-items: center;
  }

  .start {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }

  h1 {
    margin: 10px 0 0;
    font-size: 28px;
  }

  p {
    margin: 0 0 14px;
  }

  .error {
    position: absolute;
    bottom: 16px;
    left: 50%;
    translate: -50% 0;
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
  }
</style>
