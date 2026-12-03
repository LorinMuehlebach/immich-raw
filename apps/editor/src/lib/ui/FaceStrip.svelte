<script module lang="ts">
  import { previewUrl } from './images.ts';

  /** Previews decoded for the close-ups, by asset id: the last few (a stack's shots, both sides of compare). */
  const bitmaps = new Map<string, Promise<ImageBitmap>>();
  const KEEP = 8;

  function bitmap(id: string): Promise<ImageBitmap> {
    let b = bitmaps.get(id);
    if (!b) {
      b = fetch(previewUrl(id), { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`preview ${r.status}`))))
        .then((blob) => createImageBitmap(blob));
      b.catch(() => bitmaps.delete(id));
      bitmaps.set(id, b);
      while (bitmaps.size > KEEP) {
        const oldest = bitmaps.keys().next().value!;
        void bitmaps.get(oldest)?.then((x) => x.close(), () => {});
        bitmaps.delete(oldest);
      }
    }
    return b;
  }
</script>

<script lang="ts">
  // The faces Auto cull looked at, one close-up each, left to right as in the photo: how open the
  // eyes are, closed (red), closed while laughing, or turned too far away to judge, and the smile.
  // A click zooms the photo in on that face's eyes (F goes through them from the keyboard).
  import type { CullFace } from '../immich/culler.ts';

  let {
    assetId,
    faces,
    active = -1,
    onzoom,
  }: {
    /** The photo the faces were measured on (Immich's preview of it). */
    assetId: string;
    faces: CullFace[];
    /** The face zoomed in on, if any. */
    active?: number;
    /** Zoom in on this face; absent when the photo shown has another framing (an edit). */
    onzoom?: (k: number) => void;
  } = $props();

  /** Close-ups drawn at this many pixels (shown at half). */
  const TILE = 128;
  let tiles = $state.raw<(string | null)[]>([]);

  $effect(() => {
    const id = assetId;
    const list = faces;
    tiles = list.map(() => null);
    let cancelled = false;
    bitmap(id)
      .then((bmp) => {
        if (!cancelled) tiles = list.map((f) => crop(bmp, f));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  /** A square around the face, a little larger than its box, kept inside the photo. */
  function crop(bmp: ImageBitmap, f: CullFace): string {
    const [x, y, w, h] = f.box;
    const W = bmp.width;
    const H = bmp.height;
    const side = Math.min(W, H, 1.4 * Math.max(w * W, h * H));
    const sx = Math.max(0, Math.min(W - side, (x + w / 2) * W - side / 2));
    const sy = Math.max(0, Math.min(H - side, (y + h / 2) * H - side / 2));
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    c.getContext('2d')!.drawImage(bmp, sx, sy, side, side, 0, 0, TILE, TILE);
    return c.toDataURL('image/jpeg', 0.85);
  }

  function label(f: CullFace): string {
    if (f.laughing) return 'laughing';
    if (f.state === 'closed') return 'closed';
    if (f.state === 'unknown') return 'turned';
    return f.open != null ? `${f.open} %` : 'open';
  }

  function title(f: CullFace, k: number): string {
    const eyes = f.laughing
      ? `eyes shut while laughing (not a blink: no other shot has this smile with open eyes)`
      : f.state === 'closed'
        ? `eyes closed${f.open != null ? ` (${f.open} % open)` : ''}`
        : f.state === 'unknown'
          ? 'turned too far away to judge the eyes'
          : `eyes ${f.open != null ? `${f.open} % ` : ''}open`;
    const smile = f.smile != null ? ` · smile ${f.smile} %${f.smile >= 40 ? ' (smiling)' : ''}` : '';
    const zoom = onzoom ? ' · click to zoom in on the eyes (F)' : ' · the photo shown is an edit: open the camera photo to zoom here';
    return `Face ${k + 1} of ${faces.length}: ${eyes}${smile}${zoom}`;
  }
</script>

{#if faces.length}
  <div class="faces" role="group" aria-label="Faces">
    {#each faces as f, k (k)}
      <button
        class="face"
        class:closed={f.state === 'closed' && !f.laughing}
        class:laughing={f.laughing}
        class:unknown={f.state === 'unknown'}
        class:active={k === active}
        disabled={!onzoom}
        onclick={(e) => {
          e.stopPropagation();
          onzoom?.(k);
        }}
        title={title(f, k)}
        aria-label={title(f, k)}
      >
        {#if tiles[k]}<img src={tiles[k]} alt="" draggable="false" />{:else}<span class="blank"></span>{/if}
        <span class="lbl">{label(f)}{f.smile != null && f.smile >= 40 ? ' ☺' : ''}</span>
      </button>
    {/each}
  </div>
{/if}

<style>
  .faces {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .face {
    position: relative;
    width: 64px;
    height: 64px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 4px;
    overflow: hidden;
    background: #111;
    cursor: zoom-in;
  }
  .face:disabled {
    cursor: default;
    opacity: 1;
  }
  .face img,
  .face .blank {
    display: block;
    width: 100%;
    height: 100%;
  }
  .face.active {
    border-color: var(--accent);
  }
  .face.closed {
    border-color: #e5484d;
  }
  .face.closed.active {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .lbl {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 1px 2px;
    font-size: 10px;
    line-height: 1.3;
    text-align: center;
    color: #fff;
    background: rgba(0, 0, 0, 0.65);
    white-space: nowrap;
  }
  .face.closed .lbl {
    background: rgba(229, 72, 77, 0.85);
  }
  .face.laughing .lbl {
    background: rgba(70, 140, 70, 0.85);
  }
  .face.unknown .lbl {
    color: #aaa;
  }
</style>
