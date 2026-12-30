// Finished AI maps (a sky, a lake, a subject…) kept in the browser, so a photo opened again shows
// its AI masks in its first frame: no analysis image to render, no worker round trip, no edge
// refinement. Kept in the AI cache's analyses store (cache.ts: least recently used out first),
// compressed: a map is mostly flat, 2–4 MB raw and a few tens of kB deflated.
import { ANALYSIS_VERSION, MASK_VERSION, specKey, type Affine, type AiSpec, type RasterResult } from '@immich-raw/ai';
import { cacheGet, cachePut } from '@immich-raw/ai/cache';

interface Stored {
  width: number;
  height: number;
  empty: boolean;
  /** The map, deflated; null when empty (all zero). */
  data: Uint8Array | null;
}

/**
 * Same key = same map: the photo (its key carries the analysis image's version), what is asked
 * for, the map's size and where it lies on the analysis image, and the versions of the models'
 * analyses and of the composing.
 */
export function maskKey(photoKey: string, spec: AiSpec, out: { width: number; height: number; sToT: Affine }): string {
  const at = out.sToT.map((v) => Math.round(v * 1e6)).join(',');
  return `mask|${photoKey}|${specKey(spec)}|${out.width}x${out.height}|${at}|a${ANALYSIS_VERSION}m${MASK_VERSION}`;
}

/** A kept map, or null. */
export async function readMask(key: string): Promise<RasterResult | null> {
  try {
    const s = await cacheGet<Stored>('analyses', key);
    return s ? await unpackMask(s) : null;
  } catch {
    return null;
  }
}

/** Keeps a finished map. Best effort. */
export async function keepMask(key: string, r: RasterResult): Promise<void> {
  try {
    const s = await packMask(r);
    await cachePut('analyses', key, s, (s.data?.byteLength ?? 0) + 64);
  } catch {
    // not kept: the next open computes it again
  }
}

export async function packMask(r: RasterResult): Promise<Stored> {
  return { width: r.width, height: r.height, empty: r.empty, data: r.empty ? null : await transform(r.data, new CompressionStream('deflate-raw')) };
}

/** The map, or null when what is kept doesn't hold one of its size. */
export async function unpackMask(s: Stored): Promise<RasterResult | null> {
  const n = s.width * s.height;
  if (!(n > 0)) return null;
  if (s.empty) return { width: s.width, height: s.height, empty: true, data: new Uint8Array(n) };
  if (!s.data) return null;
  const data = await transform(s.data, new DecompressionStream('deflate-raw'));
  return data.length === n ? { width: s.width, height: s.height, empty: false, data } : null;
}

async function transform(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
