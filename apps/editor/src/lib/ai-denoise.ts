// AI Denoise (Detail panel): the photo as decoded, denoised by RawNIND in the AI worker
// (packages/ai/src/denoise/rawnind.ts), before any edit. The edit's Amount (detail.aiDenoise) mixes
// it with the decode. The result is kept in this browser (ai-denoise-run.ts), so a photo opened
// again or exported later doesn't run the model again. This file: the parts without the worker.
import { RAWNIND_PAD, rawnindTiles } from '@immich-raw/ai';
import { halve, type DecoderInfo, type LinearImage } from '@immich-raw/decoder';

/** Bump when the denoising changes (model, tiles, correction): kept results are made again. */
export const DENOISE_VERSION = 1;

/** Same key = same denoised photo: the photo, the decoder that read it and the size it read it at. */
export function denoiseKey(photoKey: string, decoder: Pick<DecoderInfo, 'name' | 'version' | 'demosaic'>, width: number, height: number): string {
  return `denoise|${photoKey}|${decoder.name}@${decoder.version}/${decoder.demosaic}|${width}x${height}|v${DENOISE_VERSION}`;
}

/**
 * Seconds AI Denoise takes for a photo of width x height. Per 512 px tile: 0.12 s on WebGPU and
 * 2.3 s on 4 CPU threads (measured on a Radeon 780M laptop), one thread about 3 times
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

/** Side of AI Denoise's preview square, in pixels of the full-resolution result. */
export const DENOISE_PATCH = 160;
/** Pixels of the result around the square that are denoised too (sharpening and the like reach that far). */
export const DENOISE_PATCH_MARGIN = 16;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The part of the decode the preview denoises: `source` (what the square is made from) with the
 * model's context around it, as much as the decode has, so the detail comes out as in the whole
 * photo (the model sees the same surroundings), in one model run for a square of about
 * DENOISE_PATCH.
 */
export function previewCropRect(source: Box, width: number, height: number): Box {
  const x = Math.max(0, source.x - RAWNIND_PAD);
  const y = Math.max(0, source.y - RAWNIND_PAD);
  return { x, y, w: Math.min(width, source.x + source.w + RAWNIND_PAD) - x, h: Math.min(height, source.y + source.h + RAWNIND_PAD) - y };
}

/** The pixels of `rect` (inside the image) of an interleaved RGB16 image. */
export function cropRgb16(image: { width: number; data: Uint16Array }, rect: Box): Uint16Array {
  const out = new Uint16Array(rect.w * rect.h * 3);
  for (let j = 0; j < rect.h; j++) {
    const at = ((rect.y + j) * image.width + rect.x) * 3;
    out.set(image.data.subarray(at, at + rect.w * 3), j * rect.w * 3);
  }
  return out;
}
