<script lang="ts">
  // The navigator of a zoomed view: the whole photo, small, in the top left corner of the stage, with the
  // part on screen outlined. Click it to move there; drag the outline to pan.
  import { editor } from '../state/editor.svelte.ts';

  let { maxSize }: { maxSize: number } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let box = $state<HTMLDivElement>();
  /** Where in the outline the drag took hold (frame fractions from its centre), so it doesn't jump. */
  let grab: [number, number] | null = null;

  const img = $derived(editor.navigatorImage);
  const rect = $derived(editor.visibleRect);
  const size = $derived.by(() => {
    if (!img) return { w: 0, h: 0 };
    const aspect = img.width / img.height;
    return aspect >= 1 ? { w: maxSize, h: Math.round(maxSize / aspect) } : { w: Math.round(maxSize * aspect), h: maxSize };
  });

  $effect(() => {
    if (!canvas || !img) return;
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')?.putImageData(img, 0, 0);
  });

  /** The pointer as frame fractions. */
  function at(e: PointerEvent): [number, number] {
    const b = box!.getBoundingClientRect();
    return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height];
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || !rect) return;
    e.preventDefault();
    box!.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    const inside = x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
    grab = inside ? [x - (rect.x + rect.w / 2), y - (rect.y + rect.h / 2)] : [0, 0];
    editor.panTo(x - grab[0], y - grab[1]);
  }

  function move(e: PointerEvent) {
    if (!grab) return;
    const [x, y] = at(e);
    editor.panTo(x - grab[0], y - grab[1]);
  }

  function up() {
    grab = null;
  }
</script>

{#if img && rect}
  <div
    class="navigator"
    bind:this={box}
    style:width="{size.w}px"
    style:height="{size.h}px"
    role="presentation"
    title="Navigator: click or drag to move around the photo"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
  >
    <canvas bind:this={canvas}></canvas>
    <div
      class="view"
      style:left="{rect.x * 100}%"
      style:top="{rect.y * 100}%"
      style:width="{rect.w * 100}%"
      style:height="{rect.h * 100}%"
    ></div>
  </div>
{/if}

<style>
  .navigator {
    position: absolute;
    left: 12px;
    top: 12px;
    z-index: 2;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 3px;
    background: rgba(0, 0, 0, 0.6);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
    cursor: pointer;
    touch-action: none;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .view {
    position: absolute;
    box-sizing: border-box;
    border: 1.5px solid #fff;
    /* Dims the part of the photo that isn't on screen. */
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.45);
    cursor: grab;
    pointer-events: none;
  }
</style>
