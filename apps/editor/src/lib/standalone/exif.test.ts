// The EXIF reader of the standalone editor, against the EXIF the export writes (jpeg-segments.ts).
import { buildExifTiff, insertExif } from '@immich-raw/pipeline';
import { describe, expect, it } from 'vitest';
import { captureTimes, exposureText, readExif } from './exif.ts';

const EMPTY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

describe('readExif', () => {
  it("reads what the export writes into a JPEG", () => {
    const jpeg = insertExif(EMPTY_JPEG, {
      make: 'FUJIFILM',
      model: 'X-T5',
      lensModel: 'XF33mmF1.4 R LM WR',
      fNumber: 2.8,
      exposureTime: 1 / 250,
      iso: 400,
      focalLength: 33,
      dateTimeOriginal: '2024:06:01 18:30:05',
      offsetTimeOriginal: '+02:00',
      gps: { latitude: 47.3769, longitude: -8.5417 },
      imageDescription: 'Lake',
    });
    const e = readExif(jpeg)!;
    expect(e).toMatchObject({ make: 'FUJIFILM', model: 'X-T5', lensModel: 'XF33mmF1.4 R LM WR', iso: 400, focalLength: 33, dateTimeOriginal: '2024:06:01 18:30:05', offsetTimeOriginal: '+02:00', description: 'Lake' });
    expect(e.fNumber).toBeCloseTo(2.8, 3);
    expect(e.exposureTime).toBeCloseTo(1 / 250, 6);
    expect(e.latitude).toBeCloseTo(47.3769, 3);
    expect(e.longitude).toBeCloseTo(-8.5417, 3);
  });

  it('reads a bare TIFF (as a DNG, NEF or ARW starts)', () => {
    const e = readExif(buildExifTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z 7', iso: 64 }));
    expect(e).toMatchObject({ make: 'NIKON CORPORATION', model: 'NIKON Z 7', iso: 64 });
  });

  it('reads a big-endian TIFF', () => {
    // MM, 42, IFD0 at 8 with one entry: Make = "Canon".
    const b = new Uint8Array(64);
    const v = new DataView(b.buffer);
    b.set([0x4d, 0x4d, 0, 42]);
    v.setUint32(4, 8);
    v.setUint16(8, 1);
    v.setUint16(10, 0x010f);
    v.setUint16(12, 2);
    v.setUint32(14, 6);
    v.setUint32(18, 30);
    b.set(new TextEncoder().encode('Canon\0'), 30);
    expect(readExif(b)).toEqual({ make: 'Canon' });
  });

  it('gives null for files without EXIF and for broken ones', () => {
    expect(readExif(EMPTY_JPEG)).toBeNull();
    expect(readExif(new Uint8Array([1, 2, 3]))).toBeNull();
    const cut = insertExif(EMPTY_JPEG, { make: 'X', dateTimeOriginal: '2024:06:01 18:30:05' }).slice(0, 40);
    expect(() => readExif(cut)).not.toThrow();
  });
});

describe('captureTimes', () => {
  it('reads the camera clock as Immich keeps it: local time, the moment and the zone', () => {
    expect(captureTimes('2024:06:01 18:30:05', '+02:00')).toEqual({ local: '2024-06-01T18:30:05.000Z', utc: '2024-06-01T16:30:05.000Z', timeZone: 'UTC+02:00' });
    expect(captureTimes('2024:06:01 18:30:05', '-05:30')?.utc).toBe('2024-06-02T00:00:05.000Z');
  });

  it('without an offset the moment is the local time', () => {
    expect(captureTimes('2024:06:01 18:30:05', undefined)).toEqual({ local: '2024-06-01T18:30:05.000Z', utc: '2024-06-01T18:30:05.000Z', timeZone: null });
  });

  it('gives null for a missing or empty date', () => {
    expect(captureTimes(undefined, undefined)).toBeNull();
    expect(captureTimes('0000:00:00 00:00:00', undefined)).toBeNull();
  });
});

describe('exposureText', () => {
  it('writes exposure times as Immich does', () => {
    expect(exposureText(1 / 250)).toBe('1/250');
    expect(exposureText(0.5)).toBe('0.5');
    expect(exposureText(2)).toBe('2');
    expect(exposureText(0)).toBeNull();
  });
});
