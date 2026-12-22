<script lang="ts">
  // Spot removal (Q): click a spot to heal it; the editor picks a place nearby to take the pixels
  // from (the dashed circle). The click itself is the view's (App.svelte), so that a pan or a pinch
  // adds no spot. Drag a spot or its source to move it, drag the handle on a selected
  // spot's edge to resize it. Delete removes the selected spot. Positions are in the mask frame, so
  // the spots stay on the photo when it is zoomed, cropped or turned.
  import { spotHasSource, type Spot } from '@immich-raw/recipe';
  import { MediaQuery } from 'svelte/reactivity';
  import { editor } from '../state/editor.svelte.ts';

  let { width, height }: { width: number; height: number } = $props();
  let svg: SVGSVGElement;

  type P = [number, number];
  const coarse = new MediaQuery('(pointer: coarse)');
  const hr = $derived(coarse.current ? 10 : 5);
  /** Touch: a spot smaller than this (CSS px) is grabbed this far out. */
  const GRAB = 22;

  /** Mask frame -> CSS pixels on the canvas. */
  function toPx(p: P): P {
    const v = editor.maskToView(p);
    return v ? [v[0] * width, v[1] * height] : [NaN, NaN];
  }

  function pxToMask(p: P): P | null {
    return editor.viewToMask(p[0] / width, p[1] / height);
  }

  function eventPx(e: PointerEvent): P {
    const r = svg.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * width, ((e.clientY - r.top) / r.height) * height];
  }

  interface Shown {
    spot: Spot;
    c: P;
    s: P;
    /** Radius on screen. */
    r: number;
    selected: boolean;
  }

  /** The spots on screen; they move with every render (zoom, pan). */
  const shown = $derived.by((): Shown[] => {
    void editor.viewVersion;
    void (width + height);
    return editor.spots.map((spot) => {
      const c = toPx([spot.x, spot.y]);
      const e = toPx([spot.x + spot.r, spot.y]);
      return { spot, c, s: toPx([spot.sx, spot.sy]), r: Math.hypot(e[0] - c[0], e[1] - c[1]), selected: spot.id === editor.spotSel };
    });
  });

  /** A drag in progress: what is moved, where it started (mask frame), and whether it moved. */
  let drag = $state<{ id: string; part: 'spot' | 'source' | 'size'; start: P; from: Spot; moved: boolean } | null>(null);

  function begin(e: PointerEvent, spot: Spot, part: 'spot' | 'source' | 'size') {
    if (e.button > 0 || editor.readOnly) return;
    e.stopPropagation();
    e.preventDefault();
    editor.spotSel = spot.id;
    const start = pxToMask(eventPx(e));
    if (!start) return;
    drag = { id: spot.id, part, start, from: { ...spot }, moved: false };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  }

  function onMove(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    const p = pxToMask(eventPx(e));
    if (!p) return;
    const dx = p[0] - d.start[0];
    const dy = p[1] - d.start[1];
    d.moved = true;
    const f = d.from;
    if (d.part === 'spot') editor.updateSpot(d.id, { x: f.x + dx, y: f.y + dy }, false, 'Spot Removal: Move Spot');
    else if (d.part === 'source') editor.updateSpot(d.id, { sx: f.sx + dx, sy: f.sy + dy }, false, 'Spot Removal: Move Source');
    // By how much further from the centre the handle went: on touch it sits outside a small spot.
    else editor.updateSpot(d.id, { r: f.r + Math.hypot(p[0] - f.x, p[1] - f.y) - Math.hypot(d.start[0] - f.x, d.start[1] - f.y) }, false, 'Spot Removal: Size');
  }

  function onUp() {
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onUp);
    const d = drag;
    drag = null;
    if (d?.moved) editor.commit();
  }

  /** The size handle's distance from the centre: the edge, or on touch the grab ring of a small spot. */
  const handleAt = (g: Shown) => Math.max(g.r, coarse.current ? GRAB : 0);
  const finite = (g: Shown) => [g.c[0], g.c[1], g.s[0], g.s[1], g.r].every(Number.isFinite);
  const hasSource = (g: Shown) => spotHasSource(g.spot.mode);
  /** Where the line from source to spot leaves the source circle and meets the spot's edge. */
  function link(g: Shown): [P, P] | null {
    const vx = g.c[0] - g.s[0];
    const vy = g.c[1] - g.s[1];
    const len = Math.hypot(vx, vy);
    if (len <= 2 * g.r + 4) return null;
    const ux = vx / len;
    const uy = vy / len;
    return [
      [g.s[0] + ux * g.r, g.s[1] + uy * g.r],
      [g.c[0] - ux * g.r, g.c[1] - uy * g.r],
    ];
  }
</script>

<svg bind:this={svg} {width} {height} class="heal" role="presentation">
  {#each shown as g (g.spot.id)}
    {#if finite(g)}
      {@const l = link(g)}
      <g class="spot" class:selected={g.selected} class:redeye={g.spot.mode === 'redeye'} class:working={editor.fills.status[g.spot.id]?.state === 'working'}>
        {#if (g.selected || drag) && hasSource(g)}
          {#if l}
            <line x1={l[0][0]} y1={l[0][1]} x2={l[1][0]} y2={l[1][1]} class="under" />
            <line x1={l[0][0]} y1={l[0][1]} x2={l[1][0]} y2={l[1][1]} class="link" />
          {/if}
          {#if coarse.current && g.r < GRAB}
            <circle cx={g.s[0]} cy={g.s[1]} r={GRAB} class="grab" role="presentation" onpointerdown={(e) => begin(e, g.spot, 'source')} />
          {/if}
          <circle cx={g.s[0]} cy={g.s[1]} r={g.r} class="under" />
          <circle cx={g.s[0]} cy={g.s[1]} r={g.r} class="source" role="presentation" onpointerdown={(e) => begin(e, g.spot, 'source')} />
        {/if}
        {#if coarse.current && g.r < GRAB}
          <!-- A finger-sized grab area round a small spot. -->
          <circle cx={g.c[0]} cy={g.c[1]} r={GRAB} class="grab" role="presentation" onpointerdown={(e) => begin(e, g.spot, 'spot')} />
        {/if}
        <circle cx={g.c[0]} cy={g.c[1]} r={g.r} class="under" />
        <circle cx={g.c[0]} cy={g.c[1]} r={g.r} class="target" role="presentation" onpointerdown={(e) => begin(e, g.spot, 'spot')} />
        {#if g.selected && g.spot.feather > 0}
          <circle cx={g.c[0]} cy={g.c[1]} r={g.r * (1 - g.spot.feather / 100)} class="feather" />
        {/if}
        {#if g.selected}
          <circle cx={g.c[0] + handleAt(g)} cy={g.c[1]} r={hr} class="size" role="presentation" onpointerdown={(e) => begin(e, g.spot, 'size')} />
        {/if}
      </g>
    {/if}
  {/each}
</svg>

<style>
  .heal {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    cursor: crosshair;
  }
  circle,
  line {
    fill: none;
  }
  .under {
    stroke: rgba(0, 0, 0, 0.55);
    stroke-width: 3;
    pointer-events: none;
  }
  .target {
    stroke: rgba(255, 255, 255, 0.75);
    stroke-width: 1.4;
    fill: rgba(255, 255, 255, 0.001);
    pointer-events: all;
    cursor: move;
  }
  .spot.selected .target {
    stroke: #fff;
    stroke-width: 2;
  }
  .source {
    stroke: #ffd84a;
    stroke-width: 1.4;
    stroke-dasharray: 5 4;
    fill: rgba(255, 255, 255, 0.001);
    pointer-events: all;
    cursor: move;
  }
  .link {
    stroke: #ffd84a;
    stroke-width: 1.2;
    pointer-events: none;
  }
  .spot.redeye .target {
    stroke: rgba(255, 140, 140, 0.85);
  }
  .spot.redeye.selected .target {
    stroke: #ff9a9a;
  }
  .spot.working .target {
    stroke-dasharray: 3 3;
    animation: march 0.8s linear infinite;
  }
  @keyframes march {
    to {
      stroke-dashoffset: -6;
    }
  }
  .grab {
    fill: rgba(255, 255, 255, 0.001);
    stroke: none;
    pointer-events: all;
  }
  .feather {
    stroke: rgba(255, 255, 255, 0.6);
    stroke-width: 1;
    stroke-dasharray: 2 3;
    pointer-events: none;
  }
  .size {
    fill: #fff;
    stroke: #222;
    stroke-width: 1.2;
    cursor: ew-resize;
  }
</style>
