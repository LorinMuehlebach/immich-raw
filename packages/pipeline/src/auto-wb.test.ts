import { describe, expect, it } from 'vitest';
import { autoWhiteBalance, type AutoWbCamera } from './auto-wb.ts';
import { multipliersForTempTint, tempTintForMultipliers, type Vec3 } from './color/index.ts';
import type { SourceImage } from './renderer.ts';

// A camera that sees sRGB, as-shot at 5500 K.
const XYZ_TO_SRGB = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057];
const camMul: Vec3 = multipliersForTempTint(XYZ_TO_SRGB, 5500, 0);
const cam: AutoWbCamera = { camMul, camXyz: XYZ_TO_SRGB, asShot: tempTintForMultipliers(XYZ_TO_SRGB, camMul) };

/** The decoded colour (as-shot WB applied, G = 1) of a grey surface under a light of temp K. */
function greyUnder(temp: number, tint = 0): Vec3 {
  const m = multipliersForTempTint(XYZ_TO_SRGB, temp, tint);
  return [camMul[0] / m[0], 1, camMul[2] / m[2]];
}

/** Deterministic noise 0..1. */
function random(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * An image in horizontal bands: each [colour, share of the rows, textured]. Textured bands vary
 * in brightness from pixel to pixel; smooth ones only change slowly across the band.
 */
function image(bands: [Vec3, number, boolean][], width = 300, height = 200): SourceImage {
  const data = new Uint16Array(width * height * 3);
  const rnd = random(7);
  let y0 = 0;
  for (const [colour, share, textured] of bands) {
    const y1 = Math.min(height, Math.round(y0 + share * height));
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < width; x++) {
        const level = textured ? 0.08 + 0.25 * rnd() : 0.2 + 0.05 * (x / width);
        const i = (y * width + x) * 3;
        for (let c = 0; c < 3; c++) data[i + c] = Math.round(Math.min(1, level * colour[c]!) * 65535);
      }
    }
    y0 = y1;
  }
  return { width, height, data };
}

describe('autoWhiteBalance', () => {
  it('finds the light of a grey scene', () => {
    const tt = autoWhiteBalance(image([[greyUnder(4300), 1, true]]), cam)!;
    expect(tt.temp).toBeGreaterThan(4200);
    expect(tt.temp).toBeLessThan(4400);
    expect(Math.abs(tt.tint)).toBeLessThan(2);
  });

  it('keeps near as shot on a photo of grass', () => {
    // A lawn would be "grey" only under a strongly magenta-corrected light, which isn't a candidate.
    const grass: Vec3 = [0.55, 1, 0.3];
    const tt = autoWhiteBalance(image([[grass, 0.95, true], [greyUnder(5300), 0.05, true]]), cam)!;
    expect(Math.abs(tt.tint - cam.asShot.tint)).toBeLessThan(5);
    expect(tt.temp).toBeGreaterThan(5000);
    expect(tt.temp).toBeLessThan(6000);
  });

  it('goes by textured grey things, not a large smooth sky', () => {
    const tt = autoWhiteBalance(image([[greyUnder(9000), 0.7, false], [greyUnder(5000), 0.3, true]]), cam)!;
    expect(tt.temp).toBeGreaterThan(4800);
    expect(tt.temp).toBeLessThan(5200);
  });

  it('leaves out clipped and black pixels', () => {
    const tt = autoWhiteBalance(image([[[4, 4, 1], 0.4, true], [[0.001, 0.001, 0.003], 0.2, true], [greyUnder(4800), 0.4, true]]), cam)!;
    expect(tt.temp).toBeGreaterThan(4600);
    expect(tt.temp).toBeLessThan(5000);
  });

  it('gives up on a photo with nothing usable', () => {
    expect(autoWhiteBalance(image([[[5, 5, 5], 1, false]]), cam)).toBeNull();
    expect(autoWhiteBalance({ width: 0, height: 0, data: new Uint16Array(0) }, cam)).toBeNull();
  });
});
