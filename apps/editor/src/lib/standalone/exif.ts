// The EXIF of a photo opened from this device, as Immich would read it: camera, lens, exposure,
// capture time and place. Reads TIFF-based files (JPEG's APP1 segment, TIFF, and the RAWs built on
// TIFF: DNG, NEF, ARW, CR2, ORF, PEF, ...). Other files (CR3, RAF) get what LibRaw reads (import.ts).

export interface PhotoExif {
  make?: string;
  model?: string;
  lensModel?: string;
  iso?: number;
  fNumber?: number;
  /** Seconds. */
  exposureTime?: number;
  focalLength?: number;
  /** 'YYYY:MM:DD HH:MM:SS' in the photo's local time. */
  dateTimeOriginal?: string;
  /** '+01:00' */
  offsetTimeOriginal?: string;
  /** EXIF orientation, 1..8. */
  orientation?: number;
  latitude?: number;
  longitude?: number;
  description?: string;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

class Tiff {
  private readonly view: DataView;
  readonly little: boolean;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly start: number,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.little = bytes[start] === 0x49;
  }

  u16(at: number): number {
    return this.view.getUint16(this.start + at, this.little);
  }

  u32(at: number): number {
    return this.view.getUint32(this.start + at, this.little);
  }

  /** The entries of the IFD at `offset`: tag -> where its value is, its type and count. */
  ifd(offset: number): Map<number, { type: number; count: number; at: number }> {
    const out = new Map<number, { type: number; count: number; at: number }>();
    if (!offset || this.start + offset + 2 > this.bytes.length) return out;
    const n = this.u16(offset);
    for (let i = 0; i < n; i++) {
      const e = offset + 2 + i * 12;
      if (this.start + e + 12 > this.bytes.length) break;
      const type = this.u16(e + 2);
      const count = this.u32(e + 4);
      const size = (TYPE_SIZE[type] ?? 0) * count;
      if (!size) continue;
      const at = size <= 4 ? e + 8 : this.u32(e + 8);
      if (this.start + at + size > this.bytes.length) continue;
      out.set(this.u16(e), { type, count, at });
    }
    return out;
  }

  ascii(e: { at: number; count: number } | undefined): string | undefined {
    if (!e) return undefined;
    let s = '';
    for (let i = 0; i < e.count; i++) {
      const c = this.bytes[this.start + e.at + i]!;
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    s = s.trim();
    return s || undefined;
  }

  /** A SHORT, LONG or BYTE value. */
  int(e: { type: number; at: number } | undefined): number | undefined {
    if (!e) return undefined;
    if (e.type === 3) return this.u16(e.at);
    if (e.type === 4) return this.u32(e.at);
    if (e.type === 1) return this.bytes[this.start + e.at];
    return undefined;
  }

  rational(e: { type: number; at: number } | undefined, index = 0): number | undefined {
    if (!e || (e.type !== 5 && e.type !== 10)) return undefined;
    const at = e.at + index * 8;
    const num = e.type === 10 ? this.view.getInt32(this.start + at, this.little) : this.u32(at);
    const den = e.type === 10 ? this.view.getInt32(this.start + at + 4, this.little) : this.u32(at + 4);
    return den ? num / den : undefined;
  }
}

/** Where the TIFF structure starts: 0 for a TIFF-based file, inside APP1 for a JPEG; -1 for neither. */
function tiffStart(b: Uint8Array): number {
  // II*\0 and MM\0*; Olympus ORF is IIRO or IIRS, Panasonic RW2 IIU\0.
  const isTiff = (at: number) => {
    if (at + 8 > b.length) return false;
    const [c0, c1, c2, c3] = [b[at], b[at + 1], b[at + 2], b[at + 3]];
    if (c0 === 0x4d && c1 === 0x4d) return c2 === 0 && c3 === 42;
    if (c0 !== 0x49 || c1 !== 0x49) return false;
    return (c2 === 42 && c3 === 0) || (c2 === 0x52 && (c3 === 0x4f || c3 === 0x53)) || (c2 === 0x55 && c3 === 0);
  };
  if (isTiff(0)) return 0;
  if (b[0] !== 0xff || b[1] !== 0xd8) return -1;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1]!;
    if (marker === 0xda || marker === 0xd9) break; // image data: no EXIF before it
    const len = (b[at + 2]! << 8) | b[at + 3]!;
    // "Exif\0\0"
    if (marker === 0xe1 && b[at + 4] === 0x45 && b[at + 5] === 0x78 && b[at + 6] === 0x69 && b[at + 7] === 0x66 && isTiff(at + 10)) return at + 10;
    at += 2 + len;
  }
  return -1;
}

/** Positive degrees from degrees, minutes, seconds; negative for S and W. */
function degrees(t: Tiff, e: { type: number; at: number } | undefined, ref: string | undefined): number | undefined {
  const [d, m, s] = [t.rational(e, 0), t.rational(e, 1), t.rational(e, 2)];
  if (d === undefined) return undefined;
  const v = d + (m ?? 0) / 60 + (s ?? 0) / 3600;
  return ref === 'S' || ref === 'W' ? -v : v;
}

const positive = (v: number | undefined) => (v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined);

/** The photo's EXIF, or null when the file has none this can read. */
export function readExif(bytes: Uint8Array): PhotoExif | null {
  try {
    const start = tiffStart(bytes);
    if (start < 0) return null;
    const t = new Tiff(bytes, start);
    const ifd0 = t.ifd(t.u32(4));
    const exif = t.ifd(t.int(ifd0.get(0x8769)) ?? 0);
    const gps = t.ifd(t.int(ifd0.get(0x8825)) ?? 0);
    const out: PhotoExif = {
      make: t.ascii(ifd0.get(0x010f)),
      model: t.ascii(ifd0.get(0x0110)),
      description: t.ascii(ifd0.get(0x010e)),
      orientation: t.int(ifd0.get(0x0112)),
      lensModel: t.ascii(exif.get(0xa434)),
      iso: positive(t.int(exif.get(0x8827)) ?? t.int(exif.get(0x8833))),
      fNumber: positive(t.rational(exif.get(0x829d))),
      exposureTime: positive(t.rational(exif.get(0x829a))),
      focalLength: positive(t.rational(exif.get(0x920a))),
      dateTimeOriginal: t.ascii(exif.get(0x9003)) ?? t.ascii(ifd0.get(0x0132)),
      offsetTimeOriginal: t.ascii(exif.get(0x9011)),
    };
    const lat = degrees(t, gps.get(2), t.ascii(gps.get(1)));
    const lon = degrees(t, gps.get(4), t.ascii(gps.get(3)));
    if (lat !== undefined && lon !== undefined && (lat || lon)) Object.assign(out, { latitude: lat, longitude: lon });
    for (const k of Object.keys(out) as (keyof PhotoExif)[]) if (out[k] === undefined) delete out[k];
    if (out.orientation !== undefined && (out.orientation < 1 || out.orientation > 8)) delete out.orientation;
    if (out.dateTimeOriginal && !EXIF_DATE.test(out.dateTimeOriginal)) delete out.dateTimeOriginal;
    if (out.offsetTimeOriginal && !/^[+-]\d\d:\d\d$/.test(out.offsetTimeOriginal)) delete out.offsetTimeOriginal;
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

const EXIF_DATE = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/;

/**
 * The capture time as Immich keeps it: `local`, the photo's own clock read as UTC (Immich's
 * localDateTime), and `utc`, the moment (the same when the offset isn't known). Null when the
 * date can't be read.
 */
export function captureTimes(date: string | undefined, offset: string | undefined): { local: string; utc: string; timeZone: string | null } | null {
  const m = date ? EXIF_DATE.exec(date) : null;
  if (!m) return null;
  const local = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  if (!Number.isFinite(local) || +m[1]! < 1900) return null;
  const o = offset ? /^([+-])(\d\d):(\d\d)$/.exec(offset) : null;
  const minutes = o ? (o[1] === '-' ? -1 : 1) * (+o[2]! * 60 + +o[3]!) : 0;
  return {
    local: new Date(local).toISOString(),
    utc: new Date(local - minutes * 60_000).toISOString(),
    timeZone: o ? `UTC${offset}` : null,
  };
}

/** Seconds as Immich writes an exposure time: '1/250', '0.5', '2'. */
export function exposureText(seconds: number | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds >= 0.3) return `${Math.round(seconds * 10) / 10}`;
  return `1/${Math.round(1 / seconds)}`;
}
