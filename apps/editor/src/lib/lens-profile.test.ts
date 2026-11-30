import type { LensCorrection, LensQuery } from '@immich-raw/lens';
import { describe, expect, it } from 'vitest';
import { pickLensProfile } from './lens-profile.ts';

const q: LensQuery = { cameraMake: 'Google', cameraModel: 'Pixel 8', lens: '', focalLength: 6.9, aperture: 1.7, width: 4080, height: 3072 };
const shading = { width: 8, height: 8, gains: new Float32Array(8 * 8 * 3).fill(1.2) };
const geometry: LensCorrection['geometry'] = { center: [0.5, 0.5], scale: [1, 1], poly: [[1, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]] };

describe('pickLensProfile with lens shading', () => {
  it('uses a DNG that has only lens shading on its own', () => {
    const pick = pickLensProfile(null, q, { source: 'DNG opcodes', geometry: null, vignetting: null, shading }, '');
    expect(pick.profile).toEqual({ source: 'DNG opcodes', geometry: null, vignetting: null, shading });
    expect(pick.label).toBe('Lens shading from the DNG');
  });

  it("keeps the shading in the DNG's own lens correction", () => {
    const dng: LensCorrection = { source: 'DNG opcodes', geometry, vignetting: null, shading };
    expect(pickLensProfile(null, q, dng, '').profile?.shading).toBe(shading);
  });

  it('has no profile without anything', () => {
    expect(pickLensProfile(null, q, null, '').profile).toBeNull();
  });
});
