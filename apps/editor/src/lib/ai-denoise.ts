// AI Denoise (Detail panel): the photo as decoded, denoised by RawNIND in the AI worker
// (packages/ai/src/denoise/rawnind.ts), before any edit. The edit's Amount (detail.aiDenoise) mixes
// it with the decode. The result is kept in this browser (ai-denoise-run.ts), so a photo opened
// again or exported later doesn't run the model again. This file: the parts without the worker.
import { rawnindTiles } from '@immich-raw/ai';
import { halve, type DecoderInfo, type LinearImage } from '@immich-raw/decoder';

/** Bump when the denoising changes (model, tiles, correction): kept results are made again. */
export const DENOISE_VERSION = 1;

/** Same key = same denoised photo: the photo, the decoder that read it and the size it read it at. */
export function denoiseKey(photoKey: string, decoder: Pick<DecoderInfo, 'name' | 'version' | 'demosaic'>, width: number, height: number): string {
  return `denoise|${photoKey}|${decoder.name}@${decoder.version}/${decoder.demosaic}|${width}x${height}|v${DENOISE_VERSION}`;
}

/**
 * Seconds AI Denoise takes for a photo of width x height. Per 512 px tile: 0.12 s on WebGPU and
 * 2.3 s on 4 CPU threads (docs/spike-results.md, a Radeon 780M laptop), one thread about 3 times
 * that; plus the colour and local-mean work around each tile.
 */
export function denoiseSeconds(width: number, height: number, backend: { gpu: boolean; threads: number }): number {
  const perTile = backend.gpu ? 0.15 : backend.threads > 1 ? 2.4 : 7;
  return rawnindTiles(width, height) * (perTile + 0.05);
}

/** `amount` (0..100) of the way from `orig` to `den`, into `out`. */
export function blendDenoise(orig: Uint16Array, den: Uint16Array, amount: number, out = new Uint16Array(orig.length)): Uint16Array {
  const t = Math.min(1, Math.max(0, amount / 100));
  if (t >= 1) {
    out.set(den);
    return out;
  }
  for (let i = 0; i < orig.length; i++) {
    const a = orig[i]!;
    out[i] = a + Math.round(t * (den[i]! - a));
  }
  return out;
}

/** The decode with `amount` of AI Denoise, at full size and halved for the preview. */
export function denoisedSources(full: LinearImage, den: Uint16Array, amount: number): { full: LinearImage; half: LinearImage } {
  const data = blendDenoise(full.data, den, amount);
  const f: LinearImage = { width: full.width, height: full.height, data, halfSize: false };
  return { full: f, half: halve(f) };
}
