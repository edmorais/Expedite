<script lang="ts">
  // Expedite's mark: a stack of books leaning forward, with speed lines, in Billy's colors.
  // Drawn by scripts/make-icons.mjs, like the app icon. `size` is its height.
  let { size = 18 }: { size?: number } = $props();
</script>

<img src="/expedite-mark.svg" alt="" height={size} style:height="{size}px" style:width="auto" draggable="false" />

<style>
  img {
    display: block;
    flex: none;
  }
</style>
