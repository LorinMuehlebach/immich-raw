import { describe, expect, it } from 'vitest';
import { CANCELLED } from '../upscale/run.ts';
import { RAWNIND_GAIN, denoiseRawnind, invert3, rawnindTiles, type DenoiseInfer, type LinearRgb16 } from './rawnind.ts';

const now = () => Promise.resolve();
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** A camera-to-Rec.2020 matrix like a real one (rows sum to 1, some negative terms). */
const CAM = [0.82, 0.21, -0.03, 0.04, 1.05, -0.09, 0.01, -0.12, 1.11];

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

/** A smooth photo (gradients) with noise; `noise` in 16-bit levels. */
function photo(width: number, height: number, noise: number): { noisy: LinearRgb16; clean: Uint16Array } {
  const clean = new Uint16Array(width * height * 3);
  const data = new Uint16Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const v = 65535 * (0.02 + 0.5 * (x / width) * [0.9, 1, 0.7][c]! + 0.2 * (y / height));
        const i = (y * width + x) * 3 + c;
        clean[i] = Math.round(v);
        data[i] = Math.max(0, Math.min(65535, Math.round(v + noise * gauss())));
      }
    }
  }
  return { noisy: { width, height, data }, clean };
}

/** The model at its own scale: `f` of the input, divided by the gain. */
const model =
  (f: (input: Float32Array, side: number) => Float32Array): DenoiseInfer =>
  async (input, side) =>
    f(input, side).map((v) => v / RAWNIND_GAIN);

/** A stand-in denoiser: a 5 x 5 box mean of each channel. */
const boxMean = (input: Float32Array, side: number) => {
  const out = new Float32Array(input.length);
  const n = side * side;
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        let s = 0;
        let k = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy < 0 || xx < 0 || yy >= side || xx >= side) continue;
            s += input[c * n + yy * side + xx]!;
            k++;
          }
        }
        out[c * n + y * side + x] = s / k;
      }
    }
  }
  return out;
};

const rms = (a: Uint16Array, b: Uint16Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s / a.length);
};
const mean = (a: Uint16Array) => a.reduce((s, v) => s + v, 0) / a.length;

describe('AI Denoise (RawNIND), tile by tile', () => {
  it('gives the photo back unchanged when the model changes nothing', async () => {
    const { noisy } = photo(700, 450, 800);
    const out = await denoiseRawnind(noisy, CAM, model((x) => x), { yieldEach: now });
    // Rounding through the colour matrix and back: at most one level.
    let worst = 0;
    for (let i = 0; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i]! - noisy.data[i]!));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('keeps brightness and colour when the model is a few percent off', async () => {
    const { noisy } = photo(500, 400, 0);
    // 6 % too bright, as RawNIND is in deep shadows with one fixed gain.
    const out = await denoiseRawnind(noisy, CAM, model((x) => x.map((v) => v * 1.06)), { yieldEach: now });
    expect(Math.abs(mean(out) / mean(noisy.data) - 1)).toBeLessThan(0.002);
    expect(rms(out, noisy.data)).toBeLessThan(60);
  });

  it('removes noise and leaves no seams between tiles', async () => {
    const { noisy, clean } = photo(900, 520, 1500);
    const out = await denoiseRawnind(noisy, CAM, model(boxMean), { yieldEach: now });
    expect(rms(out, clean)).toBeLessThan(0.35 * rms(noisy.data, clean));
    expect(Math.abs(mean(out) / mean(clean) - 1)).toBeLessThan(0.002);
    // Across the first tile edge (x = 384) the result steps no more than within a tile.
    const step = (x: number) => {
      let s = 0;
      for (let y = 0; y < 520; y++) s += Math.abs(out[(y * 900 + x) * 3 + 1]! - out[(y * 900 + x - 1) * 3 + 1]!);
      return s / 520;
    };
    expect(step(384)).toBeLessThan(1.5 * step(300) + 20);
  });

  it('runs every tile once, in order, and can be stopped', async () => {
    const { noisy } = photo(1000, 400, 0);
    const seen: number[] = [];
    await denoiseRawnind(noisy, IDENTITY, model((x) => x), { yieldEach: now, onTile: (d, t) => seen.push(d / t) });
    expect(seen.length).toBe(rawnindTiles(1000, 400));
    expect(seen.at(-1)).toBe(1);
    let calls = 0;
    const stop = denoiseRawnind(noisy, IDENTITY, model((x) => x), { yieldEach: now, cancelled: () => ++calls > 2 });
    await expect(stop).rejects.toThrow(CANCELLED);
  });

  it('refuses a model answer of the wrong size and a matrix it cannot undo', async () => {
    const { noisy } = photo(100, 100, 0);
    await expect(denoiseRawnind(noisy, IDENTITY, async () => new Float32Array(10), { yieldEach: now })).rejects.toThrow(/unexpected size/);
    expect(() => invert3([1, 2, 3, 2, 4, 6, 0, 0, 1])).toThrow(/inverted/);
    const inv = invert3(CAM);
    const back = [0, 1, 2].map((r) => [0, 1, 2].map((c) => inv[3 * r]! * CAM[c]! + inv[3 * r + 1]! * CAM[3 + c]! + inv[3 * r + 2]! * CAM[6 + c]!));
    back.flat().forEach((v, i) => expect(v).toBeCloseTo(IDENTITY[i]!, 9));
  });
});
