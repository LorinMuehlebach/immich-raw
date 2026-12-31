import { RAWNIND_PAD, RAWNIND_SIDE } from '@immich-raw/ai';
import { describe, expect, it } from 'vitest';
import { DENOISE_PATCH, DENOISE_PATCH_MARGIN, cropRgb16, previewCropRect } from './ai-denoise.ts';

describe('AI Denoise preview crop', () => {
  it('adds the model context around the source, within the decode', () => {
    expect(previewCropRect({ x: 1000, y: 800, w: 190, h: 190 }, 6000, 4000)).toEqual({ x: 1000 - RAWNIND_PAD, y: 800 - RAWNIND_PAD, w: 190 + 2 * RAWNIND_PAD, h: 190 + 2 * RAWNIND_PAD });
    expect(previewCropRect({ x: 10, y: 3900, w: 100, h: 100 }, 6000, 4000)).toEqual({ x: 0, y: 3900 - RAWNIND_PAD, w: 110 + RAWNIND_PAD, h: 100 + RAWNIND_PAD });
  });

  it('fits a straight square in one model run', () => {
    const side = DENOISE_PATCH + 2 * DENOISE_PATCH_MARGIN + 2 * RAWNIND_PAD;
    expect(side).toBeLessThanOrEqual(RAWNIND_SIDE - 2 * RAWNIND_PAD);
  });

  it('crops interleaved RGB16', () => {
    const image = { width: 4, data: Uint16Array.from({ length: 4 * 3 * 3 }, (_, i) => i) };
    // Pixels (1, 1) and (2, 1).
    expect([...cropRgb16(image, { x: 1, y: 1, w: 2, h: 1 })]).toEqual([15, 16, 17, 18, 19, 20]);
  });
});
