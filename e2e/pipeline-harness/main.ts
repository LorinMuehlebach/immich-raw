// Renders a synthetic image with the real WebGL2 pipeline, without Immich or a RAW, and
// reports pixel statistics: what e2e/probe-pipeline.mjs checks the shader changes with.
import type { ShadingGrid } from '@immich-raw/lens';
import { Renderer, SRGB8, cameraInfo, type CubeLut, type Pixels } from '@immich-raw/pipeline';
import { defaultRecipe, type Recipe } from '@immich-raw/recipe';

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

const SRGB_TO_XYZ = [
  [0.4124, 0.3576, 0.1805],
  [0.2126, 0.7152, 0.0722],
  [0.0193, 0.1192, 0.9505],
];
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
void SRGB_TO_XYZ;

/** Mean R, G, B (0..255) of the left and right quarter, and of the whole image. */
function stats(p: Pixels) {
  const mean = (x0: number, x1: number) => {
    const s = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < p.height; y++) {
      for (let x = Math.floor(x0 * p.width); x < Math.floor(x1 * p.width); x++) {
        const i = (y * p.width + x) * 4;
        for (let c = 0; c < 3; c++) s[c] += p.data[i + c]!;
        n++;
      }
    }
    return s.map((v) => Math.round((v / n) * 100) / 100);
  };
  return { left: mean(0, 0.25), right: mean(0.75, 1), all: mean(0, 1) };
}

/** A 2-point LUT that inverts: out = 1 - in. */
function invertLut(): CubeLut {
  const data: number[] = [];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) data.push(1 - r, 1 - g, 1 - b);
  return { size: 2, data: Float32Array.from(data) };
}

/** Red gain 2 on the left half, 1 on the right (a 4 x 2 grid). */
function shadingGrid(): ShadingGrid {
  const gains = new Float32Array(4 * 2 * 3).fill(1);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) gains[(j * 4 + i) * 3] = 2;
  return { width: 4, height: 2, gains };
}

async function run() {
  const canvas = document.createElement('canvas');
  const r = new Renderer(canvas);
  const src = source();
  r.setSource(src, camera);
  const exp = (recipe: Recipe) => r.exportPixels(recipe, src, SRGB8).then(stats);
  const base = defaultRecipe();
  const out: Record<string, unknown> = {};
  out.base = await exp(base);

  const id = 'a'.repeat(64);
  const withLut = (amount: number): Recipe => ({ ...structuredClone(base), lut: { id, name: 'invert', amount } });
  out.lutMissing = await exp(withLut(100));
  r.setCreativeLuts(new Map([[id, invertLut()]]));
  out.lut100 = await exp(withLut(100));
  out.lut50 = await exp(withLut(50));
  out.lut0 = await exp(withLut(0));
  // The wide-gamut / 16-bit branch of the tone shader (WIDE_OUT), scaled to 0..255.
  const wide = async (recipe: Recipe) => {
    const p = await r.exportPixels(recipe, src, { space: 'display-p3', bits: 16 });
    return stats({ ...p, data: Uint8ClampedArray.from(p.data, (v) => v / 257) as Uint8ClampedArray<ArrayBuffer>, bits: 8 });
  };
  out.wideBase = await wide(base);
  out.wideLut100 = await wide(withLut(100));
  out.wideLut0 = await wide(withLut(0));
  r.setCreativeLuts(new Map());
  out.lutRemoved = await exp(withLut(100));

  // The Linear profile: no look table that would move green and blue with the redder red.
  const linear = structuredClone(base);
  linear.profile = 'linear';
  out.linear = await exp(linear);
  r.setLens({ profile: { source: 'test', geometry: null, vignetting: null, shading: shadingGrid() }, ca: null });
  out.shade = await exp(linear);
  // An edit saved before shading was applied (no lens.shading) renders without it.
  const older = structuredClone(base);
  delete older.lens.shading;
  out.shadeOlder = await exp(older);
  const off = structuredClone(base);
  off.lens.profileVignetting = 0;
  out.shadeOff = await exp(off);
  const noProfile = structuredClone(base);
  noProfile.lens.profile = false;
  out.shadeNoProfile = await exp(noProfile);
  r.setLens({ profile: null, ca: null });
  out.shadeCleared = await exp(base);
  r.dispose();
  return out;
}

(globalThis as { __run?: () => Promise<unknown> }).__run = run;
