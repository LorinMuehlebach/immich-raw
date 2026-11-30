// Where a photo was taken, from a track: the position at its capture time, interpolated
// between the track points around it.
//
// Capture times: Immich keeps the camera's clock reading (localDateTime, written as if it
// were UTC) and, when the file says which time zone the camera was in, the real moment
// (dateTimeOriginal) and that zone. A camera without a zone setting gives only the clock
// reading, so the zone it was set to has to be chosen; a camera clock that runs wrong is
// corrected with an offset.
import type { TrackPoint } from './tracks.ts';

export interface MatchOptions {
  /**
   * Points further apart than this (seconds) are not interpolated between, and a photo
   * further than this from the nearest point gets no position.
   */
  maxGapSec: number;
}

export const DEFAULT_MATCH: MatchOptions = { maxGapSec: 300 };

export interface Match {
  lat: number;
  lon: number;
  ele?: number;
  /** Seconds to the nearest track point. */
  offsetSec: number;
  /** Between two points (else at the nearest one). */
  interpolated: boolean;
}

/** Index of the last point at or before `t`, or -1. */
function before(points: readonly TrackPoint[], t: number): number {
  let lo = 0;
  let hi = points.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.t <= t) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at;
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;

/** The position at UTC time `t` (ms) on a track sorted by time, or null when it is too far from the track. */
export function matchTime(points: readonly TrackPoint[], t: number, opts: MatchOptions = DEFAULT_MATCH): Match | null {
  if (!points.length || !Number.isFinite(t)) return null;
  const gap = opts.maxGapSec * 1000;
  const i = before(points, t);
  const a = i >= 0 ? points[i]! : null;
  const b = i + 1 < points.length ? points[i + 1]! : null;
  const out = (lat: number, lon: number, ele: number | undefined, nearest: number, interpolated: boolean): Match => {
    const m: Match = { lat: round(lat, 7), lon: round(lon, 7), offsetSec: Math.round(nearest / 1000), interpolated };
    if (ele !== undefined) m.ele = round(ele, 1);
    return m;
  };
  if (a && a.t === t) return out(a.lat, a.lon, a.ele, 0, false);
  if (a && b && b.t - a.t <= gap) {
    const f = (t - a.t) / (b.t - a.t);
    // Across the antimeridian the short way round.
    let dLon = b.lon - a.lon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    let lon = a.lon + dLon * f;
    if (lon > 180) lon -= 360;
    if (lon < -180) lon += 360;
    const ele = a.ele !== undefined && b.ele !== undefined ? a.ele + (b.ele - a.ele) * f : (a.ele ?? b.ele);
    return out(a.lat + (b.lat - a.lat) * f, lon, ele, Math.min(t - a.t, b.t - t), true);
  }
  const da = a ? t - a.t : Infinity;
  const db = b ? b.t - t : Infinity;
  const near = da <= db ? a : b;
  const d = Math.min(da, db);
  if (!near || d > gap) return null;
  return out(near.lat, near.lon, near.ele, d, false);
}

/** "UTC+2", "UTC-03:30", "+02:00", "Europe/Zurich" → minutes east of UTC at `atUtc`, or null. */
export function zoneOffsetMinutes(zone: string | null | undefined, atUtc: number): number | null {
  if (!zone) return null;
  const z = zone.trim();
  const fixed = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(z);
  if (fixed) return (fixed[1] === '-' ? -1 : 1) * (Number(fixed[2]) * 60 + Number(fixed[3] ?? 0));
  if (/^(UTC|GMT|Z)$/i.test(z)) return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: z,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(atUtc));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round((wall - Math.floor(atUtc / 1000) * 1000) / 60000);
  } catch {
    return null;
  }
}

/** What is known about a photo's capture time (Immich's asset fields). */
export interface CaptureTime {
  /** The camera's clock reading, written as UTC (Immich's localDateTime). */
  local: string | null | undefined;
  /** The real moment, when Immich knows the zone (exifInfo.dateTimeOriginal). */
  original?: string | null;
  /** The zone the file names (exifInfo.timeZone). */
  zone?: string | null;
}

/**
 * How the camera's clock readings become real moments:
 * - 'photo': the zone each photo names (Immich's dateTimeOriginal); photos without one use `fallbackMinutes`;
 * - 'fixed': the clock was set to `fallbackMinutes` east of UTC, for every photo.
 * `correctionSec` is added to every clock reading (a camera clock that ran 2 minutes slow: +120).
 */
export interface ClockSettings {
  mode: 'photo' | 'fixed';
  fallbackMinutes: number;
  correctionSec: number;
}

/** The real moment (UTC ms) a photo was taken, or null without a clock reading. */
export function captureUtc(c: CaptureTime, clock: ClockSettings): number | null {
  const wall = c.local ? Date.parse(c.local) : NaN;
  if (!Number.isFinite(wall)) return null;
  let utc: number;
  const original = c.original ? Date.parse(c.original) : NaN;
  if (clock.mode === 'photo' && c.zone && Number.isFinite(original)) utc = original;
  else utc = wall - clock.fallbackMinutes * 60000;
  return utc + clock.correctionSec * 1000;
}

/** "+2:00", "-3:30": minutes east of UTC as shown in a time zone list. */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const m = Math.abs(minutes);
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** "1:02:03", "-0:00:30" (h:mm:ss), as typed for a clock correction → seconds, or null. */
export function parseCorrection(s: string): number | null {
  const m = /^\s*([+-])?\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*$/.exec(s) ?? /^\s*([+-])?\s*()(\d+)()\s*$/.exec(s);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  if (m[4] === '') return sign * Number(m[3]); // plain seconds
  const h = Number(m[2] ?? 0);
  return sign * (h * 3600 + Number(m[3]) * 60 + Number(m[4]));
}

/** Seconds as "+1:02:03" / "-0:00:30". */
export function formatCorrection(sec: number): string {
  const sign = sec < 0 ? '-' : '+';
  const s = Math.abs(Math.round(sec));
  return `${sign}${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
