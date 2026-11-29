import type { TrackPoint } from '@immich-raw/geo';
import type { AssetResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import { defaultZoneMinutes, geoAsset, planGeotag, thinPoints, type GeoAsset } from './geotag.ts';

const T0 = Date.parse('2024-06-01T08:00:00Z');
const track: TrackPoint[] = [
  { t: T0, lat: 46, lon: 7 },
  { t: T0 + 60_000, lat: 46.1, lon: 7.1 },
];

const photo = (id: string, local: string | null, extra: Partial<GeoAsset> = {}): GeoAsset => ({ id, name: `${id}.dng`, local, original: null, zone: null, lat: null, lon: null, ...extra });
const clock = { mode: 'fixed' as const, fallbackMinutes: 120, correctionSec: 0 };

describe('planGeotag', () => {
  it('matches photos by their capture time in the chosen zone', () => {
    const plan = planGeotag(
      [
        photo('a', '2024-06-01T10:00:30.000Z'),
        photo('b', '2024-06-01T10:00:30.000Z', { lat: 1, lon: 2 }),
        photo('c', null),
        photo('d', '2024-06-01T13:00:00.000Z'),
      ],
      track,
      clock,
      { maxGapSec: 300 },
      false,
    );
    expect(plan.rows.map((r) => r.status)).toEqual(['match', 'located', 'no-time', 'no-match']);
    expect(plan.rows[0]!.match).toMatchObject({ lat: 46.05, lon: 7.05, interpolated: true });
    expect(plan.rows[1]!.match).not.toBeNull();
    expect(plan.writes).toBe(1);
    expect(plan.counts).toEqual({ match: 1, located: 1, 'no-time': 1, 'no-match': 1 });
    expect(plan.trackSpan).toEqual([T0, T0 + 60_000]);
    expect(plan.photoSpan).toEqual([T0 + 30_000, Date.parse('2024-06-01T11:00:00Z')]);
  });

  it('replaces positions when asked to', () => {
    const plan = planGeotag([photo('b', '2024-06-01T10:00:30.000Z', { lat: 1, lon: 2 })], track, clock, { maxGapSec: 300 }, true);
    expect(plan.rows[0]!.status).toBe('match');
    expect(plan.writes).toBe(1);
  });
});

describe('geoAsset', () => {
  it("reads Immich's fields and treats 0, 0 as no position", () => {
    const a = {
      id: 'x',
      originalFileName: 'x.dng',
      localDateTime: '2024-06-01T10:00:00.000Z',
      exifInfo: { dateTimeOriginal: '2024-06-01T08:00:00.000Z', timeZone: 'Europe/Zurich', latitude: 0, longitude: 0 },
    } as unknown as AssetResponseDto;
    expect(geoAsset(a)).toEqual({ id: 'x', name: 'x.dng', local: '2024-06-01T10:00:00.000Z', original: '2024-06-01T08:00:00.000Z', zone: 'Europe/Zurich', lat: null, lon: null });
  });
});

describe('defaultZoneMinutes', () => {
  it('takes the zone most photos name', () => {
    const at = { local: '2024-06-01T10:00:00.000Z', original: '2024-06-01T08:00:00.000Z' };
    expect(defaultZoneMinutes([photo('a', at.local, { ...at, zone: 'UTC+2' }), photo('b', at.local, { ...at, zone: 'Europe/Zurich' }), photo('c', at.local, { ...at, zone: 'UTC-5' })])).toBe(120);
  });

  it("falls back to the browser's zone", () => {
    const local = '2024-06-01T10:00:00.000Z';
    expect(defaultZoneMinutes([photo('a', local)])).toBe(-new Date(Date.parse(local)).getTimezoneOffset());
  });
});

describe('thinPoints', () => {
  it('keeps both ends', () => {
    const pts = Array.from({ length: 1000 }, (_, i) => i);
    const thin = thinPoints(pts, 10);
    expect(thin).toHaveLength(10);
    expect(thin[0]).toBe(0);
    expect(thin.at(-1)).toBe(999);
    expect(thinPoints([1, 2], 10)).toEqual([1, 2]);
  });
});
