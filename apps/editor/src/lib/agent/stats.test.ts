import { describe, expect, it } from 'vitest';
import { imageStats } from './stats.ts';

function solid(w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...rgb, 255], i * 4);
  return d;
}

describe('imageStats', () => {
  it('puts middle grey near 0 EV and finds nothing clipped', () => {
    // sRGB 118 is 18 % linear.
    const s = imageStats(solid(4, 4, [118, 118, 118]), 4, 4);
    expect(Math.abs(s.medianEv)).toBeLessThan(0.05);
    expect(s.clipped.highlights).toBe(0);
    expect(s.clipped.shadows).toBe(0);
    expect(s.saturation).toBe(0);
    expect(s.cast).toEqual({ redMinusGreen: 0, blueMinusGreen: 0 });
    expect(s.histogram.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
  });

  it('counts blown and crushed pixels per channel', () => {
    const d = solid(2, 2, [255, 255, 255]);
    d.set([0, 0, 0, 255], 4); // one black
    d.set([255, 100, 50, 255], 8); // red clipped only
    const s = imageStats(d, 2, 2);
    expect(s.clipped.highlights).toBe(0.75);
    expect(s.clipped.shadows).toBe(0.25);
    expect(s.clipped.red).toBe(0.75);
    expect(s.clipped.blue).toBe(0.5);
  });

  it('reports a warm cast on midtones', () => {
    const s = imageStats(solid(2, 2, [160, 120, 90]), 2, 2);
    expect(s.cast.redMinusGreen).toBe(40);
    expect(s.cast.blueMinusGreen).toBe(-30);
    expect(s.medianEv).toBeGreaterThan(0);
  });
});
