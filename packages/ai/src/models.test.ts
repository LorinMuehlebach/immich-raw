import { describe, expect, it } from 'vitest';
import { previewSide, tileSide, upscaler } from './models.ts';

describe('tile sides', () => {
  it('gives the denoise model (SCUNet) multiples of 64 only', () => {
    const u = upscaler('denoise', 1);
    // 128 + 2 x 16 = 160 fails in the model (8 px windows at 1/8 size).
    expect(previewSide(u, 128)).toBe(192);
    expect(previewSide(u, 32)).toBe(64);
    expect(tileSide(u, false) % 64).toBe(0);
    expect(tileSide(u, true) % 64).toBe(0);
  });

  it('keeps the other models as they were', () => {
    expect(previewSide(upscaler('sharp', 4), 128)).toBe(176);
    expect(previewSide(upscaler('natural', 2), 128)).toBe(512);
    expect(previewSide(upscaler('natural', 4), 128)).toBe(256);
  });
});
