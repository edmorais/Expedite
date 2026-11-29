<script lang="ts">
  // Expedite's mark: an open book leaning forward, with speed lines. It takes the theme's
  // accent color, so it follows the color theme.
  let { size = 18 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
  <g stroke="var(--accent)" stroke-width="4.5" stroke-linecap="round" opacity="0.55">
    <path d="M5 23h9M2 32h10M5 41h9" />
  </g>
  <g transform="skewX(-10) translate(6 0)" fill="var(--accent)" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round">
    <path d="M20 17q10-4 19 1.5v31q-9-5.5-19-1.5z" />
    <path d="M41 18.5q9-5.5 19-1.5v31q-10-4-19 1.5z" />
  </g>
</svg>
