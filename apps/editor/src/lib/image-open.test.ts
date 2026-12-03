import { describe, expect, it } from 'vitest';
import { previewExplanation } from './image-open.ts';

const opened = { width: 1920, height: 1440 };
const original = { width: 4032, height: 3024 };

describe('previewExplanation', () => {
  it('says the browser can’t read the format (TIFF, ...)', () => {
    expect(previewExplanation('scan.tif', opened, original)).toBe("This browser can't read TIFF files, so you are editing Immich's 1920 × 1440 JPEG of it (the original is 4032 × 3024).");
  });

  it('warns when the device has no HEVC decoder, and where the original opens', () => {
    const text = previewExplanation('IMG_1.HEIC', opened, original, 'no-hevc', 'device');
    expect(text).toContain("It has no HEVC decoder the browser can use, so you are editing Immich's 1920 × 1440 JPEG of it (the original is 4032 × 3024), with its colours reduced to sRGB.");
    expect(text).toContain('Safari');
    expect(text).toContain('Your administrator can also allow a downloaded HEIC decoder');
    // Already allowed: nothing to ask for.
    expect(previewExplanation('IMG_1.HEIC', opened, original, 'no-hevc', 'libheif')).not.toContain('administrator');
  });

  it('names the other reasons', () => {
    expect(previewExplanation('a.heic', opened, undefined, 'download')).toMatch(/^The HEIC decoder could not be downloaded, so you are editing Immich's 1920 × 1440 JPEG of it\./);
    expect(previewExplanation('a.heic', opened, undefined, 'hdr')).toBe("HDR HEIC photos can't be decoded yet, so you are editing Immich's 1920 × 1440 JPEG of it.");
    expect(previewExplanation('a.heic', opened, undefined, 'off')).toBe("HEIC decoding is turned off on this server, so you are editing Immich's 1920 × 1440 JPEG of it.");
  });
});
