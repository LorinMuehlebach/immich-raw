// Renders stored recipes with the real WebGL2 pipeline on a synthetic image, without Immich or a
// RAW, for e2e/probe-versions.mjs: old edits must render as before (see CLAUDE.md).
import { Renderer, SRGB8, cameraInfo, type Pixels } from '@immich-raw/pipeline';
import { normalizeRecipe } from '@immich-raw/recipe';

const W = 256;
const H = 128;

/** A grey ramp, left dark to right bright, a little coloured so the channels differ. */
function source() {
  const data = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = 0.02 + 0.5 * (x / (W - 1));
      const i = (y * W + x) * 3;
      data[i] = Math.round(v * 0.9 * 65535);
      data[i + 1] = Math.round(v * 65535);
      data[i + 2] = Math.round(v * 0.8 * 65535);
    }
  }
  return { width: W, height: H, data };
}

/**
 * Lens shading as a DNG's GainMap gives it (phones, drones): the corners 1.6x (R 1.8x), the
 * centre 1x. Edits saved before immich-raw applied it must still render without it.
 */
function shading() {
  const w = 9;
  const h = 5;
  const gains = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r2 = ((x / (w - 1) - 0.5) ** 2 + (y / (h - 1) - 0.5) ** 2) * 2;
      gains.set([1 + 0.8 * r2, 1 + 0.6 * r2, 1 + 0.6 * r2], (y * w + x) * 3);
    }
  }
  return { width: w, height: h, gains };
}

const XYZ_TO_SRGB = [
  [3.2406, -1.5372, -0.4986],
  [-0.9689, 1.8758, 0.0415],
  [0.0557, -0.204, 1.057],
];

const camera = cameraInfo({
  flip: 0,
  width: W,
  height: H,
  camMul: [1, 1, 1, 0],
  camXyz: [...XYZ_TO_SRGB, [0, 0, 0]],
  rgbCam: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  baselineExposure: 0,
});

/**
 * Width, height, then the BLOCK x BLOCK means of R, G, B (0..255, 2 decimals) of every whole
 * block: a small image to compare renders by.
 */
const BLOCK = 16;
function thumb(p: Pixels): number[] {
  const out: number[] = [p.width, p.height];
  for (let by = 0; by < Math.floor(p.height / BLOCK); by++) {
    for (let bx = 0; bx < Math.floor(p.width / BLOCK); bx++) {
      const s = [0, 0, 0];
      for (let y = by * BLOCK; y < (by + 1) * BLOCK; y++) {
        for (let x = bx * BLOCK; x < (bx + 1) * BLOCK; x++) {
          const i = (y * p.width + x) * 4;
          for (let c = 0; c < 3; c++) s[c] += p.data[i + c]!;
        }
      }
      for (const v of s) out.push(Math.round((v / (BLOCK * BLOCK)) * 100) / 100);
    }
  }
  return out;
}

/**
 * Renders stored recipes (as an older edit version saved them) with the current code, loaded the
 * way the editor loads them (normalizeRecipe, which migrates).
 */
async function renderStored(stored: Record<string, unknown>): Promise<Record<string, number[]>> {
  const canvas = document.createElement('canvas');
  const r = new Renderer(canvas);
  const src = source();
  r.setSource(src, camera);
  r.setLens({ profile: { source: 'DNG opcodes', geometry: null, vignetting: null, shading: shading() }, ca: null });
  const out: Record<string, number[]> = {};
  for (const [name, recipe] of Object.entries(stored)) out[name] = thumb(await r.exportPixels(normalizeRecipe(recipe), src, SRGB8));
  r.dispose();
  return out;
}

(globalThis as { __renderStored?: typeof renderStored }).__renderStored = renderStored;
