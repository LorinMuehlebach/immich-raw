<script lang="ts">
  // RGB histogram of the rendered preview, with Lightroom's clipping triangles (inside Scopes).
  import type { Histogram } from '@immich-raw/pipeline';

  let { histogram, clipping, onToggleClipping }: { histogram: Histogram | null; clipping: boolean; onToggleClipping: () => void } = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  const W = 256;
  const H = 96;

  // As Lightroom: a triangle's colour says which channels clip (grey: none, white: all three).
  // The clipping overlay being on (J) shows as a pressed button around it, never as a colour.
  const clip = $derived.by(() => {
    if (!histogram || !histogram.total) return { lo: [false, false, false], hi: [false, false, false] };
    const lim = histogram.total * 0.0002;
    const at = (bin: number) => [histogram.r[bin]! > lim, histogram.g[bin]! > lim, histogram.b[bin]! > lim];
    return { lo: at(0), hi: at(255) };
  });
  /** The clipped channels' colour, white when all three clip, grey when none. */
  const colour = ([r, g, b]: boolean[]) => (!r && !g && !b ? '#4a4a4a' : `rgb(${r ? 255 : 70}, ${g ? 255 : 70}, ${b ? 255 : 70})`);

  $effect(() => {
    const h = histogram;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (!h || !h.total) return;
    // Scale by a high percentile of the inner bins so one spike doesn't flatten everything.
    const inner: number[] = [];
    for (let i = 2; i < 254; i++) inner.push(h.r[i]!, h.g[i]!, h.b[i]!);
    inner.sort((a, b) => a - b);
    const peak = Math.max(1, inner[Math.floor(inner.length * 0.995)]!);
    ctx.globalCompositeOperation = 'lighter';
    const channels: [Uint32Array, string][] = [
      [h.r, 'rgba(220,60,60,0.75)'],
      [h.g, 'rgba(60,200,80,0.75)'],
      [h.b, 'rgba(70,110,235,0.8)'],
    ];
    for (const [data, color] of channels) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) ctx.lineTo(i, H - Math.min(1, data[i]! / peak) * (H - 4));
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  });
</script>

<div class="hist">
  <canvas bind:this={canvas} width={W} height={H} aria-label="Histogram"></canvas>
  {#each [['lo', 'shadow'], ['hi', 'highlight']] as [end, what] (end)}
    {@const channels = end === 'lo' ? clip.lo : clip.hi}
    <button
      class="tri {end}"
      class:on={clipping}
      aria-pressed={clipping}
      title="{clipping ? 'Hide' : 'Show'} clipping (J){channels.some(Boolean) ? `: ${what}s clip` : ''}"
      aria-label="Show {what} clipping"
      onclick={onToggleClipping}
    >
      <svg width="16" height="16" viewBox="0 0 16 16">
        <polygon points={end === 'lo' ? '1,1 13,1 1,13' : '15,1 3,1 15,13'} fill={colour(channels)} />
      </svg>
    </button>
  {/each}
</div>

<style>
  .hist {
    position: relative;
  }
  canvas {
    width: 100%;
    height: 96px;
    display: block;
  }
  .tri {
    position: absolute;
    top: 0;
    display: flex;
    padding: 2px;
    background: none;
    border: none;
    border-radius: 0;
    line-height: 0;
  }
  .tri.lo {
    left: 0;
  }
  .tri.hi {
    right: 0;
  }
  .tri:hover {
    background: rgba(255, 255, 255, 0.1);
  }
  .tri.on {
    background: rgba(106, 165, 255, 0.3);
    box-shadow: inset 0 0 0 1px var(--accent);
    border-radius: 3px;
  }
</style>
