// AI Denoise: computing a photo's denoised decode in the AI worker, and keeping it in this
// browser (the AI cache's denoised store, least recently used out first).
import type { Progress } from '@immich-raw/ai';
import { cacheGet, cachePut } from '@immich-raw/ai/cache';
import type { LinearImage } from '@immich-raw/decoder';
import { cameraToRec2020 } from '@immich-raw/pipeline';
import { aiClient, aiConsent } from './ai.svelte.ts';

interface Stored {
  width: number;
  height: number;
  /** The denoised RGB16, deflated. */
  data: Uint8Array;
}

async function transform(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** A kept denoised photo of this size, or null. */
export async function readDenoised(key: string, width: number, height: number): Promise<Uint16Array | null> {
  try {
    const s = await cacheGet<Stored>('denoised', key);
    if (!s || s.width !== width || s.height !== height) return null;
    const bytes = await transform(s.data, new DecompressionStream('deflate-raw'));
    if (bytes.byteLength !== width * height * 6) return null;
    return new Uint16Array(bytes.buffer, bytes.byteOffset, width * height * 3);
  } catch {
    return null;
  }
}

/** Keeps a denoised photo. Best effort. */
export async function keepDenoised(key: string, width: number, height: number, data: Uint16Array): Promise<void> {
  try {
    const packed = await transform(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), new CompressionStream('deflate-raw'));
    await cachePut('denoised', key, { width, height, data: packed } satisfies Stored, packed.byteLength + 64);
  } catch {
    // not kept: the next time it is computed again
  }
}

export interface DenoiseRun {
  promise: Promise<Uint16Array>;
  cancel(): void;
}

/**
 * The denoised `full` of photo `key`: kept from before, else computed by the model (after asking
 * about the download) and kept. `rgbCam`: the decode's camera RGB -> linear sRGB (RawMeta.rgbCam).
 */
export function denoisePhoto(key: string, full: LinearImage, rgbCam: readonly (readonly number[])[], onProgress?: (p: Progress) => void): DenoiseRun {
  let cancelled = false;
  let cancelTask: (() => void) | null = null;
  const promise = (async () => {
    const kept = await readDenoised(key, full.width, full.height);
    if (kept) return kept;
    await aiConsent.permitModels(['denoise']);
    if (cancelled) throw new Error('Cancelled.');
    const task = aiClient.denoise(full, cameraToRec2020(rgbCam), onProgress);
    cancelTask = task.cancel;
    const data = await task.promise;
    void keepDenoised(key, full.width, full.height, data);
    return data;
  })();
  return {
    promise,
    cancel: () => {
      cancelled = true;
      cancelTask?.();
    },
  };
}
