// GPS tracks from the files phones, watches and apps export: GPX (tracks and waypoints), KML
// (gx:Track, and placemarks with a time stamp, as Google's location history exports them) and
// TCX (Garmin). Only points with a time and a position count. The parsers read the text
// with regular expressions rather than an XML parser, so they work in workers and tests too,
// and forgive files that are not quite well-formed.

export interface TrackPoint {
  /** UTC, milliseconds since 1970. */
  t: number;
  lat: number;
  lon: number;
  /** Metres, when the file has it. */
  ele?: number;
}

export interface Track {
  /** The file it came from. */
  name: string;
  /** Sorted by time, without duplicates. */
  points: TrackPoint[];
}

const decodeEntities = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** Text of the first <tag> (any namespace prefix) inside `xml`, or null. */
function child(xml: string, tag: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>`, 'i').exec(xml);
  return m ? decodeEntities(m[1]!) : null;
}

/** Every <tag>…</tag> element (any namespace prefix): [attributes, inner text]. */
function* elements(xml: string, tag: string): Generator<[string, string]> {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>)`, 'gi');
  for (const m of xml.matchAll(re)) yield [m[1] ?? '', m[2] ?? ''];
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return m ? (m[2] ?? m[3] ?? null) : null;
}

/** ISO 8601 time; a time without a zone counts as UTC (GPX and TCX are UTC by definition). */
export function parseTime(s: string | null): number | null {
  if (!s) return null;
  const v = s.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(v) ? v : `${v}Z`;
  const t = Date.parse(zoned);
  return Number.isFinite(t) ? t : null;
}

const num = (s: string | null | undefined): number | null => {
  if (s == null || s.trim() === '') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
};

function point(t: number | null, lat: number | null, lon: number | null, ele: number | null): TrackPoint | null {
  if (t === null || lat === null || lon === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
  return ele === null ? { t, lat, lon } : { t, lat, lon, ele };
}

function parseGpx(xml: string): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const tag of ['trkpt', 'wpt', 'rtept']) {
    for (const [attrs, inner] of elements(xml, tag)) {
      const p = point(parseTime(child(inner, 'time')), num(attr(attrs, 'lat')), num(attr(attrs, 'lon')), num(child(inner, 'ele')));
      if (p) out.push(p);
    }
  }
  return out;
}

function parseTcx(xml: string): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const [, inner] of elements(xml, 'Trackpoint')) {
    const pos = child(inner, 'Position') ?? '';
    const p = point(parseTime(child(inner, 'Time')), num(child(pos, 'LatitudeDegrees')), num(child(pos, 'LongitudeDegrees')), num(child(inner, 'AltitudeMeters')));
    if (p) out.push(p);
  }
  return out;
}

/** KML coordinates are "lon,lat[,alt]" (gx:coord: "lon lat alt"). */
function lonLatAlt(s: string | null): [number | null, number | null, number | null] {
  if (!s) return [null, null, null];
  const [lon, lat, alt] = s.trim().split(/[\s,]+/);
  return [num(lon), num(lat), num(alt)];
}

function parseKml(xml: string): TrackPoint[] {
  const out: TrackPoint[] = [];
  // gx:Track: <when> and <gx:coord> come as two lists of the same length.
  for (const [, inner] of elements(xml, 'Track')) {
    const whens = [...elements(inner, 'when')].map(([, t]) => parseTime(decodeEntities(t)));
    const coords = [...elements(inner, 'coord')].map(([, c]) => lonLatAlt(decodeEntities(c)));
    for (let i = 0; i < Math.min(whens.length, coords.length); i++) {
      const [lon, lat, alt] = coords[i]!;
      const p = point(whens[i]!, lat, lon, alt);
      if (p) out.push(p);
    }
  }
  // Placemarks with a time stamp and a point.
  for (const [, inner] of elements(xml, 'Placemark')) {
    const stamp = child(inner, 'TimeStamp');
    const span = child(inner, 'TimeSpan');
    const when = stamp ? child(stamp, 'when') : span ? child(span, 'begin') : null;
    const pt = child(inner, 'Point');
    if (!when || !pt) continue;
    const [lon, lat, alt] = lonLatAlt(child(pt, 'coordinates'));
    const p = point(parseTime(when), lat, lon, alt);
    if (p) out.push(p);
  }
  return out;
}

export type TrackFormat = 'gpx' | 'kml' | 'tcx';

/** The format of a track file, from its content (the name only breaks a tie). */
export function trackFormat(name: string, text: string): TrackFormat | null {
  const head = text.slice(0, 4096);
  if (/<gpx\b/i.test(head)) return 'gpx';
  if (/<TrainingCenterDatabase\b/i.test(head)) return 'tcx';
  if (/<kml\b/i.test(head)) return 'kml';
  const ext = /\.(gpx|kml|tcx)$/i.exec(name)?.[1]?.toLowerCase();
  return (ext as TrackFormat | undefined) ?? null;
}

/** Points sorted by time; of points at the same time only the first stays. */
export function sortPoints(points: TrackPoint[]): TrackPoint[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  return sorted.filter((p, i) => i === 0 || p.t !== sorted[i - 1]!.t);
}

/** Reads a track file. Throws with a readable message when it has no usable points. */
export function parseTrack(name: string, text: string): Track {
  const format = trackFormat(name, text);
  if (!format) throw new Error(`${name} is not a GPX, KML or TCX file.`);
  const raw = format === 'gpx' ? parseGpx(text) : format === 'tcx' ? parseTcx(text) : parseKml(text);
  const points = sortPoints(raw);
  if (!points.length) throw new Error(`${name} has no points with a time and a position.`);
  return { name, points };
}

/** Several tracks as one, sorted by time. */
export function mergeTracks(tracks: Track[]): TrackPoint[] {
  return sortPoints(tracks.flatMap((t) => t.points));
}
