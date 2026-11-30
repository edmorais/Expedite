<script lang="ts">
  // What a new tab shows. Recent files join it in M4.
  import Icon from "#lib/components/Icon.svelte";
  import Mark from "#lib/components/Mark.svelte";

  let { onOpen }: { onOpen: () => void } = $props();
</script>

<div class="start">
  <Mark size={64} />
  <h1>Expedite</h1>
  <p class="muted">Open a PDF or an e-book, or drop one here.</p>
  <button class="btn primary" onclick={onOpen}><Icon name="folder-open" size={14} /> Open file…</button>
  <p class="muted keys">Ctrl+O to open · Ctrl+T for a new tab · Ctrl+\ to split</p>
</div>

<style>
  .start {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 100%;
    padding: 16px;
    text-align: center;
  }

  h1 {
    margin: 8px 0 0;
    font-size: 26px;
  }

  p {
    margin: 0 0 12px;
  }

  .keys {
    margin-top: 6px;
    font-size: 12px;
  }
</style>
