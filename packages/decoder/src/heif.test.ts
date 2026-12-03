import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEIF_DECODER, UnsupportedHeifError, decodeHeic, heifColourSpace, iccColourSpace, isHeic, readHeifInfo, srgbToLinear, type HeifImage, type LibHeif } from './heif.ts';
import { ImageSession } from './image.ts';

// The fixtures come from fixtures/heif/make.py: 48 x 32, patches red | green over grey | white.
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/heif/${name}`, import.meta.url)));
const loadLib = async (): Promise<LibHeif> => {
  const mod = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs' as string)) as { default: () => LibHeif };
  return mod.default();
};

/** The pixel at the centre of a patch, as 0..1 linear values. */
const patch = (img: HeifImage, col: 0 | 1, row: 0 | 1) => {
  const x = col * 24 + 12;
  const y = row * 16 + 8;
  const i = (y * img.width + x) * 3;
  return [img.data[i]! / 65535, img.data[i + 1]! / 65535, img.data[i + 2]! / 65535];
};
const apply = (m: number[][], v: number[]) => m.map((r) => r[0]! * v[0]! + r[1]! * v[1]! + r[2]! * v[2]!);

/** Display P3 and BT.2020 red, green and white in linear sRGB (from their primaries, D65). */
const P3_RED = [1.2249, -0.0421, -0.0196];
const P3_GREEN = [-0.2247, 1.0419, -0.0786];
const BT2020_RED = [1.6605, -0.1246, -0.0182];

const close = (got: number[], want: number[], digits = 2) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, digits));
/** Decoded pixels: RGB -> YCbCr -> RGB in the codec costs a code or two even when lossless. */
const near = (got: number[], want: number[], tol = 0.02) => got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThan(tol));

describe('isHeic', () => {
  it('knows HEIC by its brands, and leaves AVIF and other files to the browser', () => {
    expect(isHeic(fixture('p3-icc-8bit.heic'))).toBe(true);
    const ftyp = (major: string, ...compatible: string[]) => {
      const brands = [major, '\0\0\0\0', ...compatible].join('');
      const size = 8 + brands.length;
      return new Uint8Array([0, 0, 0, size, ...new TextEncoder().encode('ftyp' + brands), 0, 0, 0, 0]);
    };
    expect(isHeic(ftyp('mif1', 'mif1', 'heic'))).toBe(true);
    expect(isHeic(ftyp('avif', 'mif1', 'miaf'))).toBe(false);
    expect(isHeic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
  });
});

describe('readHeifInfo', () => {
  it('finds the primary image’s colour box and bit depth', () => {
    expect(readHeifInfo(fixture('srgb-nclx-8bit.heic'))).toEqual({ colour: { kind: 'nclx', primaries: 1, transfer: 13, matrix: 6, fullRange: true }, bits: 8 });
    expect(readHeifInfo(fixture('bt2020-nclx-10bit.heic'))).toEqual({ colour: { kind: 'nclx', primaries: 9, transfer: 13, matrix: 6, fullRange: true }, bits: 10 });
    const icc = readHeifInfo(fixture('p3-icc-8bit.heic'));
    expect(icc.bits).toBe(8);
    expect(icc.colour?.kind).toBe('icc');
  });

  it('says nothing about a file without boxes it knows', () => {
    expect(readHeifInfo(new Uint8Array(32))).toEqual({ colour: null, bits: null });
  });
});

describe('colour spaces', () => {
  it('reads sRGB nclx as the identity with the sRGB curve', () => {
    const s = heifColourSpace({ kind: 'nclx', primaries: 1, transfer: 13, matrix: 6, fullRange: true });
    expect(s.toSrgb).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(s.toLinear[0](0.5)).toBeCloseTo(srgbToLinear(0.5), 10);
  });

  it('takes Display P3 and BT.2020 primaries to sRGB, white staying white', () => {
    const p3 = heifColourSpace({ kind: 'nclx', primaries: 12, transfer: 13, matrix: 6, fullRange: true });
    close(apply(p3.toSrgb, [1, 0, 0]), P3_RED, 3);
    close(apply(p3.toSrgb, [1, 1, 1]), [1, 1, 1], 3);
    const bt2020 = heifColourSpace({ kind: 'nclx', primaries: 9, transfer: 13, matrix: 9, fullRange: true });
    close(apply(bt2020.toSrgb, [1, 0, 0]), BT2020_RED, 3);
  });

  it('refuses HDR transfers and unknown primaries', () => {
    expect(() => heifColourSpace({ kind: 'nclx', primaries: 9, transfer: 16, matrix: 9, fullRange: true })).toThrow(UnsupportedHeifError);
    expect(() => heifColourSpace({ kind: 'nclx', primaries: 9, transfer: 18, matrix: 9, fullRange: true })).toThrow(UnsupportedHeifError);
    expect(() => heifColourSpace({ kind: 'nclx', primaries: 5, transfer: 13, matrix: 6, fullRange: true })).toThrow(UnsupportedHeifError);
  });

  it('reads a matrix/TRC ICC profile: Display P3 through D50 and back', () => {
    const info = readHeifInfo(fixture('p3-icc-8bit.heic'));
    if (info.colour?.kind !== 'icc') throw new Error('no ICC profile');
    const s = iccColourSpace(info.colour.profile);
    expect(s.name).toBe('Test Display P3');
    close(apply(s.toSrgb, [1, 0, 0]), P3_RED, 2);
    close(apply(s.toSrgb, [1, 1, 1]), [1, 1, 1], 3);
    // The parametric sRGB curve (type 3).
    for (const v of [0.02, 0.2, 0.5, 1]) expect(s.toLinear[1](v)).toBeCloseTo(srgbToLinear(v), 4);
  });

  it('refuses what isn’t an RGB ICC profile', () => {
    expect(() => iccColourSpace(new Uint8Array(200))).toThrow(UnsupportedHeifError);
  });
});

describe('decodeHeic (libheif)', () => {
  it('decodes 8-bit Display P3 to linear P3 with its matrix', async () => {
    const img = await decodeHeic(await loadLib(), fixture('p3-icc-8bit.heic'));
    expect([img.width, img.height, img.bits, img.space]).toEqual([48, 32, 8, 'Test Display P3']);
    near(patch(img, 0, 0), [1, 0, 0]);
    near(patch(img, 1, 0), [0, 1, 0]);
    near(patch(img, 0, 1), [srgbToLinear(128 / 255), srgbToLinear(128 / 255), srgbToLinear(128 / 255)], 0.005);
    near(patch(img, 1, 1), [1, 1, 1]);
    near(apply(img.toSrgb, patch(img, 0, 0)), P3_RED, 0.03);
  });

  it('keeps 10 bits', async () => {
    const img = await decodeHeic(await loadLib(), fixture('bt2020-nclx-10bit.heic'));
    expect([img.width, img.height, img.bits, img.space]).toEqual([48, 32, 10, 'BT.2020']);
    const grey = srgbToLinear(512 / 1023);
    near(patch(img, 0, 1), [grey, grey, grey], 0.002);
    near(apply(img.toSrgb, patch(img, 0, 0)), BT2020_RED, 0.03);
  });

  it('leaves sRGB files as they are', async () => {
    const img = await decodeHeic(await loadLib(), fixture('srgb-nclx-8bit.heic'));
    expect(img.space).toBe('sRGB');
    near(patch(img, 1, 1), [1, 1, 1]);
  });

  it('refuses an HDR (PQ) file before decoding it', async () => {
    await expect(decodeHeic(await loadLib(), fixture('pq-nclx-10bit.heic'))).rejects.toBeInstanceOf(UnsupportedHeifError);
  });
});

describe('ImageSession.fromHeif', () => {
  it('is a P3 "camera": rgb_cam takes it to sRGB, white balance stays neutral', async () => {
    const img = await decodeHeic(await loadLib(), fixture('p3-icc-8bit.heic'));
    const s = ImageSession.fromHeif(img, { make: 'Apple', model: 'iPhone 16 Pro' });
    expect(s.decoder).toEqual(HEIF_DECODER);
    expect(s.meta.rendered).toBe(true);
    expect(s.meta.make).toBe('Apple');
    expect([s.meta.width, s.meta.height, s.half.width, s.half.height]).toEqual([48, 32, 24, 16]);
    close(apply(s.meta.rgbCam, [1, 0, 0]), P3_RED);
    // cam_xyz · (sRGB -> XYZ) · rgb_cam is the identity: D65 white is the camera's white.
    const srgbToXyz = [
      [0.4124564, 0.3575761, 0.1804375],
      [0.2126729, 0.7151522, 0.072175],
      [0.0193339, 0.119192, 0.9503041],
    ];
    const d65 = apply(srgbToXyz, [1, 1, 1]);
    close(apply(s.meta.camXyz.slice(0, 3), d65), [1, 1, 1], 3);
  });
});
