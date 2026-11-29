import { describe, expect, it } from 'vitest';
import { captureUtc, formatCorrection, formatOffset, matchTime, parseCorrection, zoneOffsetMinutes } from './match.ts';
import type { TrackPoint } from './tracks.ts';

const T0 = Date.parse('2024-06-01T08:00:00Z');
const track: TrackPoint[] = [
  { t: T0, lat: 46.0, lon: 7.0, ele: 1000 },
  { t: T0 + 60_000, lat: 46.1, lon: 7.2, ele: 1100 },
  // A 20-minute gap (the phone was off).
  { t: T0 + 21 * 60_000, lat: 47.0, lon: 8.0 },
];

describe('matchTime', () => {
  it('interpolates between points close in time', () => {
    expect(matchTime(track, T0 + 15_000)).toEqual({ lat: 46.025, lon: 7.05, ele: 1025, offsetSec: 15, interpolated: true });
  });

  it('is exact on a point', () => {
    expect(matchTime(track, T0 + 60_000)).toEqual({ lat: 46.1, lon: 7.2, ele: 1100, offsetSec: 0, interpolated: false });
  });

  it('takes the nearest point across a gap, if it is close enough', () => {
    expect(matchTime(track, T0 + 3 * 60_000)).toMatchObject({ lat: 46.1, lon: 7.2, offsetSec: 120, interpolated: false });
    expect(matchTime(track, T0 + 19 * 60_000)).toMatchObject({ lat: 47, lon: 8, offsetSec: 120 });
    expect(matchTime(track, T0 + 11 * 60_000)).toBeNull();
  });

  it('works before the first and after the last point within the limit', () => {
    expect(matchTime(track, T0 - 60_000)).toMatchObject({ lat: 46, offsetSec: 60 });
    expect(matchTime(track, T0 - 10 * 60_000)).toBeNull();
    expect(matchTime(track, T0 + 26 * 60_000, { maxGapSec: 600 })).toMatchObject({ lat: 47 });
    expect(matchTime([], T0)).toBeNull();
  });

  it('interpolates across the antimeridian the short way', () => {
    const pts: TrackPoint[] = [
      { t: 0, lat: 0, lon: 179 },
      { t: 10_000, lat: 0, lon: -179 },
    ];
    expect(matchTime(pts, 2_500)!.lon).toBeCloseTo(179.5, 6);
    expect(matchTime(pts, 7_500)!.lon).toBeCloseTo(-179.5, 6);
  });
});

describe('capture times', () => {
  const photo = { local: '2024-06-01T10:00:30.000Z', original: '2024-06-01T08:00:30.000Z', zone: 'UTC+2' };

  it("uses the photo's own zone, else the fallback zone", () => {
    const clock = { mode: 'photo' as const, fallbackMinutes: 60, correctionSec: 0 };
    expect(captureUtc(photo, clock)).toBe(Date.parse('2024-06-01T08:00:30Z'));
    expect(captureUtc({ local: photo.local, original: photo.local, zone: null }, clock)).toBe(Date.parse('2024-06-01T09:00:30Z'));
  });

  it('uses one zone for every photo, and corrects the clock', () => {
    expect(captureUtc(photo, { mode: 'fixed', fallbackMinutes: -300, correctionSec: -30 })).toBe(Date.parse('2024-06-01T15:00:00Z'));
    expect(captureUtc({ local: null }, { mode: 'fixed', fallbackMinutes: 0, correctionSec: 0 })).toBeNull();
  });

  it('reads zone names and offsets', () => {
    const summer = Date.parse('2024-07-01T12:00:00Z');
    expect(zoneOffsetMinutes('UTC+2', summer)).toBe(120);
    expect(zoneOffsetMinutes('UTC-03:30', summer)).toBe(-210);
    expect(zoneOffsetMinutes('+0545', summer)).toBe(345);
    expect(zoneOffsetMinutes('UTC', summer)).toBe(0);
    expect(zoneOffsetMinutes('Europe/Zurich', summer)).toBe(120);
    expect(zoneOffsetMinutes('Europe/Zurich', Date.parse('2024-01-15T12:00:00Z'))).toBe(60);
    expect(zoneOffsetMinutes('Not/AZone', summer)).toBeNull();
    expect(zoneOffsetMinutes(null, summer)).toBeNull();
  });

  it('formats and reads offsets and clock corrections', () => {
    expect(formatOffset(330)).toBe('+5:30');
    expect(formatOffset(-60)).toBe('-1:00');
    expect(parseCorrection('1:02:03')).toBe(3723);
    expect(parseCorrection('-0:30')).toBe(-30);
    expect(parseCorrection('+90')).toBe(90);
    expect(parseCorrection('1:2')).toBeNull();
    expect(formatCorrection(-30)).toBe('-0:00:30');
    expect(formatCorrection(3723)).toBe('+1:02:03');
  });
});
