// AI Denoise: darktable's raw denoiser (RawNIND UtNet2, "linear" variant; Benoit Brummer,
// UCLouvain; GPL-3.0) over a whole decoded photo, tile by tile.
//
// It works on the photo as decoded (white balanced camera RGB, linear, before any edit), so no
// edit ever makes its result out of date. The model takes linear Rec.2020 in 0..1 in 512 x 512
// tiles; each tile carries 64 px of mirrored context on every side that is cut off again
// (why this model: docs/development.md, "AI models").
//
// The model's output comes at an arbitrary, negative scale (about -3.2e-10 of its input; darktable
// matches the gain to the input's mean). One fixed gain is close everywhere but drifts by a few
// percent in the deepest shadows, so each tile's result is pulled back to the input's local mean:
// the difference between input and result, blurred over about 16 px, is added back. Noise is fine
// detail, so that keeps it removed and leaves the brightness and colour exactly where they were.
//
// The change the model made (in Rec.2020) is taken back to camera RGB and added to the decode, so
// colours outside Rec.2020 and clipped highlights stay as they were where the model changed nothing.
import { CANCELLED } from '../upscale/run.ts';
import { mirror, planTiles } from '../upscale/tiles.ts';

/** The model takes this many pixels a side. */
export const RAWNIND_SIDE = 512;
/** Context kept around each tile's core, cut off again. */
export const RAWNIND_PAD = 64;
/** About what the model's output is of its input (corrected per tile, see above). */
export const RAWNIND_GAIN = -3.2e-10;
/** Radius of each of the three box blurs that make the local-mean correction (about sigma 16). */
const BLUR_RADIUS = 16;

/** A decoded photo: interleaved RGB, 16 bits, linear, 65535 = white. */
export interface LinearRgb16 {
  width: number;
  height: number;
  data: Uint16Array;
}

/** One model run: NCHW float RGB of side x side in, the same out. */
export type DenoiseInfer = (input: Float32Array, side: number) => Promise<Float32Array>;

export interface DenoiseOptions {
  /** Called after every tile. */
  onTile?: (done: number, total: number) => void;
  /** Checked before every tile; true stops with CANCELLED. */
  cancelled?: () => boolean;
  /** Called before every tile so a worker can read its messages (Cancel); default: a macrotask. */
  yieldEach?: () => Promise<void>;
}

/** Tiles AI Denoise runs for a photo of width x height. */
export function rawnindTiles(width: number, height: number): number {
  const core = RAWNIND_SIDE - 2 * RAWNIND_PAD;
  return Math.ceil(width / core) * Math.ceil(height / core);
}

/** 3 x 3 matrix (row-major) inverted; throws when it can't be. */
export function invert3(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('AI Denoise: the colour matrix cannot be inverted.');
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Three box blurs of radius r along rows then columns, in place (about a Gaussian of sigma r). */
function blurPlane(p: Float32Array, side: number, r: number, tmp: Float32Array): void {
  for (let pass = 0; pass < 3; pass++) {
    boxRows(p, tmp, side, r);
    boxCols(tmp, p, side, r);
  }
}

function boxRows(src: Float32Array, dst: Float32Array, n: number, r: number): void {
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[row + mirror(x, n)]!;
    for (let x = 0; x < n; x++) {
      dst[row + x] = s * k;
      s += src[row + mirror(x + r + 1, n)]! - src[row + mirror(x - r, n)]!;
    }
  }
}

function boxCols(src: Float32Array, dst: Float32Array, n: number, r: number): void {
  const k = 1 / (2 * r + 1);
  for (let x = 0; x < n; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += src[mirror(y, n) * n + x]!;
    for (let y = 0; y < n; y++) {
      dst[y * n + x] = s * k;
      s += src[mirror(y + r + 1, n) * n + x]! - src[mirror(y - r, n) * n + x]!;
    }
  }
}

/**
 * `image` denoised by RawNIND (`infer` runs the model on one tile). `camToRec2020`: the 3 x 3
 * matrix (row-major) from the decode's camera RGB to linear Rec.2020. Returns a new image of the
 * same size and layout.
 */
export async function denoiseRawnind(image: LinearRgb16, camToRec2020: readonly number[], infer: DenoiseInfer, opts: DenoiseOptions = {}): Promise<Uint16Array> {
  const { width: W, height: H, data: src } = image;
  if (src.length !== W * H * 3) throw new Error('AI Denoise: the image has the wrong size.');
  const M = camToRec2020;
  const Mi = invert3(M);
  const T = RAWNIND_SIDE;
  const P = RAWNIND_PAD;
  const n = T * T;
  const tiles = planTiles(W, H, T - 2 * P);
  const out = new Uint16Array(src.length);
  const input = new Float32Array(3 * n);
  const diff = new Float32Array(n);
  const tmp = new Float32Array(n);
  const delta = new Float32Array(3 * n);
  const yieldEach = opts.yieldEach ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  for (let t = 0; t < tiles.length; t++) {
    await yieldEach();
    if (opts.cancelled?.()) throw new Error(CANCELLED);
    const tile = tiles[t]!;
    // The window around the tile, mirrored at the photo's edges, in Rec.2020 0..1 (clipped).
    for (let y = 0; y < T; y++) {
      const sy = mirror(tile.y - P + y, H);
      for (let x = 0; x < T; x++) {
        const s = (sy * W + mirror(tile.x - P + x, W)) * 3;
        const r = src[s]! / 65535;
        const g = src[s + 1]! / 65535;
        const b = src[s + 2]! / 65535;
        const i = y * T + x;
        input[i] = Math.min(1, Math.max(0, M[0]! * r + M[1]! * g + M[2]! * b));
        input[n + i] = Math.min(1, Math.max(0, M[3]! * r + M[4]! * g + M[5]! * b));
        input[2 * n + i] = Math.min(1, Math.max(0, M[6]! * r + M[7]! * g + M[8]! * b));
      }
    }
    const res = await infer(input, T);
    if (res.length !== 3 * n) throw new Error('AI Denoise: the model returned an unexpected size.');
    // Per channel: result = gain * output, pulled back to the input's local mean; delta = result - input.
    for (let c = 0; c < 3; c++) {
      const o = c * n;
      for (let i = 0; i < n; i++) diff[i] = input[o + i]! - RAWNIND_GAIN * res[o + i]!;
      blurPlane(diff, T, BLUR_RADIUS, tmp);
      for (let i = 0; i < n; i++) delta[o + i] = RAWNIND_GAIN * res[o + i]! + diff[i]! - input[o + i]!;
    }
    // The core back into the photo: the decode plus the change, taken back to camera RGB.
    for (let y = 0; y < tile.h; y++) {
      for (let x = 0; x < tile.w; x++) {
        const i = (P + y) * T + P + x;
        const dr = delta[i]!;
        const dg = delta[n + i]!;
        const db = delta[2 * n + i]!;
        const d = ((tile.y + y) * W + tile.x + x) * 3;
        for (let k = 0; k < 3; k++) {
          const v = src[d + k]! + 65535 * (Mi[3 * k]! * dr + Mi[3 * k + 1]! * dg + Mi[3 * k + 2]! * db);
          out[d + k] = v <= 0 ? 0 : v >= 65535 ? 65535 : Math.round(v);
        }
      }
    }
    opts.onTile?.(t + 1, tiles.length);
  }
  return out;
}
