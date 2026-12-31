// JPEG XL DNGs rewritten for LibRaw (jxl.ts), with the real decoder (packages/jxl, WebAssembly
// libjxl in Node) on the fixtures of fixtures/jxl/make_jxl_dngs.py.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import createJxl from '../../jxl/lib/jxl.js';
import { decodeCodestreams } from '../../jxl/lib/decode.js';
import { decompressJxlDng, interleavedIndex, jxlRawIfd, type DecodeJxlTiles } from './jxl.ts';
import { decodeRawImage, readDng, tagValue, tagValues } from './reader.ts';
import { TAG } from './tags.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/jxl/${name}`, import.meta.url)));
const module = createJxl();
const decode: DecodeJxlTiles = async (codestreams) => decodeCodestreams(await module, codestreams);

// As make_jxl_dngs.py writes them.
const cfaValue = (x: number, y: number) => 512 + ((x * 37 + y * 91 + ((x * y) % 13)) % 15000);
const linearValue = (x: number, y: number, c: number) => (x * 29 + y * 53 + c * 701) % 4096;

describe('interleavedIndex', () => {
  it('finds a sample in a tile stored field by field', () => {
    // 5 rows in 2 fields: stored rows 0, 2, 4 | 1, 3.
    expect([0, 1, 2, 3, 4].map((y) => interleavedIndex(0, y, 1, 5, 2, 1))).toEqual([0, 3, 1, 4, 2]);
    // Columns too, and no change without factors.
    expect(interleavedIndex(1, 0, 4, 1, 1, 2)).toBe(2);
    expect(interleavedIndex(3, 2, 4, 3, 1, 1)).toBe(11);
  });
});

describe('jxlRawIfd', () => {
  it('finds JPEG XL raws and nothing else', () => {
    expect(jxlRawIfd(fixture('cfa-lossless.dng'))).not.toBeNull();
    expect(jxlRawIfd(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(jxlRawIfd(new Uint8Array(4))).toBeNull();
  });

  it('leaves other files as they are', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    expect(await decompressJxlDng(jpeg, decode)).toBe(jpeg);
  });
});

describe('decompressJxlDng', () => {
  it('a lossless mosaic with interleaved rows and columns: every sample, in place, uncompressed', async () => {
    const src = fixture('cfa-lossless.dng');
    const out = await decompressJxlDng(src, decode);
    const dng = readDng(out);
    const raw = dng.raw!;
    expect(tagValue(raw, TAG.Compression)).toBe(1);
    expect(tagValue(raw, 50975)).toBe(1);
    expect(tagValue(raw, 52547)).toBe(1);
    // The camera's own tags stay.
    expect(tagValue(raw, TAG.BlackLevel)).toBe(512);
    expect(tagValue(raw, TAG.WhiteLevel)).toBe(16383);
    expect(out.length).toBeGreaterThan(src.length); // the tiles follow the file, uncompressed
    const img = decodeRawImage(dng);
    expect([img.width, img.height, img.samplesPerPixel]).toEqual([128, 96, 1]);
    let wrong = 0;
    for (let y = 0; y < 96; y++) for (let x = 0; x < 128; x++) if (img.data[y * 128 + x] !== cfaValue(x, y)) wrong++;
    expect(wrong).toBe(0);
  });

  it('lossless linear RGB in strips, 12-bit samples kept in their units', async () => {
    const out = await decompressJxlDng(fixture('linear-lossless.dng'), decode);
    const dng = readDng(out);
    expect(tagValues(dng.raw, TAG.BitsPerSample)).toEqual([16, 16, 16]);
    expect(tagValues(dng.raw, TAG.WhiteLevel)).toEqual([4095, 4095, 4095]);
    const img = decodeRawImage(dng);
    let wrong = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) for (let c = 0; c < 3; c++) if (img.data[(y * 96 + x) * 3 + c] !== linearValue(x, y, c)) wrong++;
    expect(wrong).toBe(0);
  });

  it('lossy (XYB): linear sRGB, and the colour tags of an sRGB camera instead of the phone’s', async () => {
    const out = await decompressJxlDng(fixture('linear-lossy.dng'), decode);
    const dng = readDng(out);
    const ifd = dng.raw!;
    expect(tagValues(ifd, TAG.AsShotNeutral)).toEqual([1, 1, 1]);
    expect(tagValue(ifd, TAG.BaselineExposure)).toBe(0);
    expect(tagValues(ifd, TAG.BlackLevel)).toEqual([0, 0, 0]);
    expect(tagValues(ifd, TAG.WhiteLevel)).toEqual([65535, 65535, 65535]);
    const m = tagValues(ifd, TAG.ColorMatrix1)!;
    [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252].forEach((v, i) => expect(m[i]).toBeCloseTo(v, 5));
    const img = decodeRawImage(dng);
    const px = (x: number, y: number) => [0, 1, 2].map((c) => img.data[(y * 96 + x) * 3 + c]! / 65535);
    // The grey half is grey (with the phone's white balance applied it would be magenta).
    const grey = px(40, 10);
    for (const v of grey) expect(v).toBeCloseTo(0.18, 2);
    const red = px(10, 50);
    expect(red[0]).toBeGreaterThan(0.5);
    expect(red[1]).toBeLessThan(0.1);
  });
});
