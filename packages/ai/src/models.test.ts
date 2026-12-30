import { describe, expect, it } from 'vitest';
import { previewSide, upscaler } from './models.ts';

describe('tile sides', () => {
  it('adds the context to a preview patch, or takes the fixed size', () => {
    expect(previewSide(upscaler('sharp', 4), 128)).toBe(176);
    expect(previewSide(upscaler('natural', 2), 128)).toBe(512);
    expect(previewSide(upscaler('natural', 4), 128)).toBe(256);
  });
});
