import { describe, expect, it } from 'vitest';
import { fallbackNotes, fallbackWarning, previewExplanation } from './image-open.ts';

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

describe('export warnings', () => {
  it('warns for one photo rendered from Immich’s JPEG', () => {
    expect(fallbackWarning({ fileName: 'IMG_1.HEIC', width: 1920, height: 1440, heicFailure: 'no-hevc' })).toBe(
      "IMG_1.HEIC was rendered from Immich's 1920 × 1440 JPEG of it, not the original: this device can't decode HEIC.",
    );
  });

  it('groups a batch by reason, naming the first three', () => {
    const heic = (n: number) => ({ fileName: `IMG_${n}.HEIC`, width: 1920, height: 1440, heicFailure: 'no-hevc' as const });
    expect(fallbackNotes([heic(1), heic(2), heic(3), heic(4), heic(5), { fileName: 'scan.tif', width: 1440, height: 1080 }])).toEqual([
      "5 photos were rendered from Immich's smaller JPEGs, not the originals (IMG_1.HEIC, IMG_2.HEIC, IMG_3.HEIC and 2 more): this device can't decode HEIC.",
      "scan.tif was rendered from Immich's smaller JPEG of it, not the original: this browser can't read TIFF files.",
    ]);
    expect(fallbackNotes([])).toEqual([]);
  });
});
