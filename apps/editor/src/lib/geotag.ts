// The geotag page's plan: which selected photos get which position from the loaded tracks.
import { captureUtc, matchTime, zoneOffsetMinutes, type ClockSettings, type Match, type MatchOptions, type TrackPoint } from '@immich-raw/geo';
import type { AssetResponseDto } from '@immich/sdk';

export interface GeoAsset {
  id: string;
  name: string;
  /** Camera clock reading (Immich's localDateTime). */
  local: string | null;
  /** The real moment, when Immich knows the zone. */
  original: string | null;
  zone: string | null;
  /** The position Immich has now, if any. */
  lat: number | null;
  lon: number | null;
}

export function geoAsset(a: AssetResponseDto): GeoAsset {
  const e = a.exifInfo;
  const lat = typeof e?.latitude === 'number' ? e.latitude : null;
  const lon = typeof e?.longitude === 'number' ? e.longitude : null;
  return {
    id: a.id,
    name: a.originalFileName,
    local: a.localDateTime ?? null,
    original: e?.dateTimeOriginal ?? null,
    zone: e?.timeZone ?? null,
    // 0, 0 is what some apps write for "no position".
    ...(lat !== null && lon !== null && !(lat === 0 && lon === 0) ? { lat, lon } : { lat: null, lon: null }),
  };
}

export type GeoStatus = 'match' | 'located' | 'no-time' | 'no-match';

export interface GeoRow {
  asset: GeoAsset;
  /** When it was taken (UTC ms), or null. */
  utc: number | null;
  match: Match | null;
  status: GeoStatus;
  /** Gets this position when the plan is written. */
  write: boolean;
}

export interface GeoPlan {
  rows: GeoRow[];
  counts: Record<GeoStatus, number>;
  /** Positions to write. */
  writes: number;
  /** Time span of the photos and of the track (UTC ms), to show why nothing matches. */
  photoSpan: [number, number] | null;
  trackSpan: [number, number] | null;
}

/**
 * Matches every photo against the track. Photos that have a position keep it unless
 * `overwrite`; they still show where the track would put them.
 */
export function planGeotag(assets: readonly GeoAsset[], points: readonly TrackPoint[], clock: ClockSettings, opts: MatchOptions, overwrite: boolean): GeoPlan {
  const counts: Record<GeoStatus, number> = { match: 0, located: 0, 'no-time': 0, 'no-match': 0 };
  let writes = 0;
  let lo = Infinity;
  let hi = -Infinity;
  const rows = assets.map((asset): GeoRow => {
    const utc = captureUtc(asset, clock);
    if (utc !== null) {
      lo = Math.min(lo, utc);
      hi = Math.max(hi, utc);
    }
    const match = utc === null ? null : matchTime(points, utc, opts);
    const located = asset.lat !== null;
    const status: GeoStatus = utc === null ? 'no-time' : !match ? 'no-match' : located && !overwrite ? 'located' : 'match';
    const write = status === 'match';
    counts[status]++;
    if (write) writes++;
    return { asset, utc, match, status, write };
  });
  return {
    rows,
    counts,
    writes,
    photoSpan: Number.isFinite(lo) ? [lo, hi] : null,
    trackSpan: points.length ? [points[0]!.t, points.at(-1)!.t] : null,
  };
}

/**
 * The zone to assume for photos that don't name one: the zone most of the selected photos
 * name, else this browser's zone at the first photo's time.
 */
export function defaultZoneMinutes(assets: readonly GeoAsset[], now = Date.now()): number {
  const tally = new Map<number, number>();
  for (const a of assets) {
    const at = a.original ? Date.parse(a.original) : now;
    const m = zoneOffsetMinutes(a.zone, Number.isFinite(at) ? at : now);
    if (m !== null) tally.set(m, (tally.get(m) ?? 0) + 1);
  }
  const best = [...tally].sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  const first = assets.find((a) => a.local)?.local;
  const at = first ? Date.parse(first) : now;
  return -new Date(Number.isFinite(at) ? at : now).getTimezoneOffset();
}

/** Every zone offset in use, -12:00 to +14:00 (quarter hours where they exist). */
export const ZONE_OFFSETS: number[] = [
  -720, -660, -600, -570, -540, -480, -420, -360, -300, -240, -210, -180, -120, -60, 0, 60, 120, 180, 210, 240, 270, 300, 330, 345, 360, 390, 420, 480, 525, 540, 570, 600, 630, 660, 720, 765, 780, 840,
];

/** Track points thinned to at most `max` for drawing (every n-th, ends kept). */
export function thinPoints<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return [...points];
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]!);
}

/** Map link for a position (OpenStreetMap). */
export const osmUrl = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
