// Auto white balance: the Temp and Tint of the light the photo was taken in, found from the
// surfaces in it that are grey.
//
// The decoded image has the as-shot multipliers applied, so a grey surface under a light with
// multipliers m has the colour camMul / m. The photo is looked at in small blocks (their
// average is far less noisy than a pixel), and every usable block votes for the light that
// would make it grey; the votes are smoothed a little (a grey surface is never exactly one
// colour). Only real lights are candidates: along the daylight/tungsten curve with a modest
// tint, so a lawn, whose "light" would be far off it, can't win. Among those, the one with the
// most votes wins, pulled toward the camera's own as-shot reading, so a photo with little grey
// in it stays near what the camera saw. Last, the blocks around the winner are averaged, so the
// result is their colour, not a point of the search grid.
//
// Votes are weighted by brightness (brighter colours are less noisy) and by texture: a blue sky
// or calm water is large, smooth and close to the colour of a bluer light, while grey things
// (walls, stone, clouds, a placemat) have edges. Blocks with a clipped or very dark pixel don't
// vote: their colour is wrong or noise.
//
// Tuned on the five sample RAWs (samples/): a lawn, a sunny river with sky and water, an
// overcast street, a bowl of fruit indoors, a city scene.
import { multipliersForTempTint, tempTintForMultipliers, type Mat3, type TempTint, type Vec3 } from './color/index.ts';
import type { SourceImage } from './renderer.ts';

/** The photo is looked at in about this many blocks, whatever its size. */
const SAMPLES = 150_000;
/** Blocks darker than this (of 65535, brightest channel) are noise. */
const DARK = 0.004 * 65535;
/** A block with a pixel at this fraction of a channel's clipping point or above is left out. */
const NEAR_CLIP = 0.95;

/**
 * Pixels in smooth areas vote less: a sky or calm water is large and smooth and its colour is
 * the light's only by chance, while grey things (walls, clouds, clothes, stone) have edges and
 * texture. A block whose brightness differs by this much (ln, to its neighbours) votes half.
 */
const TEXTURE = 0.15;

/** Vote map: ln(R/G) and ln(B/G) from -RANGE to RANGE, in BIN steps. */
const RANGE = 3;
const BIN = 0.02;
const BINS = Math.round((2 * RANGE) / BIN);
/** How far (ln ratio) a block's colour may be from a light's grey and still count for it. */
const SPREAD = 0.04;

/** Candidate lights: 2000..12000 K in steps of 4 mired, tints within TINT_SPAN of as shot. */
const MIRED_LO = 1e6 / 12000;
const MIRED_HI = 1e6 / 2000;
const MIRED_STEP = 4;
const TINT_SPAN = 30;
const TINT_STEP = 2;
/** The pull toward as shot: a Gaussian this wide (mired, tint). */
const PRIOR_MIRED = 40;
const PRIOR_TINT = 15;

export interface AutoWbCamera {
  /** As-shot multipliers (G = 1): decoded channel c clips at 65535 * camMul[c] / max(camMul). */
  camMul: Vec3;
  camXyz: Mat3;
  asShot: TempTint;
}

/** Temp and Tint for the photo's light, or null when it has too few usable pixels (all clipped or black). */
export function autoWhiteBalance(img: SourceImage, cam: AutoWbCamera): TempTint | null {
  const px = usableBlocks(img, cam.camMul);
  if (px.length < 16 * 3) return null;

  const votes = new Float32Array(BINS * BINS);
  for (let i = 0; i < px.length; i += 3) {
    const bu = Math.round((px[i]! + RANGE) / BIN);
    const bv = Math.round((px[i + 1]! + RANGE) / BIN);
    if (bu >= 0 && bu < BINS && bv >= 0 && bv < BINS) votes[bv * BINS + bu]! += px[i + 2]!;
  }
  blur(votes, SPREAD / BIN);

  // The candidate with the most votes, times the pull toward as shot.
  const shotMired = 1e6 / cam.asShot.temp;
  let best = { score: -1, u: 0, v: 0 };
  for (let mired = MIRED_LO; mired <= MIRED_HI; mired += MIRED_STEP) {
    for (let tint = cam.asShot.tint - TINT_SPAN; tint <= cam.asShot.tint + TINT_SPAN; tint += TINT_STEP) {
      const [u, v] = greyFor(cam, multipliersForTempTint(cam.camXyz, 1e6 / mired, tint));
      const dm = (mired - shotMired) / PRIOR_MIRED;
      const dt = (tint - cam.asShot.tint) / PRIOR_TINT;
      // A small floor, so with no votes at all the pull alone decides (= as shot).
      const score = (sample(votes, u, v) + 1e-9) * Math.exp(-(dm * dm + dt * dt) / 2);
      if (score > best.score) best = { score, u, v };
    }
  }

  // The colour of the grey blocks near the winner.
  let su = 0;
  let sv = 0;
  let sw = 0;
  const k = 1 / (2 * SPREAD * SPREAD);
  for (let i = 0; i < px.length; i += 3) {
    const du = px[i]! - best.u;
    const dv = px[i + 1]! - best.v;
    const w = px[i + 2]! * Math.exp(-(du * du + dv * dv) * k);
    su += px[i]! * w;
    sv += px[i + 1]! * w;
    sw += w;
  }
  // Next to nothing near the winner (it won on the pull alone): keep the winner itself.
  const near = sw > 1e-3 * total(px);
  const u = near ? su / sw : best.u;
  const v = near ? sv / sw : best.v;
  // grey = camMul / m, so m = camMul / grey.
  const m: Vec3 = [cam.camMul[0] / Math.exp(u) / cam.camMul[1], 1, cam.camMul[2] / Math.exp(v) / cam.camMul[1]];
  return tempTintForMultipliers(cam.camXyz, m);
}

function total(px: Float32Array): number {
  let t = 0;
  for (let i = 2; i < px.length; i += 3) t += px[i]!;
  return t;
}

/** ln(R/G), ln(B/G) of a grey surface under the light with multipliers m, as decoded. */
function greyFor(cam: AutoWbCamera, m: Vec3): [number, number] {
  return [Math.log(cam.camMul[0] / m[0] / (cam.camMul[1] / m[1])), Math.log(cam.camMul[2] / m[2] / (cam.camMul[1] / m[1]))];
}

/**
 * The photo in small blocks (their average is much less noisy than a pixel): every usable block
 * as ln(R/G), ln(B/G) and its vote (brightness times texture).
 */
function usableBlocks(img: SourceImage, camMul: Vec3): Float32Array {
  const size = Math.max(2, Math.floor(Math.sqrt((img.width * img.height) / SAMPLES)));
  const bw = Math.floor(img.width / size);
  const bh = Math.floor(img.height / size);
  if (!bw || !bh) return new Float32Array(0);
  const top = Math.max(...camMul);
  const clip = camMul.map((m) => 65535 * (m / top) * NEAR_CLIP);
  // Every other pixel of each block is enough for its average.
  const stride = size >= 4 ? 2 : 1;
  const rgb = new Float64Array(bw * bh * 3);
  const usable = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      let clipped = false;
      for (let y = by * size; y < (by + 1) * size; y += stride) {
        for (let x = bx * size, i = (y * img.width + x) * 3; x < (bx + 1) * size; x += stride, i += stride * 3) {
          const pr = img.data[i]!;
          const pg = img.data[i + 1]!;
          const pb = img.data[i + 2]!;
          if (pr >= clip[0]! || pg >= clip[1]! || pb >= clip[2]!) clipped = true;
          r += pr;
          g += pg;
          b += pb;
          n++;
        }
      }
      const k = by * bw + bx;
      rgb.set([r / n, g / n, b / n], k * 3);
      usable[k] = !clipped && Math.max(r, g, b) / n >= DARK && r > 0 && g > 0 && b > 0 ? 1 : 0;
    }
  }
  const lum = (k: number) => Math.max(1, rgb[k * 3]! + rgb[k * 3 + 1]! + rgb[k * 3 + 2]!);
  const out = new Float32Array(bw * bh * 3);
  let o = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const k = by * bw + bx;
      if (!usable[k]) continue;
      // Texture: how much the brightness changes to the next blocks across and down.
      const l = lum(k);
      const across = lum(bx + 1 < bw ? k + 1 : k - 1);
      const down = lum(by + 1 < bh ? k + bw : k - bw);
      const c = Math.abs(Math.log(across / l)) + Math.abs(Math.log(down / l));
      out[o++] = Math.log(rgb[k * 3]! / rgb[k * 3 + 1]!);
      out[o++] = Math.log(rgb[k * 3 + 2]! / rgb[k * 3 + 1]!);
      out[o++] = (l / (3 * 65535)) * ((c * c) / (c * c + TEXTURE * TEXTURE));
    }
  }
  return out.subarray(0, o);
}

/** Separable Gaussian blur of the vote map, sigma in bins. */
function blur(map: Float32Array, sigma: number): void {
  const r = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const tmp = new Float32Array(map.length);
  for (let pass = 0; pass < 2; pass++) {
    const [from, to] = pass === 0 ? [map, tmp] : [tmp, map];
    for (let a = 0; a < BINS; a++) {
      for (let b = 0; b < BINS; b++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const c = b + k;
          if (c < 0 || c >= BINS) continue;
          s += from[pass === 0 ? a * BINS + c : c * BINS + a]! * kernel[k + r]!;
        }
        to[pass === 0 ? a * BINS + b : b * BINS + a] = s;
      }
    }
  }
}

/** The vote map at (u, v), bilinear. */
function sample(map: Float32Array, u: number, v: number): number {
  const x = (u + RANGE) / BIN;
  const y = (v + RANGE) / BIN;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= BINS || y0 + 1 >= BINS) return 0;
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx: number, yy: number) => map[yy * BINS + xx]!;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}
